/**
 * Left/right label glitches: fix brief ones, flag the rest.
 *
 * The pose model sometimes labels the athlete's left side as the right for a
 * frame or two, especially side-on, when limbs overlap in the image. Left vs
 * right matters: lead vs back side decides which knee, ankle and arm each
 * metric uses.
 *
 * What real video showed (see src/signal/README.md):
 *  - Brief glitches: one or a few frames that disagree with matching frames
 *    on both sides. Safe to fix, because both neighbours agree.
 *  - Longer stretches where the model can't decide which way the athlete
 *    faces (seen from behind, another person overlapping). Copying the
 *    previous frame's labels can't settle that: it carried an earlier model
 *    mistake forward and turned correct frames wrong. These are left as
 *    detected and flagged, so dependent metrics are marked low confidence.
 *
 * Method, within each continuous stretch of detected frames:
 *
 * 1. Transition test between a frame and the (corrected) frame before it.
 *    For a relabelling T (whole body, arms, legs or face), over T's pairs:
 *
 *      keep = Σ |L(t) − L(t−1)| + |R(t) − R(t−1)|     labels as given
 *      swap = Σ |L(t) − R(t−1)| + |R(t) − L(t−1)|     labels exchanged
 *
 *    T is a transition if swap < SWAP_RATIO × keep and the labelled motion is
 *    an implausible jump (mean per point > MIN_JUMP torso lengths). Limbs
 *    genuinely crossing move little per frame, so they fail the second test.
 *    Distances are 2D image distances with x scaled by the aspect ratio.
 *
 * 2. Anatomy: T is only used if the relabelled frame's 3D shoulder line and
 *    hip line point less than 90° apart (world x–z plane). Hip–shoulder
 *    separation in a swing peaks around 40–60°; crossed labels give ~180°.
 *    In the image the same test applies when both lines are clearly wide
 *    (side-on they shrink and can legitimately cross a little).
 *
 *    Image and 3D labels are checked separately: in a real glitch frame the
 *    image may show only the legs swapped while the whole 3D body flipped
 *    (shoulders overlap side-on), and one relabelling can't fix both.
 *
 * 3. Glitch: a transition T, then within MAX_GLITCH_SEC the frames go back to
 *    the original labelling. The frames in between are relabelled with T. A
 *    short run at the very start or end of a stretch that disagrees with
 *    everything after (or before) it counts too.
 *
 * 4. Anything else is left as detected and marked `labelsUncertain`: from the
 *    switch to the return (if within MAX_UNCERTAIN_SEC), or just the two
 *    frames around the switch if the labelling never comes back.
 */
import { LM } from '../pose/skeleton';
import type { PoseFrame } from '../pose/types';

type Pair = readonly [left: number, right: number];

/** Left/right landmark pairs, grouped by the body part that tends to swap together. */
export const SWAP_GROUPS: Record<'face' | 'arms' | 'legs', readonly Pair[]> = {
  face: [
    [LM.left_eye_inner, LM.right_eye_inner],
    [LM.left_eye, LM.right_eye],
    [LM.left_eye_outer, LM.right_eye_outer],
    [LM.left_ear, LM.right_ear],
    [LM.mouth_left, LM.mouth_right],
  ],
  arms: [
    [LM.left_shoulder, LM.right_shoulder],
    [LM.left_elbow, LM.right_elbow],
    [LM.left_wrist, LM.right_wrist],
    [LM.left_pinky, LM.right_pinky],
    [LM.left_index, LM.right_index],
    [LM.left_thumb, LM.right_thumb],
  ],
  legs: [
    [LM.left_hip, LM.right_hip],
    [LM.left_knee, LM.right_knee],
    [LM.left_ankle, LM.right_ankle],
    [LM.left_heel, LM.right_heel],
    [LM.left_foot_index, LM.right_foot_index],
  ],
};
export type SwapGroup = keyof typeof SWAP_GROUPS;

