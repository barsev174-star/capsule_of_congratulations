"""Render two sample-free snow-globe auditions from the approved timing score."""
import argparse
import json
from pathlib import Path
import re
import subprocess
from functools import lru_cache

import numpy as np

RATE = 44100
TIME = np.arange(4 * RATE) / RATE
PALETTES = {
    "G1": {
        "warm": ([1, 2.003, 3.015, 4.028, 5.053, 6.10], [1, .44, .23, .12, .06, .033], [1.50, .88, .66, .35, .29, .17], .009),
        "sparkle": ([.5, 1, 1.21, 2.001, 2.39, 2.993, 4.16], [.13, 1, .09, .30, .14, .11, .073], [1.67, 1.18, .64, .62, .43, .29, .11], .004),
    },
    "G2": {
        "warm": ([1, 1.999, 2.997, 4.014, 5.45, 6.71], [1, .32, .14, .10, .083, .031], [1.29, .77, .39, .32, .15, .12], .007),
        "sparkle": ([.5, 1, 1.51, 2.004, 2.71, 3.481, 5.223], [.073, 1, .07, .19, .15, .095, .041], [1.26, 1.37, .56, .86, .48, .24, .099], .003),
    },
}

@lru_cache(maxsize=None)
def instrument(variant, role, midi):
    ratios, levels, decays, attack = PALETTES[variant][role]
    base = 440 * 2 ** ((midi - 69) / 12)
    voice = np.zeros_like(TIME)
    seed = np.random.default_rng(midi)
    for ratio, level, decay in zip(ratios, levels, decays):
        freq = base * ratio
        if freq < 16000:
            phase = seed.uniform(-.45, .45)
            direct = np.sin(2 * np.pi * freq * TIME + phase)
            beating = np.sin(2 * np.pi * freq * 1.0019 * TIME + phase * .58)
            voice += level * (.78 * direct + .22 * beating) * np.exp(-TIME / decay)
    voice *= (1 - np.exp(-TIME / attack)) * np.minimum(1, (4 - TIME) / .2)
    return voice / np.max(np.abs(voice))

def spatialize(signal):
    stereo = []
    for side in range(2):
        channel = signal.copy()
        for offset, level in [(19 + 4 * side, .17), (41 - 2 * side, .12), (62 + 7 * side, .08),
                              (91 - 7 * side, .053), (134 + 11 * side, .037), (161 - 5 * side, .022)]:
            samples = round(RATE * offset / 1000)
            channel[samples:] += level * signal[:-samples]
        stereo.append(channel)
    return np.column_stack(stereo)

def synthesize_cue(variant, cue):
    signal = np.zeros(round(cue["duration"] * RATE))
    for at, pitch, voice, volume in cue["notes"]:
        index = round(at * RATE)
        tone = instrument(variant, voice, pitch)[:len(signal) - index]
        signal[index:index + len(tone)] += tone * volume
    for at, volume in cue.get("snow", []):
        rng = np.random.default_rng(round(1000 * at))
        for offset in [0, .045, .093, .162, .22, .29, .39]:
            start = round((at + offset) * RATE)
            timeline = TIME[:min(round(.18 * RATE), len(signal) - start)]
            jingles = sum(np.sin(2 * np.pi * tone * timeline + rng.uniform(0, 6.28))
                           for tone in rng.uniform(2700, 7200, 8))
            signal[start:start + len(timeline)] += (jingles / 8 * np.exp(-timeline / .033)
                * (1 - np.exp(-timeline / .0018)) * volume * (1 - offset))
    fade = round(cue["fade"] * RATE)
    signal[-fade:] *= np.linspace(1, 0, fade) ** 2
    return spatialize(signal)

def write_clip(ffmpeg, path, samples, target):
    base = [ffmpeg, "-hide_banner", "-nostats", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "pipe:0"]
    data = samples.astype("<f4").tobytes()
    analysis = subprocess.run(base + ["-af", "ebur128", "-f", "null", "-"], input=data, capture_output=True, check=True)
    level = float(re.findall(rb"I:\s*(-?[\d.]+) LUFS", analysis.stderr)[-1])
    gain = min(10 ** ((target - level) / 20), .77 / np.max(np.abs(samples)))
    subprocess.run(base + ["-loglevel", "error", "-y", "-c:a", "libmp3lame", "-b:a", "96k", str(path)],
                   input=(samples * gain).astype("<f4").tobytes(), check=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("score", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()
    score = json.loads(args.score.read_text(encoding="utf-8"))
    for variant in PALETTES:
        folder = args.output / variant
        folder.mkdir(parents=True, exist_ok=True)
        for name, cue in score.items():
            write_clip(args.ffmpeg, folder / f"{name}.mp3", synthesize_cue(variant, cue), cue["lufs"])

if __name__ == "__main__":
    main()
