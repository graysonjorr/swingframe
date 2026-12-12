/**
 * Compact storage for the athlete's per-frame landmarks (CHAIN_MODEL.md §1.1:
 * raw frames are stored separately from the swing record so records stay
 * small and swings can be re-analysed when formulas change).
 *
 * We store the athlete as DETECTED (before gap filling/smoothing), so any
 * future signal processing can be re-run. Typed arrays are stored natively by
 * IndexedDB — about 1.3 MB for 5 s at 240 fps (vs ~5× that as JSON).
 */
import type { NormalizedPoint, PoseFrame } from '../pose/types';

export const LANDMARK_BLOB_VERSION = 1;
const VALUES_PER_POINT = 4; // x, y, z, visibility

export interface LandmarkBlob {
  swingId: string;
  version: number;
  frameCount: number;
  landmarkCount: number;
  /** Video-time seconds of each sampled frame. */
  timesSec: Float64Array;
  /** Which detection was the athlete in each frame; -1 = athlete not found. */
  candidateIndex: Int8Array;
  /** frameCount × landmarkCount × (x, y, z, visibility), normalized image coords; NaN when absent. */
  image: Float32Array;
  /** Same layout, MediaPipe world coords (metres, hip-centred; +x right, +y down, +z away). */
  world: Float32Array;
}

export function encodeLandmarks(
  swingId: string,
  frames: readonly PoseFrame[],
  landmarkCount = 33,
): LandmarkBlob {
  const n = frames.length;
  const stride = landmarkCount * VALUES_PER_POINT;
  const image = new Float32Array(n * stride).fill(Number.NaN);
  const world = new Float32Array(n * stride).fill(Number.NaN);
  const timesSec = new Float64Array(n);
  const candidateIndex = new Int8Array(n).fill(-1);

  const put = (dst: Float32Array, base: number, pts: readonly NormalizedPoint[] | null) => {
    if (!pts) return;
    for (let i = 0; i < landmarkCount; i++) {
      const p = pts[i];
      if (!p) continue;
      const o = base + i * VALUES_PER_POINT;
      dst[o] = p.x;
      dst[o + 1] = p.y;
      dst[o + 2] = p.z;
      dst[o + 3] = p.visibility;
    }
  };

  frames.forEach((f, fi) => {
    timesSec[fi] = f.timeSec;
    if (f.landmarks) candidateIndex[fi] = Math.max(0, Math.min(f.candidateIndex, 127));
    put(image, fi * stride, f.landmarks);
    put(world, fi * stride, f.worldLandmarks);
  });

  return {
    swingId,
    version: LANDMARK_BLOB_VERSION,
    frameCount: n,
    landmarkCount,
    timesSec,
    candidateIndex,
    image,
    world,
  };
}

export function decodeLandmarks(blob: LandmarkBlob): PoseFrame[] {
  if (blob.version !== LANDMARK_BLOB_VERSION) {
    throw new Error(`Unsupported landmark data version ${blob.version}`);
  }
  const stride = blob.landmarkCount * VALUES_PER_POINT;
  const read = (src: Float32Array, base: number): NormalizedPoint[] =>
    Array.from({ length: blob.landmarkCount }, (_, i) => {
      const o = base + i * VALUES_PER_POINT;
      return { x: src[o]!, y: src[o + 1]!, z: src[o + 2]!, visibility: src[o + 3]! };
    });

  return Array.from({ length: blob.frameCount }, (_, fi) => {
    const present = blob.candidateIndex[fi]! >= 0;
    const base = fi * stride;
    return {
      index: fi,
      timeSec: blob.timesSec[fi]!,
      landmarks: present ? read(blob.image, base) : null,
      worldLandmarks: present && !Number.isNaN(blob.world[base]!) ? read(blob.world, base) : null,
      candidateIndex: present ? blob.candidateIndex[fi]! : -1,
    };
  });
}

/** Approximate stored size in bytes. */
export const landmarkBlobBytes = (b: LandmarkBlob): number =>
  b.timesSec.byteLength + b.candidateIndex.byteLength + b.image.byteLength + b.world.byteLength;