/** Exchanged labels must fit at least this much better (swap < ratio × keep). */
export const SWAP_RATIO = 0.4;
/** Labelled motion must exceed this mean jump per point, in torso lengths. */
export const MIN_JUMP = 0.1;
/** Longest run fixed as a glitch (real seconds, first glitch frame to the return). */
export const MAX_GLITCH_SEC = 0.1;
/** Longest run flagged as uncertain between a switch and its return. */
export const MAX_UNCERTAIN_SEC = 1;
/** Don't compare across gaps longer than this (real seconds): no reliable reference. */
export const MAX_REFERENCE_AGE_SEC = 0.1;

export interface SwapResult {
  /** Glitches relabelled; unresolved frames carry `labelsUncertain: true`. */
  frames: PoseFrame[];
  /** For each group, the frame indices that were relabelled. */
  swapped: Record<SwapGroup, number[]>;
  /** Number of frames relabelled. */
  swappedFrames: number;
  /** Frame indices left as detected but marked `labelsUncertain`. */
  uncertain: number[];
}

type Pts = readonly { x: number; y: number; z: number }[];

/**
 * One coordinate space the labels are checked in. Image and 3D labels are
 * checked separately: on real video the model's image points and 3D points
 * can disagree in a glitch frame (e.g. only the legs swap in the image while
 * the whole 3D body flips), and one relabelling can't fix both.
 */
interface Space {
  points: (i: number) => Pts | null;
  dist: (a: Pts[number], b: Pts[number]) => number;
  /** False if the relabelled points are anatomically impossible. */
  sound: (p: Pts) => boolean;
}

/**
 * True if the shoulder line and the hip line point more than 90° apart in
 * the horizontal (x–z) plane of the world landmarks: labels crossed between
 * upper and lower body. False when undecidable (missing or degenerate).
 */
export function bodyCrossed(world: readonly { x: number; z: number }[] | null): boolean {
  if (!world) return false;
  const ls = world[LM.left_shoulder];
  const rs = world[LM.right_shoulder];
  const lh = world[LM.left_hip];
  const rh = world[LM.right_hip];
  if (!ls || !rs || !lh || !rh) return false;
  const sx = ls.x - rs.x;
  const sz = ls.z - rs.z;
  const hx = lh.x - rh.x;
  const hz = lh.z - rh.z;
  const norms = Math.hypot(sx, sz) * Math.hypot(hx, hz);
  if (!(norms > 1e-9)) return false;
  return (sx * hx + sz * hz) / norms < 0;
}

/** Shoulder or hip line narrower than this (torso lengths) is too foreshortened to judge in 2D. */
export const MIN_LINE_WIDTH_2D = 0.25;

/**
 * 2D version of bodyCrossed, for image landmarks (x scaled by `aspect`):
 * the shoulder line and hip line point opposite ways while both are clearly
 * visible (at least MIN_LINE_WIDTH_2D torso lengths wide). Side-on, both
 * lines shrink towards a point and can legitimately cross a little, so
 * narrow lines are never called crossed.
 */
export function imageBodyCrossed(
  lm: readonly { x: number; y: number }[] | null,
  aspect: number,
): boolean {
  if (!lm) return false;
  const ls = lm[LM.left_shoulder];
  const rs = lm[LM.right_shoulder];
  const lh = lm[LM.left_hip];
  const rh = lm[LM.right_hip];
  if (!ls || !rs || !lh || !rh) return false;
  const sx = (ls.x - rs.x) * aspect;
  const sy = ls.y - rs.y;
  const hx = (lh.x - rh.x) * aspect;
  const hy = lh.y - rh.y;
  const torso = Math.hypot(
    ((ls.x + rs.x - lh.x - rh.x) / 2) * aspect,
    (ls.y + rs.y - lh.y - rh.y) / 2,
  );
  const sw = Math.hypot(sx, sy);
  const hw = Math.hypot(hx, hy);
  if (!(torso > 0) || sw < MIN_LINE_WIDTH_2D * torso || hw < MIN_LINE_WIDTH_2D * torso)
    return false;
  return sx * hx + sy * hy < 0;
}

/** Copy of `points` with the given groups' left/right labels exchanged. */
function relabel<T>(points: readonly T[], groups: readonly SwapGroup[]): T[] {
  const out = [...points];
  for (const g of groups) {
    for (const [l, r] of SWAP_GROUPS[g]) {
      out[l] = points[r]!;
      out[r] = points[l]!;
    }
  }
  return out;
}

