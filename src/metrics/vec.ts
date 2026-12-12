/** Minimal 3D vector helpers for metric code. */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => v3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => v3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, k: number): Vec3 => v3(a.x * k, a.y * k, a.z * k);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const norm = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const mid = (a: Vec3, b: Vec3): Vec3 => scale(add(a, b), 0.5);

/** Unit vector, or null if `a` is (nearly) zero. */
export function unit(a: Vec3): Vec3 | null {
  const n = norm(a);
  return n > 1e-12 ? scale(a, 1 / n) : null;
}

/** Component of `p` perpendicular to unit vector `v`: p − (p·v)v. */
export const projectOut = (p: Vec3, v: Vec3): Vec3 => sub(p, scale(v, dot(p, v)));

/** Angle between two vectors in degrees, argument clamped to [−1, 1]. */
export function angleDeg(a: Vec3, b: Vec3): number | null {
  const n = norm(a) * norm(b);
  if (!(n > 1e-12)) return null;
  return (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / n))) * 180) / Math.PI;
}

/** Mean of vectors (null if none). */
export function mean(vs: readonly Vec3[]): Vec3 | null {
  if (vs.length === 0) return null;
  return scale(
    vs.reduce((s, v) => add(s, v), v3(0, 0, 0)),
    1 / vs.length,
  );
}
