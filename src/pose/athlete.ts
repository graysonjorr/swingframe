/**
 * Athlete selection and tracking.
 *
 * MediaPipe returns up to MAX_POSES people per frame with no identity across
 * frames, so we:
 *   1. pick a seed — the athlete in one frame — automatically (autoSeed:
 *      the person large, central and present for most of the clip) or from a
 *      user tap (candidateAtPoint);
 *   2. grow a track forwards and backwards from the seed, each frame taking
 *      the person nearest to where the athlete last was (trackAthlete).
 *
 * All distances are in "isotropic" units: normalized image coordinates with x
 * multiplied by the aspect ratio (width / height), so one unit is the frame
 * height in both directions. Movement limits are expressed in torso lengths,
 * which makes them independent of how large the athlete appears.
 */
import { LM } from './skeleton';
import type { AthleteSeed, NormalizedPoint, PoseFrame, RawPoseFrame } from './types';

/** Landmarks below this visibility are ignored when measuring a body's extent. */
const MIN_VISIBILITY = 0.3;
/** Minimum visible body landmarks for a candidate to count as a person. */
const MIN_VISIBLE_POINTS = 4;

/** Allowed torso-centre movement between frames, in torso lengths: jitter + speed × Δt. */
export const TRACK_JITTER_TORSOS = 0.5;
/** ~20 torso lengths/s ≈ 10 m/s, faster than a hitter's body (or a runner) moves. */
export const TRACK_SPEED_TORSOS_PER_SEC = 20;
/** Never accept a jump larger than this, however long the athlete was missing. */
export const TRACK_MAX_JUMP_TORSOS = 3;
/** Reject a match whose apparent body height differs from the last by more than this factor. */
export const TRACK_MAX_SIZE_RATIO = 2;

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Point {
  x: number;
  y: number;
}

/** Bounding box (normalized coords) of visible body landmarks (shoulders down); null if too few. */
export function bodyBox(lm: readonly NormalizedPoint[]): Box | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let count = 0;
  for (let i = LM.left_shoulder; i < lm.length; i++) {
    const p = lm[i]!;
    if (p.visibility < MIN_VISIBILITY) continue;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
    count++;
  }
  return count >= MIN_VISIBLE_POINTS ? { minX, minY, maxX, maxY } : null;
}

const mid = (a: NormalizedPoint, b: NormalizedPoint): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

function torso(lm: readonly NormalizedPoint[], aspect: number) {
  const shoulders = mid(lm[LM.left_shoulder]!, lm[LM.right_shoulder]!);
  const hips = mid(lm[LM.left_hip]!, lm[LM.right_hip]!);
  const center = { x: ((shoulders.x + hips.x) / 2) * aspect, y: (shoulders.y + hips.y) / 2 };
  const length = Math.hypot((shoulders.x - hips.x) * aspect, shoulders.y - hips.y);
  return { center, length };
}

/** Torso centre (mean of shoulder and hip midpoints), isotropic units. */
export const torsoCenter = (lm: readonly NormalizedPoint[], aspect: number): Point =>
  torso(lm, aspect).center;

/** Shoulder-midpoint to hip-midpoint distance, isotropic units. */
export const torsoLength = (lm: readonly NormalizedPoint[], aspect: number): number =>
  torso(lm, aspect).length;

/**
 * How likely a detected person is to be the athlete being filmed:
 *   height in frame × (0.5 + 0.5 × centrality) × mean body-landmark visibility.
 * Bigger, more central, more confidently tracked people score higher. Range 0–1.
 */
export function candidateScore(lm: readonly NormalizedPoint[], aspect: number): number {
  const box = bodyBox(lm);
  if (!box) return 0;
  const height = Math.min(box.maxY - box.minY, 1);

  const c = torsoCenter(lm, aspect);
  const offset = Math.hypot(c.x - 0.5 * aspect, c.y - 0.5);
  const maxOffset = Math.hypot(0.5 * aspect, 0.5);
  const centrality = 1 - Math.min(offset / maxOffset, 1);

  let visSum = 0;
  for (let i = LM.left_shoulder; i < lm.length; i++) visSum += lm[i]!.visibility;
  const meanVis = visSum / (lm.length - LM.left_shoulder);

  return height * (0.5 + 0.5 * centrality) * meanVis;
}

/**
 * Pick the athlete automatically: the person who is large, central and
 * visible for most of the clip.
 *
 * Every distinct person is tracked through the whole clip (trackAthlete from
 * each detection not already on an earlier track), and each track is scored
 * as the sum of candidateScore over its frames. A big, central person seen in
 * nearly every frame beats both a bystander seen throughout and someone seen
 * only briefly. Returns null if nobody is detected at all.
 */