function torsoLength(p: Pts, space: Space): number {
  const mid = (i: number, j: number) => ({
    x: (p[i]!.x + p[j]!.x) / 2,
    y: (p[i]!.y + p[j]!.y) / 2,
    z: (p[i]!.z + p[j]!.z) / 2,
  });
  return space.dist(mid(LM.left_shoulder, LM.right_shoulder), mid(LM.left_hip, LM.right_hip));
}

/**
 * How well `cur` follows `prev` over the given groups, with labels as given
 * (keep) and exchanged (swap). `exchanged` = exchanged labels fit much better
 * and the labelled motion is an implausible jump.
 */
function fit(prev: Pts, cur: Pts, groups: readonly SwapGroup[], space: Space) {
  let keep = 0;
  let swap = 0;
  let points = 0;
  for (const g of groups) {
    for (const [l, r] of SWAP_GROUPS[g]) {
      keep += space.dist(cur[l]!, prev[l]!) + space.dist(cur[r]!, prev[r]!);
      swap += space.dist(cur[l]!, prev[r]!) + space.dist(cur[r]!, prev[l]!);
      points += 2;
    }
  }
  const scale = torsoLength(prev, space);
  const jump = scale > 0 && keep / points > MIN_JUMP * scale;
  return { exchanged: jump && swap < SWAP_RATIO * keep, ratio: keep > 0 ? swap / keep : 1 };
}

/**
 * Relabellings of `cur` worth trying after `prev`: first every body part
 * whose labels jumped (judged part by part), then each of those parts alone,
 * best fit first, then the whole body. Empty if no part's labels jumped.
 */
function transitions(prev: Pts, cur: Pts, space: Space): (readonly SwapGroup[])[] {
  const parts: SwapGroup[] = (['face', 'arms', 'legs'] as const)
    .map((g) => ({ g, f: fit(prev, cur, [g], space) }))
    .filter((c) => c.f.exchanged)
    .sort((a, b) => a.f.ratio - b.f.ratio)
    .map((c) => c.g);
  // Arms and legs flipping together is a whole-body flip (the model changed
  // its mind about which way the athlete faces): the face flips with them,
  // even if its points are too close together to show it.
  if (parts.includes('arms') && parts.includes('legs') && !parts.includes('face')) {
    parts.push('face');
  }
  const whole = fit(prev, cur, ['face', 'arms', 'legs'], space).exchanged;
  if (parts.length === 0 && !whole) return [];
  const options: (readonly SwapGroup[])[] = [];
  const add = (o: readonly SwapGroup[]) => {
    if (o.length && !options.some((x) => x.length === o.length && x.every((g) => o.includes(g)))) {
      options.push(o);
    }
  };
  add(parts);
  for (const g of parts) add([g]);
  if (whole) add(['face', 'arms', 'legs']);
  return options;
}

