/**
 * A parametric 3D swing for metric tests: every angle, speed and position is
 * set by a known function of time, so each metric has an exact answer.
 *
 * Built in MediaPipe world coordinates (metres, hip-centred, +x image right,
 * +y down, +z away from the camera) for a RIGHT-handed hitter seen from the
 * open side: facing the camera, pitcher toward +x. A left-handed hitter is
 * the exact mirror image (x → −x, left/right labels exchanged), so mirrored
 * metrics must come out identical.
 *
 * Images are an orthographic projection: 400 px per metre on a 1920×1080
 * frame, so 2D and 3D estimates agree where they should.
 */
import type { Handedness, PhaseEvents, PhaseName } from '../model/types';
import { LANDMARK_COUNT, LM } from '../pose/skeleton';
import type { NormalizedPoint, PoseFrame, WorldPoint } from '../pose/types';
import { SWAP_GROUPS } from '../signal/swaps';
import { add, scale, v3 } from './vec';
import type { Vec3 } from './vec';

export const SYN_WIDTH = 1920;
export const SYN_HEIGHT = 1080;
const PX_PER_M = 400;

export type Profile = (t: number) => number;

export interface SwingSpec {
  fps: number;
  handedness: Handedness;
  durationSec: number;
  /** Event times, seconds. */
  events: Partial<Record<PhaseName, number>>;
  /** Pelvis rotation toward the pitcher, degrees. */
  pelvisDeg: Profile;
  /** Torso (shoulder line) rotation toward the pitcher, degrees. */
  torsoDeg: Profile;
  /** Lead upper arm direction in the horizontal plane, degrees. */
  armDeg: Profile;
  /** Lead knee flexion, degrees (0 = straight). */
  leadKneeFlexionDeg: Profile;
  /** Lead ankle displacement toward the pitcher, metres. */
  strideM: Profile;
  /** Hand path angle (degrees) on a circle of `handRadiusM` around the chest. */
  handDeg: Profile;
  handRadiusM: number;
  /** Hands drifting back, away from the pitcher, during the load, metres. */
  handLoadM: Profile;
  /** Head displacement toward the pitcher and downward, metres. */
  headTowardM: Profile;
  headDownM: Profile;
  visibility: number;
}

const zero: Profile = () => 0;

/** Smooth 0 → 1 step between t0 and t1 (cubic). */
export const smoothstep =
  (t0: number, t1: number): Profile =>
  (t) => {
    const x = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    return x * x * (3 - 2 * x);
  };

/**
 * Angle profile whose rate is a Gaussian pulse: total change `amount`, peak
 * rate at `peakSec`, width `sigmaSec`. Peak rate = amount / (σ√(2π)).
 */
export function pulse(amount: number, peakSec: number, sigmaSec: number): Profile {
  return (t) => (amount / 2) * (1 + erf((t - peakSec) / (sigmaSec * Math.SQRT2)));
}
export const pulsePeakRate = (amount: number, sigmaSec: number) =>
  amount / (sigmaSec * Math.sqrt(2 * Math.PI));

