import { describe, expect, it } from 'vitest';
import {
  TRACK_MAX_JUMP_TORSOS,
  autoSeed,
  bodyBox,
  candidateAtPoint,
  candidateScore,
  maxJumpTorsos,
  torsoCenter,
  torsoLength,
  trackAthlete,
} from './athlete';
import { person, rawFrames } from './synthetic';
import type { PersonSpec } from './synthetic';

const ASPECT = 16 / 9;
const FPS = 30;

/** Horizontal centre of the tracked athlete per frame (null when missing). */
const trackedCx = (frames: ReturnType<typeof trackAthlete>) =>
  frames.map((f) =>
    f.landmarks ? Number((torsoCenter(f.landmarks, ASPECT).x / ASPECT).toFixed(3)) : null,
  );

describe('body geometry', () => {
  it('measures the box from shoulders to feet', () => {
    const box = bodyBox(person({ cx: 0.5, top: 0.1, height: 0.8 }))!;
    expect(box.minY).toBeCloseTo(0.1 + 0.18 * 0.8);
    expect(box.maxY).toBeCloseTo(0.1 + 0.98 * 0.8);
  });

  it('returns null when too few landmarks are visible', () => {
    expect(bodyBox(person({ cx: 0.5, visibility: 0.1 }))).toBeNull();
  });

  it('computes torso centre and length in isotropic units', () => {
    const lm = person({ cx: 0.5, top: 0, height: 1 });
    expect(torsoCenter(lm, ASPECT).x).toBeCloseTo(0.5 * ASPECT);
    expect(torsoCenter(lm, ASPECT).y).toBeCloseTo((0.18 + 0.5) / 2);
    expect(torsoLength(lm, ASPECT)).toBeCloseTo(0.5 - 0.18);
  });
});

describe('candidateScore', () => {
  it('prefers bigger people', () => {
    expect(candidateScore(person({ cx: 0.5, height: 0.8 }), ASPECT)).toBeGreaterThan(
      candidateScore(person({ cx: 0.5, height: 0.3 }), ASPECT),
    );
  });

  it('prefers central people of the same size', () => {
    expect(candidateScore(person({ cx: 0.5, height: 0.5 }), ASPECT)).toBeGreaterThan(
      candidateScore(person({ cx: 0.1, height: 0.5 }), ASPECT),
    );
  });

  it('prefers confidently tracked people', () => {
    expect(candidateScore(person({ cx: 0.5, visibility: 0.95 }), ASPECT)).toBeGreaterThan(
      candidateScore(person({ cx: 0.5, visibility: 0.5 }), ASPECT),
    );
  });

  it('scores an unseen body as zero', () => {
    expect(candidateScore(person({ cx: 0.5, visibility: 0 }), ASPECT)).toBe(0);
  });
});

describe('autoSeed', () => {
  const hitter: PersonSpec = { cx: 0.5, height: 0.7 };
  const coach: PersonSpec = { cx: 0.15, top: 0.4, height: 0.25 };

  it('picks the large central hitter over a small bystander, whatever the order', () => {
    const frames = rawFrames(FPS, [
      [coach, hitter],
      [coach, hitter],
    ]);
    expect(autoSeed(frames, ASPECT)).toEqual({ frameIndex: 0, candidateIndex: 1, source: 'auto' });
  });

  it('picks the hitter even when only bystanders are detected at the start', () => {
    // Real case (Pedroia clip): hitter undetected for the first second.
    const early = Array.from({ length: FPS }, () => [coach]);
    const later = Array.from({ length: FPS * 2 }, () => [coach, hitter]);
    const seed = autoSeed(rawFrames(FPS, [...early, ...later]), ASPECT)!;
    expect(seed.frameIndex).toBeGreaterThanOrEqual(FPS);
    expect(seed.candidateIndex).toBe(1);
  });

  it('prefers someone present all clip over a bigger person seen briefly', () => {
    const passerBy: PersonSpec = { cx: 0.2, top: 0.02, height: 0.95 };
    const people = Array.from({ length: 30 }, (_, i) => (i < 2 ? [passerBy, hitter] : [hitter]));
    const frames = rawFrames(FPS, people);
    const seed = autoSeed(frames, ASPECT)!;
    const chosen = frames[seed.frameIndex]!.candidates[seed.candidateIndex]!.landmarks;
    expect(torsoCenter(chosen, ASPECT).x / ASPECT).toBeCloseTo(0.5);
  });

  it('finds the hitter when they appear only later in the clip', () => {
    const empty = Array.from({ length: FPS * 2 }, () => [] as PersonSpec[]);
    const frames = rawFrames(FPS, [...empty, [hitter]]);
    expect(autoSeed(frames, ASPECT)?.frameIndex).toBe(FPS * 2);
  });

  it('returns null when nobody is detected', () => {
    expect(autoSeed(rawFrames(FPS, [[], []]), ASPECT)).toBeNull();
  });
});