/** Glitch fixes and uncertain frames for one coordinate space. */
function resolve(frameCount: number, times: readonly number[], space: Space) {
  const fix = new Map<number, readonly SwapGroup[]>();
  const uncertain = new Set<number>();
  const raw = (i: number) => space.points(i)!;
  const corrected = (i: number) => {
    const g = fix.get(i);
    return g ? relabel(raw(i), g) : raw(i);
  };
  /** Relabel frames `idx` with T unless that makes any of them impossible. */
  const tryFix = (idx: readonly number[], T: readonly SwapGroup[]): boolean => {
    if (idx.some((i) => !space.sound(relabel(raw(i), T)))) return false;
    for (const i of idx) fix.set(i, T);
    return true;
  };

  // Continuous stretches of detected frames.
  const chains: number[][] = [];
  for (let i = 0; i < frameCount; i++) {
    if (!space.points(i)) continue;
    const chain = chains.at(-1);
    const last = chain?.at(-1);
    if (chain && last != null && times[i]! - times[last]! <= MAX_REFERENCE_AGE_SEC + 1e-9) {
      chain.push(i);
    } else chains.push([i]);
  }

  for (const chain of chains) {
    const t = (k: number) => times[chain[k]!]!;
    let sawSwitch = false;
    let j = 1;
    while (j < chain.length) {
      const options = transitions(corrected(chain[j - 1]!), raw(chain[j]!), space);
      if (options.length === 0) {
        j++;
        continue;
      }
      // The return: the detected labels jump back, i.e. frame k as detected
      // is the same relabelling T away from frame k − 1 as detected.
      const findReturn = (T: readonly SwapGroup[]) => {
        for (let k = j + 1; k < chain.length && t(k) - t(j) <= MAX_UNCERTAIN_SEC + 1e-9; k++) {
          if (fit(raw(chain[k - 1]!), raw(chain[k]!), T, space).exchanged) return k;
        }
        return -1;
      };
      const endsSoon = t(chain.length - 1) - t(j) < MAX_GLITCH_SEC - 1e-9;

      // Try each relabelling, best fit first; the anatomy check (tryFix)
      // runs on the frames that would actually be relabelled.
      let next = -1;
      let done = false;
      for (const T of options) {
        const back = findReturn(T);
        if (
          back > 0 &&
          t(back) - t(j) <= MAX_GLITCH_SEC + 1e-9 &&
          tryFix(chain.slice(j, back), T)
        ) {
          next = back + 1; // glitch inside the stretch
          break;
        }
        if (
          !sawSwitch &&
          back < 0 &&
          t(j) - t(0) <= MAX_GLITCH_SEC + 1e-9 &&
          tryFix(chain.slice(0, j), T)
        ) {
          next = j + 1; // short run at the start that disagrees with everything after it
          break;
        }
        if (back < 0 && endsSoon && tryFix(chain.slice(j), T)) {
          done = true; // short run at the end
          break;
        }
      }
      sawSwitch = true;
      if (done) break;
      if (next > 0) {
        j = next;
        continue;
      }
      // Unresolved: leave as detected and flag it.
      const back = findReturn(options[0]!);
      if (back > 0) {
        for (let k = j - 1; k <= back; k++) uncertain.add(chain[k]!); // a longer switch that comes back
        j = back + 1;
      } else {
        uncertain.add(chain[j - 1]!); // a switch that never comes back
        uncertain.add(chain[j]!);
        j++;
      }
    }
  }
  return { fix, uncertain };
}

/**
 * Fix brief left/right label glitches and flag longer label switches, in the
 * image and 3D landmarks separately. Returns new frames (input untouched).
 * `times` is real time in seconds (one per frame); `aspect` = width / height.
 */
export function fixSideSwaps(
  frames: readonly PoseFrame[],
  times: readonly number[],
  aspect: number,
): SwapResult {
  const image = resolve(frames.length, times, {
    points: (i) => frames[i]!.landmarks,
    dist: (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y),
    sound: (p) => !imageBodyCrossed(p, aspect),
  });
  const world = resolve(frames.length, times, {
    points: (i) => frames[i]!.worldLandmarks,
    dist: (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z),
    sound: (p) => !bodyCrossed(p),
  });

  const swapped: Record<SwapGroup, number[]> = { face: [], arms: [], legs: [] };
  const uncertain = new Set([...image.uncertain, ...world.uncertain]);
  let swappedFrames = 0;
  const out = frames.map((f, i): PoseFrame => {
    const gi = image.fix.get(i);
    const gw = world.fix.get(i);
    const unsure = uncertain.has(i) ? { labelsUncertain: true } : {};
    if (!gi && !gw) return uncertain.has(i) ? { ...f, ...unsure } : f;
    swappedFrames++;
    for (const g of new Set([...(gi ?? []), ...(gw ?? [])])) swapped[g].push(i);
    return {
      ...f,
      ...unsure,
      landmarks: gi && f.landmarks ? relabel(f.landmarks, gi) : f.landmarks,
      worldLandmarks: gw && f.worldLandmarks ? relabel(f.worldLandmarks, gw) : f.worldLandmarks,
    };
  });
  return {
    frames: out,
    swapped,
    swappedFrames,
    uncertain: [...uncertain].sort((a, b) => a - b),
  };
}
