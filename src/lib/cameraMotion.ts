/**
 * Camera mouse: the rear camera watches the scene, and how far the picture
 * shifts between frames is how far the phone has moved.
 */
const RANGE = 8;

/** Sideways and up/down movement of the camera between two grey frames, in pixels. */
export function bestShift(prev: Uint8Array, cur: Uint8Array, w: number, h: number) {
  const span = RANGE * 2 + 1;
  const costs = new Float64Array(span * span);
  let best = 0;
  for (let sy = -RANGE; sy <= RANGE; sy++) {
    for (let sx = -RANGE; sx <= RANGE; sx++) {
      let sum = 0;
      for (let y = RANGE; y < h - RANGE; y += 2) {
        for (let x = RANGE; x < w - RANGE; x += 2) {
          sum += Math.abs(cur[y * w + x] - prev[(y + sy) * w + x + sx]);
        }
      }
      const i = (sy + RANGE) * span + sx + RANGE;
      // Repeating patterns match in several places; lean towards the smaller move.
      costs[i] = sum * (1 + 0.012 * Math.hypot(sx, sy));
      if (i === 0 || costs[i] < costs[best]) best = i;
    }
  }
  const bx = best % span;
  const by = Math.floor(best / span);
  // Fit a curve through the neighbours to read movements smaller than a pixel.
  const refine = (at: number, step: number, pos: number) => {
    if (pos === 0 || pos === span - 1) return 0;
    const a = costs[at - step];
    const b = costs[at];
    const c = costs[at + step];
    const d = a - 2 * b + c;
    return d > 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d))) : 0;
  };
  return {x: bx - RANGE + refine(best, 1, bx), y: by - RANGE + refine(best, span, by)};
}

/** A blank wall or a covered lens gives nothing to follow. */
function hasDetail(frame: Uint8Array) {
  let sum = 0;
  for (let i = 1; i < frame.length; i++) sum += Math.abs(frame[i] - frame[i - 1]);
  return sum / frame.length > 2.5;
}

export async function startCameraMotion(onMove: (dx: number, dy: number) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {facingMode: 'environment', width: {ideal: 320}, height: {ideal: 240}, frameRate: {ideal: 60}},
    audio: false,
  });
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  await video.play();

  let frame = 0;
  let prev: Uint8Array | null = null;
  let prevAt = 0;
  let videoTime = -1;
  const tick = () => {
    frame = requestAnimationFrame(tick);
    if (!ctx || video.readyState < 2 || video.currentTime === videoTime) return;
    videoTime = video.currentTime;
    const w = video.videoWidth >= video.videoHeight ? 96 : 72;
    const h = video.videoWidth >= video.videoHeight ? 72 : 96;
    if (canvas.width !== w) {
      canvas.width = w;
      canvas.height = h;
      prev = null;
    }
    ctx.drawImage(video, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const grey = new Uint8Array(w * h);
    for (let i = 0; i < grey.length; i++) grey[i] = (rgba[i * 4] + rgba[i * 4 + 1] * 2 + rgba[i * 4 + 2]) >> 2;
    const now = performance.now();
    if (!prev || !hasDetail(grey)) {
      prev = grey;
      prevAt = now;
      return;
    }
    const shift = bestShift(prev, grey, w, h);
    const moved = Math.hypot(shift.x, shift.y);
    // A match at the very edge of the search is a guess, not a measurement.
    if (Math.abs(shift.x) >= RANGE || Math.abs(shift.y) >= RANGE) {
      prev = grey;
      prevAt = now;
      return;
    }
    // Below this is camera noise. Keeping the old frame lets slow movement add up.
    if (moved < 0.35) {
      if (now - prevAt > 300) {
        prev = grey;
        prevAt = now;
      }
      return;
    }
    prev = grey;
    prevAt = now;
    onMove(shift.x, shift.y);
  };
  frame = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frame);
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
}
