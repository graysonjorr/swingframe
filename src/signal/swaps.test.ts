import { describe, expect, it } from 'vitest';
import { LM } from '../pose/skeleton';
import { person } from '../pose/synthetic';
import type { NormalizedPoint, PoseFrame } from '../pose/types';
import { SWAP_GROUPS, bodyCrossed, fixSideSwaps, imageBodyCrossed } from './swaps';
import type { SwapGroup } from './swaps';

const ASPECT = 16 / 9;
const FPS = 240;

function exchange(lm: NormalizedPoint[], group: SwapGroup): NormalizedPoint[] {
  const out = [...lm];
  for (const [l, r] of SWAP_GROUPS[group]) [out[l], out[r]] = [out[r]!, out[l]!];
  return out;
}

/** A person drifting right; `mislabel(i)` lists groups whose labels the "model" swapped. */
function clip(
  n: number,
  mislabel: (i: number) => SwapGroup[] = () => [],
  present: (i: number) => boolean = () => true,
  pose: (i: number) => NormalizedPoint[] = (i) => person({ cx: 0.3 + 0.001 * i }),
): { frames: PoseFrame[]; times: number[] } {
  const times = Array.from({ length: n }, (_, i) => (i + 0.5) / FPS);
  const frames = times.map((timeSec, i) => {
    let lm = pose(i).map((p, k) => ({ ...p, z: k / 100 })); // z marks the true label
    for (const g of mislabel(i)) lm = exchange(lm, g);
    const ok = present(i);
    return {
      index: i,
      timeSec,
      landmarks: ok ? lm : null,
      worldLandmarks: ok ? lm.map((p) => ({ ...p })) : null,
      candidateIndex: ok ? 0 : -1,
    };
  });
  return { frames, times };
}

/** True when every landmark of every present frame carries its own label again. */
const allCorrect = (frames: PoseFrame[]) =>
  frames.every(
    (f) =>
      !f.landmarks ||
      (f.landmarks.every((p, k) => p.z === k / 100) &&
        f.worldLandmarks!.every((p, k) => p.z === k / 100)),
  );

