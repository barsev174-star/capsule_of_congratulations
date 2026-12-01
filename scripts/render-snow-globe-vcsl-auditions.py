"""Render snow globe comparison tracks using the approved timing score and VCSL."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import quote
from urllib.request import Request, urlopen

import numpy as np

COMMIT = "c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e"
SOURCE = f"https://raw.githubusercontent.com/sgossner/VCSL/{COMMIT}/"
RATE = 44100
PITCH = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
INSTRUMENTS = {
    "steinway": ("Chordophones/Zithers/Grand Piano, Steinway B/NoSus/",
                 r"JHPiano_NoSus_Close_([A-G]#?-?\d)_vl2_rr1\.wav"),
    "knight": ("Chordophones/Zithers/Upright Piano, Knight/Sustains/",
               r"Player_vl1_rr1_([A-G]#?-?\d)\.wav"),
    "glock": ("Idiophones/Struck Idiophones/Glockenspiel/", r"glock_soft_([A-G]#?-?\d)_01\.wav"),
    "chimes": ("Idiophones/Struck Idiophones/Hand Chimes/", r"sus_([A-G]#?-?\d)_r01_main\.wav"),
}
SLEIGH = ["Idiophones/Struck Idiophones/Sleigh Bells/Sleighbells_Hit_rr1_Mid.wav",
          "Idiophones/Struck Idiophones/Sleigh Bells/Sleighbells_Hit_rr2_Mid.wav"]


def midi_number(label):
    note, sharp, octave = re.fullmatch(r"([A-G])(#?)(-?\d)", label).groups()
    return (int(octave) + 1) * 12 + PITCH[note] + bool(sharp)


def file_digest(content):
    return hashlib.sha256(content).hexdigest()


def match_samples(tree, score):
    warm = {note for cue in score.values() for _, note, role, _ in cue["notes"] if role == "warm"}
    sparkle = {note for cue in score.values() for _, note, role, _ in cue["notes"] if role == "sparkle"}
    needed = {"steinway": warm, "knight": warm, "glock": sparkle, "chimes": sparkle}
    matches = {}
    for name, (directory, pattern) in INSTRUMENTS.items():
        candidates = []
        for path in tree:
            if path.startswith(directory) and (match := re.fullmatch(pattern, path[len(directory):])):
                candidates.append((midi_number(match[1]), path))
        if not candidates:
            raise ValueError(f"No {name} samples in the pinned tree")
        matches[name] = {note: min(candidates, key=lambda source: abs(source[0] - note))
                         for note in needed[name]}
    return matches


def copy_source(path, cache, tree):
    name = hashlib.sha256(path.encode()).hexdigest()[:16] + Path(path).suffix
    target = cache / name
    if not target.exists():
        url = SOURCE + quote(path, safe="/")
        request = Request(url, headers={"User-Agent": "Slovesto-audio-review"})
        with urlopen(request, timeout=20) as response:
            content = response.read()
        if path.endswith(".wav") and content[:4] != b"RIFF":
            raise ValueError(f"Expected a WAVE sample: {path}")
        target.write_bytes(content)
    data = target.read_bytes()
    git_hash = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
    if git_hash != tree[path]:
        raise ValueError(f"File does not match the pinned VCSL blob: {path}")
    return target, {
        "path": path, "url": SOURCE + quote(path, safe="/"),
        "sha256": file_digest(data), "gitBlob": git_hash,
    }


def trim_attack(data):
    first = data[:RATE // 2]
    power = np.max(np.abs(first), axis=1)
    above = np.flatnonzero(power > max(.00015, .022 * np.max(power)))
    start = max(0, int(above[0]) - round(.0016 * RATE)) if len(above) else 0
    return data[start:].copy()


def voice_pitch(data, written):
    """Check transposing percussion labels against the recorded octave."""
    first = data[round(.023 * RATE):round(.42 * RATE)]
    if not len(first):
        return written
    magnitude = np.abs(np.fft.rfft(first.mean(axis=1) * np.hanning(len(first)), n=65536))
    expected = 440 * 2 ** ((written - 69) / 12)
    strength = []
    for octave in [-2, -1, 0, 1, 2]:
        at = round(expected * 2 ** octave * 65536 / RATE)
        radius = max(2, round(at * .013))
        if at > radius and at + radius < len(magnitude):
            strength.append((magnitude[at-radius:at+radius+1].max(), octave))
    limit = max(value for value, _ in strength) * .17
    return written + 12 * next((octave for value, octave in strength if value > limit), 0)


def shape(data, cutoff, floor, duration, attack=.003):
    data = data[:round(duration * RATE)].copy()
    t = np.arange(len(data)) / RATE
    if not len(t):
        return data
    hz = np.fft.rfftfreq(len(data), 1 / RATE)
    shelf = floor + (1 - floor) / (1 + (hz / cutoff) ** 2)
    data = np.fft.irfft(np.fft.rfft(data, axis=0) * shelf[:, None], n=len(data), axis=0)
    tail = min(round(.09 * RATE), len(t))
    env = np.minimum(t / attack, 1)
    env[-tail:] *= np.linspace(1, 0, tail)
    return data * env[:, None]


def room(dry, mix, depth):
    size = 1 << (len(dry) + RATE - 1).bit_length()
    output = dry.copy()
    for channel in range(2):
        rng = np.random.default_rng(2023 + channel)
        ir = np.zeros(RATE)
        for t, level in [(0.019, .40), (.035, .28), (.057, .20), (.084, .14), (.127, .10)]:
            ir[round((t + .004 * channel) * RATE)] = level
        indices = rng.integers(round(.054 * RATE), RATE, size=550)
        np.add.at(ir, indices, rng.uniform(-.042, .042, size=len(indices)) * np.exp(-indices / depth / RATE))
        wet = .70 * dry[:, channel] + .30 * dry[:, 1-channel]
        output[:, channel] += mix * np.fft.irfft(np.fft.rfft(wet, size) * np.fft.rfft(ir, size), size)[:len(dry)]
    return output


def loudness(ffmpeg, input_args, data=None):
    info = subprocess.run([ffmpeg, "-hide_banner", "-nostats", *input_args, "-af", "ebur128=peak=true", "-f", "null", "-"],
                          input=data, capture_output=True, check=True).stderr
    level = float(re.findall(rb"I:\s*(-?[\d.]+) LUFS", info)[-1])
    peaks = re.findall(rb"Peak:\s*(-?[\d.]+) dBFS", info)
    return level, float(peaks[-1]) if peaks else None


def render(args, score, mapping, library):
    ffmpeg = args.ffmpeg
    timing = {}

    @lru_cache(maxsize=None)
    def decode(path):
        result = subprocess.run([ffmpeg, "-v", "error", "-i", str(library[path]), "-ac", "2",
                                 "-ar", str(RATE), "-f", "f32le", "pipe:1"], capture_output=True, check=True)
        return trim_attack(np.frombuffer(result.stdout, dtype="<f4").reshape((-1, 2)))

    @lru_cache(maxsize=None)
    def note(name, pitch):
        nominal, path = mapping[name][pitch]
        source = decode(path)
        root = voice_pitch(source, nominal) if name in {"chimes", "glock"} else nominal
        timing[name, pitch] = {"targetMidi": pitch, "fileMidi": nominal, "soundingMidi": root, "source": path}
        ratio = 2 ** ((pitch - root) / 12)
        t = np.arange(min(round(len(source) / ratio), round(RATE * 4))) * ratio
        shifted = np.column_stack([np.interp(t, np.arange(len(source)), source[:, channel]) for channel in range(2)])
        peak = np.max(np.abs(shifted))
        if peak == 0:
            raise ValueError(f"Silent sample: {path}")
        return shifted / peak

    def blend(parts):
        length = max(len(signal) for signal, _ in parts)
        output = np.zeros((length, 2))
        for signal, weight in parts:
            output[:len(signal)] += weight * signal
        return output

    @lru_cache(maxsize=None)
    def instrument(variant, pitch, use):
        if use == "warm":
            sound = note("steinway" if variant == "G3" else "knight", pitch)
            return shape(sound, 4700 if variant == "G3" else 3300, .54, 2.45 if variant == "G3" else 2.65)
        glock = shape(note("glock", pitch), 5500, .35, 1.46, attack=.002)
        chimes = shape(note("chimes", pitch), 3400, .46, 2.8)
        return blend([(glock, .68), (chimes, .36)] if variant == "G3" else [(chimes, .83), (glock, .25)])

    record = {}
    input_f32 = ["-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "pipe:0"]
    for variant, mix, decay in [("G3", .34, .27), ("G4", .24, .21)]:
        folder = args.output / variant
        folder.mkdir(parents=True, exist_ok=True)
        for name, cue in score.items():
            n = round(cue["duration"] * RATE)
            dry = np.zeros((n, 2))
            for at, pitch, use, volume in cue["notes"]:
                start = round(at * RATE)
                source = instrument(variant, pitch, use)[:n-start]
                level = volume * (1 if use == "warm" else .85 if variant == "G3" else .78)
                dry[start:start+len(source)] += level * source
            for index, (at, volume) in enumerate(cue.get("snow", [])):
                start = round(at * RATE)
                source = decode(SLEIGH[index])
                source = shape(source / np.max(np.abs(source)), 6100, .6, .39)[:n-start]
                dry[start:start+len(source)] += source * volume * (.82 if variant == "G3" else .51)
            signal = room(dry, mix, decay)
            fade = round(cue["fade"] * RATE)
            signal[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 2
            original = args.output / "G" / f"{name}.mp3"
            target, _ = loudness(ffmpeg, ["-i", str(original)])
            measured, _ = loudness(ffmpeg, input_f32, signal.astype("<f4").tobytes())
            ceiling = .79 / np.max(np.abs(signal))
            gain = min(10 ** ((target - measured) / 20), ceiling)
            target_file = folder / f"{name}.mp3"
            for attempt in range(2):
                subprocess.run([ffmpeg, "-v", "error", "-y", *input_f32, "-c:a", "libmp3lame",
                                "-b:a", "96k", str(target_file)], input=(signal * gain).astype("<f4").tobytes(), check=True)
                after, peak = loudness(ffmpeg, ["-i", str(target_file)])
                if attempt or abs(after - target) <= .15 or gain == ceiling:
                    break
                gain = min(gain * 10 ** ((target - after) / 20), ceiling)
            record[f"{variant}/{name}"] = {"referenceLUFS": target, "lufs": after, "truePeak": peak,
                                           "seconds": cue["duration"], "pcmFrames": n}
            print(f"{variant}/{name}: {after:.1f} LUFS, ref {target:.1f}", flush=True)
    return record, list(timing.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("score", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--tree", required=True, type=Path)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    tree_doc = json.loads(args.tree.read_text(encoding="utf-8-sig"))
    if tree_doc["sha"] != COMMIT:
        raise ValueError("Unexpected VCSL revision")
    tree = {item["path"]: item["sha"] for item in tree_doc["tree"] if item["type"] == "blob"}
    score = json.loads(args.score.read_text(encoding="utf-8"))
    mapping = match_samples(tree, score)
    paths = sorted({"LICENSE", *SLEIGH, *(sample for instrument in mapping.values() for _, sample in instrument.values())})
    with ThreadPoolExecutor(max_workers=5) as executor:
        copies = list(executor.map(lambda path: copy_source(path, args.cache, tree), paths))
    files = {record["path"]: file for file, record in copies}
    levels, notes = render(args, score, mapping, files)
    (args.output / "vcsl-license.txt").write_bytes(files["LICENSE"].read_bytes())
    (args.output / "vcsl-audition-evidence.json").write_text(json.dumps({
        "library": "Versilian Community Sample Library", "revision": COMMIT, "license": "CC0-1.0",
        "scoreSha256": file_digest(args.score.read_bytes()), "levels": levels,
        "sourceFiles": [record for _, record in copies], "noteMapping": notes,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
