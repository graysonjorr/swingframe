import { describe, expect, it } from 'vitest';
import { trackAthlete } from './athlete';
import { assessQuality } from './quality';
import { rawFrames } from './synthetic';
import type { PersonSpec } from './synthetic';

const ASPECT = 16 / 9;

const track = (fps: number, people: PersonSpec[][]) =>
  trackAthlete(
    rawFrames(fps, people),
    { frameIndex: 0, candidateIndex: 0, source: 'auto' },
    ASPECT,
  );
const ids = (w: ReturnType<typeof assessQuality>) => w.map((x) => x.id);
const good: PersonSpec = { cx: 0.5, height: 0.8 };

describe('assessQuality', () => {
  it('reports nothing for a good slo-mo clip', () => {
    expect(assessQuality(track(240, Array(20).fill([good])), 240)).toEqual([]);
  });

  it('flags a low frame rate with the measured value', () => {
    const [w] = assessQuality(track(30, Array(20).fill([good])), 30);
    expect(w).toMatchObject({ id: 'low-fps', level: 'info', value: 30 });
    expect(w!.message).toContain('33 ms');
  });

  it('flags a small athlete', () => {
    const w = assessQuality(track(240, Array(20).fill([{ cx: 0.5, height: 0.2 }])), 240);
    expect(ids(w)).toEqual(['athlete-small']);
    expect(w[0]!.value).toBeCloseTo(0.2 * 0.8);
  });

  it('flags frames where the athlete is missing', () => {
    const people = [...Array(8).fill([good]), [], []];
    const w = assessQuality(track(240, people), 240);
    expect(ids(w)).toEqual(['pose-missing']);
    expect(w[0]!.value).toBeCloseTo(0.2);
  });

  it('flags low landmark confidence', () => {
    const w = assessQuality(track(240, Array(5).fill([{ ...good, visibility: 0.45 }])), 240);
    expect(ids(w)).toEqual(['low-confidence']);
    expect(w[0]!.value).toBeCloseTo(0.45);
  });

  it('reports only "no athlete" when nobody was found', () => {
    expect(ids(assessQuality(track(240, [[], []]), 240))).toEqual(['no-athlete']);
  });
});

describe('assessQuality with gap analysis', () => {
  const frames = track(240, Array(30).fill([good]));
  const gap = (start: number, end: number, filled: boolean, atEdge = false) => ({
    start,
    end,
    durationSec: (end - start + 1) / 240,
    atEdge,
    filled,
  });

  it('notes filled gaps with the frame count', () => {
    const w = assessQuality(frames, 240, [gap(5, 7, true), gap(12, 12, true)]);
    expect(w).toEqual([expect.objectContaining({ id: 'gaps-filled', level: 'info', value: 4 })]);
    expect(w[0]!.message).toContain('2 short gaps (4 frames)');
  });

  it('warns about the longest unfilled interior gap, with its time', () => {
    const w = assessQuality(frames, 240, [gap(3, 40, false), gap(50, 99, false)]);
    expect(w[0]).toMatchObject({ id: 'long-gap', value: 50 / 240 });
    expect(w[0]!.message).toContain('2 such gaps');
  });

  it('ignores unfilled gaps at the clip edges', () => {
    expect(assessQuality(frames, 240, [gap(0, 40, false, true)])).toEqual([]);
  });

  it('judges frame rate in real time for slowed-down slo-mo', () => {
    // 240 fps capture exported at 30 fps, sampled at 30: 240 real frames per second.
    expect(ids(assessQuality(frames, 30, [], { timeScale: 0.125 }))).not.toContain('low-fps');
    expect(ids(assessQuality(frames, 30))).toContain('low-fps');
  });

  it('notes fixed left/right glitches and warns about unsettled ones', () => {
    const w = assessQuality(frames, 240, [], { swappedFrames: 2, uncertainLabelFrames: 14 });
    expect(w).toEqual([
      expect.objectContaining({ id: 'side-swaps', level: 'info', value: 2 }),
      expect.objectContaining({ id: 'side-uncertain', level: 'warn', value: 14 }),
    ]);
    expect(w[1]!.message).toContain('14 frames');
  });
});

describe('assessQuality: video file checks', () => {
  const frames = track(240, Array(20).fill([good]));
  const idsWith = (opts: Parameters<typeof assessQuality>[3]) =>
    ids(assessQuality(frames, 240, [], opts));

  it('warns when frames repeat during the swing', () => {
    const w = assessQuality(frames, 240, [], { repeats: { swing: 0.6, clip: 0.6 } });
    expect(w.find((x) => x.id === 'repeated-frames')).toMatchObject({ level: 'warn', value: 0.6 });
    expect(w.map((x) => x.id)).not.toContain('repeated-frames-elsewhere');
  });

  it('only notes repeats outside the swing (e.g. a replay)', () => {
    expect(idsWith({ repeats: { swing: 0, clip: 0.38 } })).toEqual(['repeated-frames-elsewhere']);
    expect(idsWith({ repeats: { swing: null, clip: 0.1 } })).toEqual([]);
  });

  it('warns about a variable frame rate', () => {
    const w = assessQuality(frames, 240, [], { variableFps: { min: 20, max: 60 } });
    expect(w.find((x) => x.id === 'variable-fps')!.message).toMatch(/20–60 fps/);
  });
});
