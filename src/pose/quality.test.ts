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
