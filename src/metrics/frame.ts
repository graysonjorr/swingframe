/**
 * The body's rotation frame: vertical axis, horizontal basis, and segment
 * rotation angles around the vertical (CHAIN_MODEL.md §2.3, §3.1).
 *
 * MediaPipe world landmarks (measured on our sample clips, see
 * src/signal/README.md and METRICS.md): metres, origin at the hip midpoint,
 * +x = image right, +y = DOWN, +z = away from the camera. Right-handed.
 */
import type { Handedness, VerticalMethod } from '../model/types';
import { LM } from '../pose/skeleton';
import type { PoseFrame } from '../pose/types';
import { handSign } from './sides';
import { angleDeg, cross, dot, mean, mid, projectOut, sub, unit, v3 } from './vec';
import type { Vec3 } from './vec';

/** "Up" in MediaPipe world coordinates (y points down). */
export const CAMERA_UP: Vec3 = v3(0, -1, 0);
/** Warn when the camera and trunk verticals disagree by more than this. */
export const VERTICAL_DISAGREE_DEG = 20;

export interface BodyFrame {
  /** Unit vertical (up). */
  v: Vec3;
  /** Unit horizontal: the stance pelvis line (back hip → lead hip). */
  e1: Vec3;
  /** Unit horizontal: v × e1. */
  e2: Vec3;
  method: VerticalMethod;
  /** Angle between the camera-up and stance-trunk verticals, degrees. */
  verticalDisagreementDeg: number | null;
}

const P = (p: { x: number; y: number; z: number }): Vec3 => v3(p.x, p.y, p.z);

/** World point of landmark `i` in frame `f`, or null. */
export const world = (f: PoseFrame | undefined, i: number): Vec3 | null => {
  const p = f?.worldLandmarks?.[i];
  return p ? P(p) : null;
};

/** Unit trunk direction (mid-hip → mid-shoulder), averaged over `frames`. */
export function trunkUp(frames: readonly PoseFrame[]): Vec3 | null {
  const dirs = frames.flatMap((f) => {
    const ls = world(f, LM.left_shoulder);
    const rs = world(f, LM.right_shoulder);
    const lh = world(f, LM.left_hip);
    const rh = world(f, LM.right_hip);
    if (!ls || !rs || !lh || !rh) return [];
    const u = unit(sub(mid(ls, rs), mid(lh, rh)));
    return u ? [u] : [];
  });
  const m = mean(dirs);
  return m ? unit(m) : null;
}

/**
 * Build the rotation frame from the stance frames.
 * `lead`/`back` are hip landmark indices (see sides.ts).
 */
export function bodyFrame(
  stance: readonly PoseFrame[],
  leadHip: number,
  backHip: number,
  method: VerticalMethod = 'camera',
): BodyFrame | null {
  const trunk = trunkUp(stance);
  const v = method === 'trunk' ? trunk : CAMERA_UP;
  if (!v) return null;
  const lines = stance.flatMap((f) => {
    const a = world(f, leadHip);
    const b = world(f, backHip);
    return a && b ? [sub(a, b)] : [];
  });
  const line = mean(lines);
  const e1 = line ? unit(projectOut(line, v)) : null;
  if (!e1) return null;
  return {
    v,
    e1,
    e2: cross(v, e1),
    method,
    verticalDisagreementDeg: trunk ? angleDeg(trunk, CAMERA_UP) : null,
  };
}

/**
 * Rotation angle (degrees, not yet unwrapped) of the segment `from → to` around
 * the vertical, per frame: atan2(L_h·e2, L_h·e1) × handedness sign, so that
 * rotating toward the pitcher is positive for both handedness. Null where a
 * landmark is missing.
 */
export function segmentAngles(
  frames: readonly PoseFrame[],
  to: number,
  from: number,
  frame: BodyFrame,
  handedness: Handedness,
): (number | null)[] {
  const s = handSign(handedness);
  return frames.map((f) => {
    const a = world(f, to);
    const b = world(f, from);
    if (!a || !b) return null;
    const L = projectOut(sub(a, b), frame.v);
    if (!(Math.hypot(dot(L, frame.e1), dot(L, frame.e2)) > 1e-9)) return null;
    return ((Math.atan2(dot(L, frame.e2), dot(L, frame.e1)) * 180) / Math.PI) * s;
  });
}