/** Error function (Abramowitz–Stegun 7.1.26 is too coarse for rate tests: use a series/continued fraction). */
function erf(x: number): number {
  // High-precision erf via the complementary error function's continued fraction for |x| > 2.5,
  // Taylor series otherwise.
  const ax = Math.abs(x);
  if (ax < 2.5) {
    let sum = x;
    let term = x;
    for (let n = 1; n < 80; n++) {
      term *= (-x * x) / n;
      sum += term / (2 * n + 1);
    }
    return (2 / Math.sqrt(Math.PI)) * sum;
  }
  // erfc continued fraction (Lentz).
  let f = ax;
  let c = ax;
  let d = 0;
  for (let n = 1; n < 200; n++) {
    const an = n / 2;
    d = ax + an * d;
    d = d === 0 ? 1e-300 : 1 / d;
    c = ax + an / c;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  const erfc = Math.exp(-ax * ax) / (Math.sqrt(Math.PI) * f);
  return Math.sign(x) * (1 - erfc);
}

export const DEFAULT_EVENTS: Record<PhaseName, number> = {
  stance: 0.05,
  loadStart: 0.25,
  strideStart: 0.35,
  footPlant: 0.6,
  launch: 0.64,
  contact: 0.8,
  followThrough: 1.0,
};

export function swingSpec(over: Partial<SwingSpec> = {}): SwingSpec {
  return {
    fps: 240,
    handedness: 'R',
    durationSec: 1.1,
    events: DEFAULT_EVENTS,
    pelvisDeg: zero,
    torsoDeg: zero,
    armDeg: zero,
    leadKneeFlexionDeg: () => 20,
    strideM: zero,
    handDeg: zero,
    handRadiusM: 0.6,
    handLoadM: zero,
    headTowardM: zero,
    headDownM: zero,
    visibility: 0.95,
    ...over,
  };
}

const dirH = (deg: number): Vec3 => {
  const r = (deg * Math.PI) / 180;
  return v3(Math.cos(r), 0, Math.sin(r));
};

/** Knee position giving `flexionDeg` between hip and ankle, bending forward (toward the camera). */
function knee(hip: Vec3, ankle: Vec3, flexionDeg: number): Vec3 {
  const D = Math.hypot(ankle.x - hip.x, ankle.y - hip.y, ankle.z - hip.z);
  const inner = ((180 - flexionDeg) * Math.PI) / 180; // knee angle
  const segment = D / (2 * Math.sin(inner / 2));
  const offset = Math.sqrt(Math.max(0, segment * segment - (D * D) / 4));
  return add(scale(add(hip, ankle), 0.5), v3(0, 0, -offset));
}

/** World landmarks (right-handed hitter) at time t. */
function rightHandedWorld(s: SwingSpec, t: number): Vec3[] {
  const pts: Vec3[] = new Array<Vec3>(LANDMARK_COUNT).fill(v3(0, 0, 0));
  const pel = dirH(s.pelvisDeg(t));
  const tor = dirH(s.torsoDeg(t));
  // Lead = left side (toward +x).
  const lHip = scale(pel, 0.15);
  const rHip = scale(pel, -0.15);
  const chest = v3(0, -0.5, 0);
  const lSh = add(chest, scale(tor, 0.2));
  const rSh = add(chest, scale(tor, -0.2));
  const lAnk = v3(0.25 + s.strideM(t), 0.9, 0);
  const rAnk = v3(-0.25, 0.9, 0);
  const lKnee = knee(lHip, lAnk, s.leadKneeFlexionDeg(t));
  const rKnee = knee(rHip, rAnk, 20);
  const lElbow = add(lSh, scale(dirH(s.armDeg(t)), 0.3));
  const rElbow = add(rSh, v3(0, 0.25, -0.05));
  const hands = add(v3(-s.handLoadM(t), -0.3, -0.2), scale(dirH(s.handDeg(t)), s.handRadiusM));
  const nose = v3(s.headTowardM(t), -0.75 + s.headDownM(t), -0.08);

  pts[LM.left_hip] = lHip;
  pts[LM.right_hip] = rHip;
  pts[LM.left_shoulder] = lSh;
  pts[LM.right_shoulder] = rSh;
  pts[LM.left_knee] = lKnee;
  pts[LM.right_knee] = rKnee;
  pts[LM.left_ankle] = lAnk;
  pts[LM.right_ankle] = rAnk;
  pts[LM.left_heel] = add(lAnk, v3(0, 0.03, 0.05));
  pts[LM.right_heel] = add(rAnk, v3(0, 0.03, 0.05));
  pts[LM.left_foot_index] = add(lAnk, v3(0, 0.05, -0.12));
  pts[LM.right_foot_index] = add(rAnk, v3(0, 0.05, -0.12));
  pts[LM.left_elbow] = lElbow;
  pts[LM.right_elbow] = rElbow;
  for (const i of [
    LM.left_wrist,
    LM.right_wrist,
    LM.left_pinky,
    LM.right_pinky,
    LM.left_index,
    LM.right_index,
    LM.left_thumb,
    LM.right_thumb,
  ]) {
    pts[i] = hands;
  }
  pts[LM.nose] = nose;
  // Face points symmetric about the nose, so the head point equals the nose.
  for (const [l, r] of SWAP_GROUPS.face) {
    const k = l === LM.left_ear ? 0.07 : 0.03;
    pts[l] = add(nose, v3(k, 0, 0.02));
    pts[r] = add(nose, v3(-k, 0, 0.02));
  }
  return pts;
}

/** Mirror a right-handed pose into a left-handed one: x → −x, left/right exchanged. */
function mirror(pts: Vec3[]): Vec3[] {
  const out = pts.map((p) => v3(-p.x, p.y, p.z));
  for (const group of Object.values(SWAP_GROUPS)) {
    for (const [l, r] of group) {
      const a = out[l]!;
      out[l] = out[r]!;
      out[r] = a;
    }
  }
  return out;
}

const toImage = (p: Vec3, vis: number): NormalizedPoint => ({
  x: (SYN_WIDTH / 2 + PX_PER_M * p.x) / SYN_WIDTH,
  y: (SYN_HEIGHT * 0.45 + PX_PER_M * p.y) / SYN_HEIGHT,
  z: p.z,
  visibility: vis,
});

export interface SyntheticSwing {
  frames: PoseFrame[];
  realTimes: number[];
  phases: PhaseEvents;
  videoWidth: number;
  videoHeight: number;
}

export function syntheticSwing(spec: SwingSpec): SyntheticSwing {
  const n = Math.round(spec.durationSec * spec.fps);
  const realTimes = Array.from({ length: n }, (_, i) => (i + 0.5) / spec.fps);
  const frames = realTimes.map((t, index): PoseFrame => {
    let w = rightHandedWorld(spec, t);
    if (spec.handedness === 'L') w = mirror(w);
    const worldLandmarks: WorldPoint[] = w.map((p) => ({ ...p, visibility: spec.visibility }));
    return {
      index,
      timeSec: t,
      landmarks: w.map((p) => toImage(p, spec.visibility)),
      worldLandmarks,
      candidateIndex: 0,
    };
  });
  const names: PhaseName[] = [
    'stance',
    'loadStart',
    'strideStart',
    'footPlant',
    'launch',
    'contact',
    'followThrough',
  ];
  const events = Object.fromEntries(
    names.map((k) => {
      const t = spec.events[k];
      return [k, t == null ? null : { timeMs: t * 1000, source: 'auto' as const }];
    }),
  ) as PhaseEvents['events'];
  return {
    frames,
    realTimes,
    phases: { events, needsReview: false },
    videoWidth: SYN_WIDTH,
    videoHeight: SYN_HEIGHT,
  };
}

/** A realistic-looking swing with every metric defined (for mirror and end-to-end tests). */
export function fullSwingSpec(over: Partial<SwingSpec> = {}): SwingSpec {
  return swingSpec({
    pelvisDeg: (t) => -15 * smoothstep(0.25, 0.45)(t) + pulse(100, 0.7, 0.03)(t),
    torsoDeg: (t) => -25 * smoothstep(0.25, 0.5)(t) + pulse(115, 0.72, 0.028)(t),
    armDeg: pulse(120, 0.74, 0.025),
    leadKneeFlexionDeg: (t) => 35 - 20 * smoothstep(0.6, 0.8)(t),
    strideM: (t) => 0.45 * smoothstep(0.35, 0.6)(t),
    handDeg: pulse(120, 0.78, 0.03),
    handLoadM: (t) => 0.08 * smoothstep(0.25, 0.4)(t),
    headTowardM: (t) => 0.04 * smoothstep(0.3, 0.7)(t),
    headDownM: (t) => 0.02 * smoothstep(0.5, 0.8)(t),
    ...over,
  });
}
