const clamp = (value) => Math.min(1, Math.max(0, value));

function ease(value) {
  const t = clamp(value);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
const between = (seconds, start, end) => ease((seconds - start) / (end - start));

export const finaleEnd = 25.0;
export const snowStart = 4.95;
export const shakeEnd = 20.6;

export function createFinale() {
  let elapsed = 0;
  let mode = 'ordinary';
  let kind = 'full';
  function show(next, effect='full') {
    elapsed = 0;
    mode = next;
    kind = effect;
  }
  function step(delta, reduced) {
    if (mode === 'playing') elapsed += delta;
    const active = mode === 'playing';
    if (!active || elapsed >= (kind==='shake' ? shakeEnd : reduced ? 3.5 : finaleEnd)) {
      if (active) mode = 'complete';
      const lit = Number(mode === 'complete');
      return {mode,elapsed,kind,phase:mode,star:lit,light:lit,wave:lit,snow:0,roll:0,pitch:0};
    }
    const t = elapsed;
    if (reduced && kind!=='shake') {
      const star=between(t,.35,1.65), light=between(t,1.08,3.4);
      return {mode,elapsed:t,kind,phase:t<1.1?'star':'warmth',star,light,wave:light,snow:0,roll:0,pitch:0};
    }
    const shaking=kind==='shake';
    const firstGlow = 1 - (1 - clamp(t / .25)) ** 3;
    const star=shaking ? 1 : .19*firstGlow + .81*between(t,.06,1.77);
    const wave=shaking ? 1 : between(t,1.74,4.18);
    const light=shaking ? 1 : between(t,2.52,4.68);
    const rock=t-(shaking ? 0 : 4.18);
    const impact=between(rock,0,.58)*(1-between(rock,1.25,2.55));
    const angle=rock*Math.PI*1.36;
    const storm=t-(shaking ? .58 : snowStart);
    const phase=!shaking && t<1.74 ? 'star' : !shaking && t<4.18 ? 'wave' :
      storm<=0 ? 'rock' : storm<1.45 ? 'lift' : storm<11.05 ? 'swirl' : 'settle';
    return {mode,elapsed:t,kind,phase,star,light,wave,snow:Math.max(0,storm),
      roll:.049*impact*Math.sin(angle),pitch:.026*impact*Math.cos(angle*.77+.35)};
  }
  return {step,play(effect='full') {
    if (mode === 'playing') return false;
    show('playing',effect);
    return true;
  },reset:()=>show('ordinary'),show:(lit)=>show(lit?'complete':'ordinary')};
}
