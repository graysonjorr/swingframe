/**
 * Repeated-frame detection.
 *
 * Screen recordings of replays, and videos converted to a higher frame rate,
 * show the same picture for several frames in a row. The body then appears to
 * stand still and jump, so speeds and phase timing are meaningless. The file
 * header can't reveal this (the frames are real frames that happen to be
 * identical), so each sampled frame is compared with the previous one: shrunk
 * to a tiny greyscale image, an unchanged picture differs by almost nothing,
 * while real camera footage always changes a little (sensor noise, motion).
 */

/** Size of the greyscale thumbnail compared between frames. */
export const THUMB_WIDTH = 64;
export const THUMB_HEIGHT = 36;
/** Mean absolute grey-level change (0–255) below which a frame counts as a repeat. */
export const REPEAT_CHANGE = 0.5;
/** Warn when more than this fraction of frames repeat the one before. */
export const MAX_REPEAT_FRACTION = 0.2;

/** Mean absolute difference of two equal-length grey images, 0–255. */
export function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length;
}

/** Grey levels (Rec. 601 luma) of RGBA pixel data. */
export function toGrey(rgba: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = (299 * rgba[i]! + 587 * rgba[i + 1]! + 114 * rgba[i + 2]!) / 1000;
  }
  return out;
}

/** Fraction of frames (after the first) whose change is below REPEAT_CHANGE. Null if unknown. */
export function repeatedFraction(changes: readonly (number | null | undefined)[]): number | null {
  const known = changes.filter((c): c is number => c != null && Number.isFinite(c));
  if (known.length === 0) return null;
  return known.filter((c) => c < REPEAT_CHANGE).length / known.length;
}

/**
 * Returns a function that measures how much the video's current picture
 * changed since its previous call (null the first time, or if the browser
 * won't let us read pixels).
 */
export function createFrameDiffer(): (video: HTMLVideoElement) => number | null {
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_WIDTH;
  canvas.height = THUMB_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let previous: Uint8Array | null = null;
  return (video) => {
    if (!ctx) return null;
    try {
      ctx.drawImage(video, 0, 0, THUMB_WIDTH, THUMB_HEIGHT);
      const grey = toGrey(ctx.getImageData(0, 0, THUMB_WIDTH, THUMB_HEIGHT).data);
      const change = previous ? meanAbsDiff(previous, grey) : null;
      previous = grey;
      return change;
    } catch {
      return null;
    }
  };
}
