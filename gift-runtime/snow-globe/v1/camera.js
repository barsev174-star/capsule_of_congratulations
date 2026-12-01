export const swayLimit = 5.5 * Math.PI / 180;
export const returnDuration = 2200;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const ease = (t) => t ** 3 * (10 - t * (15 - 6 * t));
const easeReturn = (t) => (1 - Math.cos(Math.PI * t)) * .5;
const interpolate = (from, to, t) => from + (to - from) * t;

export function createCameraMotion({ initialZoom = 0, reduced = false, returnCurve = easeReturn } = {}) {
  let angle = 0, angleFrom = 0, angleTo = 0, angleStart = 0, angleDuration = 0;
  let zoom = initialZoom, zoomFrom = zoom, zoomTo = zoom, zoomStart = 0, zoomDuration = 0;
  let followAngle = false, followZoom = false, angleEasing = ease, last;

  function sample(now) {
    const dt = last === undefined ? 0 : Math.max(0, now - last);
    last = last === undefined ? now : Math.max(last, now);
    const angleProgress = angleDuration ? clamp((now - angleStart) / angleDuration, 0, 1) : 1;
    const zoomProgress = zoomDuration ? clamp((now - zoomStart) / zoomDuration, 0, 1) : 1;
    angle = followAngle ? interpolate(angle, angleTo, -Math.expm1(-dt / 40)) : interpolate(angleFrom, angleTo, angleEasing(angleProgress));
    zoom = followZoom ? interpolate(zoom, zoomTo, -Math.expm1(-dt / 48)) : interpolate(zoomFrom, zoomTo, ease(zoomProgress));
    return { angle, zoom, zoomTo };
  }
  function turn(target, now, duration, easing = ease) {
    sample(now);
    angleFrom = angle;
    angleTo = clamp(target, -swayLimit, swayLimit);
    angleStart = now;
    angleEasing = easing;
    followAngle = duration === undefined && !reduced;
    angleDuration = reduced ? 0 : duration || 0;
  }
  function scale(target, now, duration = 450) {
    sample(now);
    zoomFrom = zoom;
    zoomTo = clamp(target, 0, 1);
    zoomStart = now;
    followZoom = duration === null && !reduced;
    zoomDuration = reduced ? 0 : duration ?? 0;
  }
  return {
    sample, turn, scale,
    hold(now) { turn(sample(now).angle, now, 0); },
    release(now) { if (!reduced) turn(0, now, returnDuration, returnCurve); },
    reset(now) { turn(0, now, 450); },
    setReduced(value, now) {
      if (reduced === value) return;
      sample(now);
      reduced = value;
      turn(angle, now, 0);
      scale(zoom, now, 0);
    },
  };
}

export function wireCameraInput(surface, motion, { onTap, onZoom, locked=()=>false }) {
  const pointers = new Map();
  let origin, pinch;
  const span = () => {
    const [a, b] = pointers.values();
    return Math.max(8, Math.hypot(a.x - b.x, a.y - b.y));
  };
  function beginDrag(id, point, now, eligible) {
    motion.hold(now);
    origin = { id, x: point.x, y: point.y, angle: motion.sample(now).angle, swept: 0, eligible };
  }
  function changeZoom(value, now, duration) {
    motion.scale(value, now, duration);
    onZoom();
  }
  surface.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointers.size === 2 || locked()) return;
    const now = performance.now();
    const point = { x: event.clientX, y: event.clientY };
    const id = event.pointerId;
    pointers.set(id, point);
    surface.setPointerCapture(id);
    if (pointers.size === 1) {
      beginDrag(id, point, now, true);
      return;
    }
    motion.hold(now);
    origin = undefined;
    pinch = { span: span(), zoom: motion.sample(now).zoom };
  });
  surface.addEventListener('pointermove', (event) => {
    const id = event.pointerId;
    if (!pointers.has(id)) return;
    const now = performance.now();
    const point = { x: event.clientX, y: event.clientY };
    pointers.set(id, point);
    if (pinch) {
      changeZoom(pinch.zoom - Math.log(span() / pinch.span) * 1.6, now, null);
      return;
    }
    if (origin?.id !== id) return;
    const dx = point.x - origin.x;
    origin.swept = Math.max(origin.swept, Math.hypot(dx, point.y - origin.y));
    if (origin.swept < 7) return;
    const remaining = dx < 0 ? swayLimit - origin.angle : swayLimit + origin.angle;
    const angle = origin.angle - Math.sign(dx) * remaining * Math.tanh(Math.abs(dx) * .019);
    motion.turn(angle, now);
  });
  function finishPointer(event) {
    const id = event.pointerId;
    if (!pointers.delete(id)) return;
    const now = performance.now();
    if (pinch) {
      pinch = undefined;
      const [[nextId, point]] = pointers;
      beginDrag(nextId, point, now, false);
      return;
    }
    if (event.type === 'pointerup' && origin?.eligible && origin.swept < 7 &&
        Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 7) onTap(event.clientX, event.clientY);
    origin = undefined;
    if (!locked()) motion.release(now);
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(event, finishPointer);
  surface.addEventListener('wheel', (event) => {
    if (event.ctrlKey || pinch) return;
    event.preventDefault();
    if (locked()) return;
    if (origin) origin.eligible = false;
    const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? surface.clientHeight : 1;
    const now = performance.now();
    changeZoom(motion.sample(now).zoomTo + event.deltaY * unit * .0036, now, 385);
  }, { passive: false });
  surface.addEventListener('keydown', (event) => {
    if (locked()) return;
    const now = performance.now();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (!event.repeat && !pointers.size) motion.turn(event.key === 'ArrowLeft' ? swayLimit : -swayLimit, now, 320);
    } else if (event.key === '+' || event.key === '-') {
      event.preventDefault();
      changeZoom(event.key === '+' ? 0 : 1, now, 450);
    } else if (event.key === 'Home') {
      event.preventDefault();
      if (!pointers.size) motion.reset(now);
    }
  });
  surface.addEventListener('keyup', (event) => {
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !pointers.size && !locked()) motion.release(performance.now());
  });
  surface.addEventListener('blur', () => { if (!pointers.size && !locked()) motion.release(performance.now()); });
}