describe('maxJumpTorsos', () => {
  it('grows with time since the last match and is capped', () => {
    expect(maxJumpTorsos(0)).toBeCloseTo(0.5);
    expect(maxJumpTorsos(1 / 30)).toBeGreaterThan(maxJumpTorsos(0));
    expect(maxJumpTorsos(10)).toBe(TRACK_MAX_JUMP_TORSOS);
  });
});

describe('trackAthlete', () => {
  const seed = (frameIndex: number, candidateIndex: number) =>
    ({ frameIndex, candidateIndex, source: 'user' }) as const;

  it('keeps following the same person when MediaPipe reorders detections', () => {
    const a: PersonSpec = { cx: 0.5, height: 0.7 };
    const b: PersonSpec = { cx: 0.8, height: 0.6 };
    const frames = rawFrames(FPS, [
      [a, b],
      [b, a],
      [a, b],
      [b, a],
    ]);
    const track = trackAthlete(frames, seed(0, 0), ASPECT);
    expect(track.map((f) => f.candidateIndex)).toEqual([0, 1, 0, 1]);
    expect(trackedCx(track)).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it('follows the athlete through a crossing with another person', () => {
    // Athlete walks right, other person walks left; they pass at frame 5.
    const people = Array.from({ length: 11 }, (_, i) => {
      const athlete = { cx: 0.4 + 0.02 * i, height: 0.6 };
      const other = { cx: 0.6 - 0.02 * i, height: 0.6, top: 0.15 };
      return i % 2 ? [other, athlete] : [athlete, other];
    });
    const track = trackAthlete(rawFrames(FPS, people), seed(0, 0), ASPECT);
    trackedCx(track).forEach((cx, i) => expect(cx).toBeCloseTo(0.4 + 0.02 * i, 3));
  });

  it('marks the athlete missing instead of jumping to a distant bystander', () => {
    const athlete: PersonSpec = { cx: 0.5, height: 0.7 };
    const bystander: PersonSpec = { cx: 0.95, height: 0.6 };
    const frames = rawFrames(FPS, [[athlete], [bystander], [bystander], [athlete, bystander]]);
    const track = trackAthlete(frames, seed(0, 0), ASPECT);
    expect(trackedCx(track)).toEqual([0.5, null, null, 0.5]);
  });

  it('rejects a nearby person of very different size', () => {
    const athlete: PersonSpec = { cx: 0.5, height: 0.7 };
    const kidBehind: PersonSpec = { cx: 0.52, top: 0.35, height: 0.25 };
    const frames = rawFrames(FPS, [[athlete], [kidBehind]]);
    expect(trackAthlete(frames, seed(0, 0), ASPECT)[1]!.landmarks).toBeNull();
  });

  it('tracks backwards from a seed in the middle of the clip', () => {
    const people = Array.from({ length: 5 }, (_, i) => [{ cx: 0.3 + 0.03 * i, height: 0.6 }]);
    const track = trackAthlete(rawFrames(FPS, people), seed(4, 0), ASPECT);
    expect(track.every((f) => f.landmarks)).toBe(true);
  });

  it('returns an empty track without a seed', () => {
    const track = trackAthlete(rawFrames(FPS, [[{ cx: 0.5 }]]), null, ASPECT);
    expect(track[0]).toMatchObject({ landmarks: null, candidateIndex: -1 });
  });
});

describe('candidateAtPoint', () => {
  const [frame] = rawFrames(FPS, [
    [
      { cx: 0.3, height: 0.7 },
      { cx: 0.75, top: 0.3, height: 0.4 },
    ],
  ]);

  it('selects the person whose body contains the tap', () => {
    expect(candidateAtPoint(frame!, 0.3, 0.6, ASPECT)).toBe(0);
    expect(candidateAtPoint(frame!, 0.75, 0.55, ASPECT)).toBe(1);
  });

  it('prefers the smaller box when boxes overlap', () => {
    const [overlap] = rawFrames(FPS, [
      [
        { cx: 0.5, height: 0.8 },
        { cx: 0.52, top: 0.4, height: 0.3 },
      ],
    ]);
    expect(candidateAtPoint(overlap!, 0.52, 0.55, ASPECT)).toBe(1);
  });

  it('returns -1 for a tap on empty space', () => {
    expect(candidateAtPoint(frame!, 0.52, 0.05, ASPECT)).toBe(-1);
  });
});
