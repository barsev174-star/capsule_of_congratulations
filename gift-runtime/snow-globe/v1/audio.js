export const soundSets = {
  a: 'Музыкальная шкатулка',
  b: 'Мягкое пианино',
  c: 'Хрустальные колокольчики',
  d: 'Комбинированный',
  e: 'Пианино и ручные колокольчики',
  f: 'Челеста и колокольчики',
  g: 'Рождественский',
  h: 'Клавесин',
  i: 'Ксилофон',
};

export const ornamentPhrases = {
  'phrase-a': 'A · Одна восходящая фраза',
  'phrase-b': 'B · Семь разных фраз',
  'phrase-c': 'C · Общая последняя нота',
  'phrase-d': 'D · Ксилофон с хрустальным обертоном',
  'phrase-a-fast': 'A · Быстрый перелив, 110 мс',
  'phrase-a-slow': 'A · Широкая фраза, 215 мс',
};
const sharedPhrases = new Set(['phrase-a', 'phrase-d', 'phrase-a-fast', 'phrase-a-slow']);

export const notes = Array.from({length: 7}, (_, index) => `ornament_0${index + 1}`);
export function soundPath(set, cue) {
  if (Object.hasOwn(ornamentPhrases, set) && notes.includes(cue)) {
    const clip = sharedPhrases.has(set) ? notes[0] : cue;
    return `assets/audio/${set}/${clip}.wav`;
  }
  const format = set === 'i' && ['ornament_01', 'ornament_02'].includes(cue) ? 'wav' : 'mp3';
  return `assets/audio/${set}/${cue}.${format}`;
}
export const hasShortFinale = set => ['a', 'b', 'c', 'd'].includes(set);
export const soundSelection = (set = 'd') => ({
  ornaments: set, gift: set, finale: set, length: 'long', jingle: true,
});
export const defaultSoundSelection = Object.freeze({
  ...soundSelection('g'), ornaments: 'phrase-b',
});
export const longFinale = (set, jingle) => set === 'g' && !jingle ? 'finale_long_plain' : 'finale_long';
const accents = ['main_ready', 'main_open', 'shake'];
const fade = .085;