export function autoSeed(frames: readonly RawPoseFrame[], aspect: number): AthleteSeed | null {
  const scores = frames.map((f) => f.candidates.map((c) => candidateScore(c.landmarks, aspect)));
  const covered = frames.map((f) => f.candidates.map(() => false));

  let best: AthleteSeed | null = null;
  let bestTotal = 0;
  frames.forEach((f, fi) => {
    f.candidates.forEach((_, ci) => {
      if (covered[fi]![ci] || scores[fi]![ci]! <= 0) return;
      const seed: AthleteSeed = { frameIndex: fi, candidateIndex: ci, source: 'auto' };
      let total = 0;
      for (const pf of trackAthlete(frames, seed, aspect)) {
        if (pf.candidateIndex < 0) continue;
        covered[pf.index]![pf.candidateIndex] = true;
        total += scores[pf.index]![pf.candidateIndex]!;
      }
      if (total > bestTotal) {
        bestTotal = total;
        best = seed;
      }
    });
  });
  return best;
}

/** Largest allowed torso-centre jump (in torso lengths) after `dtSec` without a match. */
export const maxJumpTorsos = (dtSec: number): number =>
  Math.min(TRACK_JITTER_TORSOS + TRACK_SPEED_TORSOS_PER_SEC * dtSec, TRACK_MAX_JUMP_TORSOS);

/**
 * Follow the seeded athlete through the clip. In each frame the athlete is the
 * candidate whose torso centre is nearest the athlete's last known position,
 * provided it is within maxJumpTorsos and of similar apparent size; otherwise
 * the athlete is marked missing in that frame (rather than jumping to someone
 * else).
 */
export function trackAthlete(
  frames: readonly RawPoseFrame[],
  seed: AthleteSeed | null,
  aspect: number,
): PoseFrame[] {
  const out: PoseFrame[] = frames.map((f) => ({
    index: f.index,
    timeSec: f.timeSec,
    landmarks: null,
    worldLandmarks: null,
    candidateIndex: -1,
  }));
  const seedCandidate = seed ? frames[seed.frameIndex]?.candidates[seed.candidateIndex] : undefined;
  if (!seed || !seedCandidate) return out;

  const assign = (fi: number, ci: number) => {
    const c = frames[fi]!.candidates[ci]!;
    out[fi] = {
      ...out[fi]!,
      landmarks: c.landmarks,
      worldLandmarks: c.worldLandmarks,
      candidateIndex: ci,
    };
  };
  assign(seed.frameIndex, seed.candidateIndex);

  const walk = (dir: 1 | -1) => {
    let ref = seedCandidate.landmarks;
    let refTime = frames[seed.frameIndex]!.timeSec;
    for (let fi = seed.frameIndex + dir; fi >= 0 && fi < frames.length; fi += dir) {
      const f = frames[fi]!;
      const refTorso = torso(ref, aspect);
      const refBox = bodyBox(ref);
      const limit = maxJumpTorsos(Math.abs(f.timeSec - refTime));

      let best = -1;
      let bestDist = Infinity;
      f.candidates.forEach((c, ci) => {
        const t = torso(c.landmarks, aspect);
        const dist =
          Math.hypot(t.center.x - refTorso.center.x, t.center.y - refTorso.center.y) /
          Math.max(refTorso.length, 1e-6);
        if (dist > limit || dist >= bestDist) return;
        const box = bodyBox(c.landmarks);
        if (refBox && box) {
          const ratio = (box.maxY - box.minY) / Math.max(refBox.maxY - refBox.minY, 1e-6);
          if (ratio > TRACK_MAX_SIZE_RATIO || ratio < 1 / TRACK_MAX_SIZE_RATIO) return;
        }
        best = ci;
        bestDist = dist;
      });

      if (best >= 0) {
        assign(fi, best);
        ref = f.candidates[best]!.landmarks;
        refTime = f.timeSec;
      }
    }
  };
  walk(1);
  walk(-1);
  return out;
}

/** Padding around a body box when hit-testing a tap, as a fraction of frame height. */
const TAP_PADDING = 0.05;

/**
 * Which candidate the user tapped at normalized point (x, y), or -1.
 * A tap inside (padded) body boxes picks the smallest containing box — the
 * person in front, usually. Otherwise the nearest torso centre within 0.15
 * frame heights.
 */
export function candidateAtPoint(
  frame: RawPoseFrame,
  x: number,
  y: number,
  aspect: number,
): number {
  let best = -1;
  let bestArea = Infinity;
  frame.candidates.forEach((c, ci) => {
    const b = bodyBox(c.landmarks);
    if (!b) return;
    const padX = TAP_PADDING / aspect;
    if (
      x < b.minX - padX ||
      x > b.maxX + padX ||
      y < b.minY - TAP_PADDING ||
      y > b.maxY + TAP_PADDING
    )
      return;
    const area = (b.maxX - b.minX) * (b.maxY - b.minY);
    if (area < bestArea) {
      best = ci;
      bestArea = area;
    }
  });
  if (best >= 0) return best;

  let bestDist = 0.15;
  frame.candidates.forEach((c, ci) => {
    const t = torsoCenter(c.landmarks, aspect);
    const d = Math.hypot(t.x - x * aspect, t.y - y);
    if (d < bestDist) {
      best = ci;
      bestDist = d;
    }
  });
  return best;
}