describe('fixSideSwaps', () => {
  it('leaves a correctly labelled clip alone', () => {
    const { frames, times } = clip(30);
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swappedFrames).toBe(0);
    expect(r.frames).toEqual(frames);
  });

  it('fixes legs mislabelled for a few frames, image and world together', () => {
    const { frames, times } = clip(30, (i) => (i >= 10 && i < 14 ? ['legs'] : []));
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swapped.legs).toEqual([10, 11, 12, 13]);
    expect(r.swapped.arms).toEqual([]);
    expect(r.swappedFrames).toBe(4);
    expect(allCorrect(r.frames)).toBe(true);
  });

  it('fixes body parts independently', () => {
    const { frames, times } = clip(30, (i) =>
      i === 5 ? ['arms'] : i >= 20 && i < 22 ? ['face', 'arms', 'legs'] : [],
    );
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swapped.arms).toEqual([5, 20, 21]);
    expect(r.swapped.legs).toEqual([20, 21]);
    expect(allCorrect(r.frames)).toBe(true);
  });

  it('fixes a mislabelled first frame instead of flipping the rest of the clip', () => {
    const { frames, times } = clip(30, (i) => (i === 0 ? ['legs'] : []));
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swapped.legs).toEqual([0]);
    expect(allCorrect(r.frames)).toBe(true);
  });

  it('carries a correction across a short gap', () => {
    const { frames, times } = clip(
      30,
      (i) => (i >= 10 && i < 16 ? ['legs'] : []),
      (i) => i !== 12,
    );
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swapped.legs).toEqual([10, 11, 13, 14, 15]);
    expect(allCorrect(r.frames)).toBe(true);
  });

  it('does not "fix" legs genuinely crossing over', () => {
    // Left and right ankles/knees/feet slide past each other over 40 frames.
    const pose = (i: number) => {
      const lm = person({ cx: 0.4 });
      const s = 1 - (2 * i) / 39; // +1 → −1
      for (const [l, r] of SWAP_GROUPS.legs.slice(1)) {
        const c = (lm[l]!.x + lm[r]!.x) / 2;
        const h = (lm[l]!.x - lm[r]!.x) / 2;
        lm[l] = { ...lm[l]!, x: c + s * h };
        lm[r] = { ...lm[r]!, x: c - s * h };
      }
      return lm;
    };
    const { frames, times } = clip(
      40,
      () => [],
      () => true,
      pose,
    );
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swappedFrames).toBe(0);
    expect(r.frames[39]!.landmarks![LM.left_ankle]!.x).toBeLessThan(
      r.frames[39]!.landmarks![LM.right_ankle]!.x,
    );
  });

  it('does not compare across a long gap', () => {
    // Labels change across a 0.2 s gap: no reference, so nothing is changed.
    const { frames, times } = clip(
      120,
      (i) => (i >= 60 ? ['legs'] : []),
      (i) => i < 10 || i >= 60, // frames 10–59 missing: 0.21 s at 240 fps
    );
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swappedFrames).toBe(0);
  });

  it('never relabels 3D points into a crossed body', () => {
    // From frame 40 each arm appears where the other one was, while the 3D
    // labels stay anatomically sound. In 3D, exchanging the arm labels would
    // cross shoulders and hips, so 3D is left alone. In the image the switch
    // never comes back, so it is flagged, not changed.
    const pose = (i: number) => {
      const lm = person({ cx: 0.3 + 0.001 * i });
      if (i >= 40) for (const [l, r] of SWAP_GROUPS.arms) [lm[l], lm[r]] = [lm[r]!, lm[l]!];
      return lm;
    };
    const { frames, times } = clip(
      100,
      () => [],
      () => true,
      pose,
    );
    for (const f of frames.slice(40)) {
      const w = f.worldLandmarks!;
      [w[LM.left_shoulder], w[LM.right_shoulder]] = [w[LM.right_shoulder]!, w[LM.left_shoulder]!];
    }
    expect(frames.every((f) => !bodyCrossed(f.worldLandmarks))).toBe(true);
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.frames.every((f) => !bodyCrossed(f.worldLandmarks))).toBe(true);
    expect(r.frames.map((f) => f.landmarks)).toEqual(frames.map((f) => f.landmarks));
    expect(r.uncertain).toEqual([39, 40]);
  });

  it('fixes a whole-body flip that only looks like a leg swap in 2D', () => {
    // Side-on, the two shoulders and arms overlap in the image, so a whole-
    // body label flip shows up only in the legs. Fixing the legs alone would
    // cross the body in 3D; the whole body is relabelled instead.
    const { frames, times } = clip(20, (i) => (i === 5 ? ['face', 'arms', 'legs'] : []));
    for (const f of frames) {
      const lm = f.landmarks!;
      for (const [l, r] of SWAP_GROUPS.arms) {
        const mid = { ...lm[l]!, x: (lm[l]!.x + lm[r]!.x) / 2, y: (lm[l]!.y + lm[r]!.y) / 2 };
        lm[l] = { ...mid, z: lm[l]!.z };
        lm[r] = { ...mid, z: lm[r]!.z };
      }
    }
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swapped.legs).toEqual([5]);
    expect(r.swapped.arms).toEqual([5]);
    expect(r.frames[5]!.worldLandmarks!.every((p, k) => p.z === k / 100)).toBe(true);
  });

  it('leaves a longer switch as detected and flags it', () => {
    // Legs mislabelled for 40 frames (167 ms at 240 fps): too long to call a
    // glitch, so it's not changed, only flagged from the switch to the return.
    const { frames, times } = clip(100, (i) => (i >= 10 && i < 50 ? ['legs'] : []));
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swappedFrames).toBe(0);
    expect(r.uncertain).toEqual(Array.from({ length: 42 }, (_, k) => 9 + k));
    expect(r.frames[20]!.labelsUncertain).toBe(true);
    expect(r.frames[20]!.landmarks).toEqual(frames[20]!.landmarks);
    expect(r.frames[60]!.labelsUncertain).toBeUndefined();
  });

  it('flags a switch that never comes back', () => {
    const { frames, times } = clip(100, (i) => (i >= 30 ? ['legs'] : []));
    const r = fixSideSwaps(frames, times, ASPECT);
    expect(r.swappedFrames).toBe(0);
    expect(r.uncertain).toEqual([29, 30]);
  });

  it('detects crossed labelling in 3D', () => {
    const w = person({ cx: 0.5 }).map((p) => ({ ...p }));
    expect(bodyCrossed(w)).toBe(false);
    [w[LM.left_hip], w[LM.right_hip]] = [w[LM.right_hip]!, w[LM.left_hip]!];
    expect(bodyCrossed(w)).toBe(true);
    expect(bodyCrossed(null)).toBe(false);
  });

  it('detects a crossed torso in the image only when both lines are wide', () => {
    const lm = person({ cx: 0.5 });
    expect(imageBodyCrossed(lm, ASPECT)).toBe(false);
    const crossed = [...lm];
    [crossed[LM.left_hip], crossed[LM.right_hip]] = [lm[LM.right_hip]!, lm[LM.left_hip]!];
    expect(imageBodyCrossed(crossed, ASPECT)).toBe(true);
    // Side-on: shoulders almost on top of each other — undecidable, not crossed.
    const sideOn = [...crossed];
    sideOn[LM.left_shoulder] = { ...lm[LM.left_shoulder]!, x: 0.5 + 0.001 };
    sideOn[LM.right_shoulder] = { ...lm[LM.right_shoulder]!, x: 0.5 - 0.001 };
    expect(imageBodyCrossed(sideOn, ASPECT)).toBe(false);
  });

  it('does not modify its input', () => {
    const { frames, times } = clip(20, (i) => (i === 8 ? ['legs'] : []));
    const before = JSON.stringify(frames);
    fixSideSwaps(frames, times, ASPECT);
    expect(JSON.stringify(frames)).toBe(before);
  });
});