export function createSound({preference} = {}) {
  let selection = defaultSoundSelection;
  const files = new Map();
  let context, master, voice, finaleVoice, decoder, finaleTrack;
  let generation = 0, finaleGeneration = 0;
  let silentAfter = 0;
  let volume = .8;
  let muted = false;
  try { muted = !!preference && localStorage.getItem(preference) === '1'; } catch {}

  function pathFor(cue) {
    if (cue.startsWith('ornament_')) return soundPath(selection.ornaments, cue);
    if (cue.startsWith('main_')) return soundPath(selection.gift, cue);
    if (cue === 'finale_long') return soundPath(selection.finale, longFinale(selection.finale, selection.jingle));
    return soundPath(selection.finale, cue);
  }

  function chosenFinale() {
    return selection.length === 'short' && hasShortFinale(selection.finale) ? 'finale_short' : 'finale_long';
  }

  function file(cue) {
    const url = pathFor(cue);
    if (!files.has(url)) {
      const entry = {bytes: fetch(url).then(response => {
        if (!response.ok) throw new Error('Audio unavailable');
        return response.arrayBuffer();
      })};
      entry.bytes.catch(() => files.delete(url));
      files.set(url, entry);
    }
    return files.get(url);
  }

  function decode(entry, engine = context) {
    if (!entry.decoding) {
      const pending = entry.bytes.then(bytes => engine.decodeAudioData(bytes.slice(0)));
      entry.decoding = pending;
      pending.then(buffer => {
        if (entry.decoding === pending) entry.buffer = buffer;
      }, () => {
        if (entry.decoding === pending) entry.decoding = undefined;
      });
    }
    return entry.decoding;
  }

  function prepare({finale = false} = {}) {
    if (muted && !finale) return;
    if (decoder === undefined) {
      const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      try { decoder = OfflineContext ? new OfflineContext(1, 1, 44100) : null; }
      catch { decoder = null; }
    }
    const cues = finale ? (muted ? [chosenFinale()] : [...accents, chosenFinale()]) : notes;
    for (const cue of cues) {
      const entry = file(cue);
      if (decoder || context) decode(entry, decoder || context);
    }
  }

  function unlock(allowMuted = false) {
    if ((!allowMuted && muted) || document.hidden) return;
    try {
      if (!context) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = muted ? 0 : volume;
        master.connect(context.destination);
      }
      if (context.state !== 'running') context.resume().catch(() => {});
      return context;
    } catch { return undefined; }
  }

  function stopVoice(isFinale = false) {
    const active = isFinale ? finaleVoice : voice;
    if (isFinale) { finaleGeneration++; finaleVoice = undefined; }
    else { generation++; voice = undefined; }
    if (!active) return;
    const {source, gain} = active;
    const now = context.currentTime;
    if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(now);
    else {
      const value = gain.gain.value;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(value, now);
    }
    silentAfter = now + fade;
    gain.gain.linearRampToValueAtTime(0, silentAfter);
    source.stop(silentAfter);
  }

  function stop() {
    finaleTrack = undefined;
    stopVoice();
    stopVoice(true);
  }

  function startSource(ctx, buffer, offset, cutoff, {isFinale = false, level = 1} = {}) {
    const when = Math.max(ctx.currentTime, silentAfter);
    const remaining = Math.min(buffer.duration, cutoff ?? Infinity) - offset;
    if (remaining <= 0) return;
    const gain = ctx.createGain();
    gain.gain.value = level;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(master);
    if (cutoff && cutoff < buffer.duration) {
      const fadeFrom = Math.max(0, cutoff - .7);
      gain.gain.setValueAtTime(level * (offset > fadeFrom ? remaining / (cutoff - fadeFrom) : 1), when + Math.max(0, fadeFrom - offset));
      gain.gain.linearRampToValueAtTime(0, when + remaining);
    }
    source.onended = () => {
      if (voice?.source === source) voice = undefined;
      if (finaleVoice?.source === source) finaleVoice = undefined;
      source.disconnect();
      gain.disconnect();
    };
    source.start(when, offset);
    if (cutoff && cutoff < buffer.duration) source.stop(when + remaining);
    if (isFinale) finaleVoice = {source, gain};
    else voice = {source, gain};
  }

  function play(cue, {limit} = {}) {
    stopVoice();
    const ctx = unlock();
    if (!ctx) return;
    const epoch = generation;
    const requested = performance.now();
    const entry = file(cue);
    const xylophone = selection.ornaments === 'i' && notes.includes(cue);
    function start(buffer) {
      const delay = (performance.now() - requested) / 1000;
      const isFinale = cue.startsWith('finale_');
      if (epoch !== generation || muted || ctx.state !== 'running' || document.hidden || delay > (isFinale ? .8 : .35)) return;
      // The restored mono xylophone notes are duplicated into the two output channels.
      const level = xylophone && buffer.numberOfChannels === 1 ? Math.SQRT1_2 : 1;
      startSource(ctx, buffer, delay > .12 && isFinale ? delay : 0, limit, {level});
    }
    if (entry.buffer && ctx.state === 'running') start(entry.buffer);
    else Promise.all([decode(entry), ctx.state === 'running' ? undefined : ctx.resume()]).then(([buffer]) => start(buffer)).catch(() => {});
  }

  function syncFinale() {
    const track = finaleTrack;
    if (!track || finaleVoice || track.pending || document.hidden) return;
    const ctx = unlock(true);
    if (!ctx) return;
    const epoch = finaleGeneration;
    function start(buffer) {
      if (epoch !== finaleGeneration || ctx.state !== 'running' || document.hidden) return;
      const elapsed = track.elapsed();
      if (elapsed == null) return;
      const lead = Math.max(0, silentAfter - ctx.currentTime);
      const offset = !track.started && elapsed < .12 ? 0 : elapsed + lead;
      startSource(ctx, buffer, offset, track.limit, {isFinale:true});
      track.started = !!finaleVoice;
    }
    if (track.entry.buffer && ctx.state === 'running') start(track.entry.buffer);
    else {
      track.pending = true;
      Promise.all([decode(track.entry), ctx.state === 'running' ? undefined : ctx.resume()])
        .then(([buffer]) => {
          track.pending = false;
          start(buffer);
          if (epoch !== finaleGeneration && track === finaleTrack && !document.hidden) syncFinale();
        })
        .catch(() => { track.pending = false; });
    }
  }

  function finale({limit, elapsed}) {
    stop();
    finaleTrack = {entry: file(chosenFinale()), limit, elapsed};
    syncFinale();
  }

  function select(next) {
    const cues = [...notes, ...accents];
    const pathsBefore = [...cues, chosenFinale()].map(pathFor);
    selection = next;
    const pathsNow = [...cues, chosenFinale()].map(pathFor);
    if (pathsBefore.every((path, index) => path === pathsNow[index])) return;

    const effectsChanged = pathsNow.slice(notes.length).some((path,index)=>path!==pathsBefore[index+notes.length]);
    if (effectsChanged) stop();
    for (const [path, entry] of files) {
      if (!pathsNow.includes(path)) {
        entry.buffer = undefined;
        entry.decoding = undefined;
      }
    }
    prepare();
    if (effectsChanged) prepare({finale: true});
  }

  function setMaster() {
    if (!master) return;
    const now = context.currentTime;
    const gain = master.gain;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
    else {
      const level = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(level, now);
    }
    gain.linearRampToValueAtTime(muted ? 0 : volume, now + .1);
  }

  function toggle() {
    muted = !muted;
    setMaster();
    if (muted) stopVoice();
    if (!muted) {
      unlock();
      syncFinale();
      prepare();
      prepare({finale: true});
    }
    try { if (preference) localStorage.setItem(preference, muted ? '1' : '0'); } catch {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopVoice(); stopVoice(true); }
    else syncFinale();
  });
  window.addEventListener('pagehide', stop);
  return {
    prepare, unlock, play, select, stop, toggle, finale, stopCue: () => stopVoice(),
    get muted() { return muted; },
    volume(value) {
      volume = value;
      setMaster();
    },
  };
}
