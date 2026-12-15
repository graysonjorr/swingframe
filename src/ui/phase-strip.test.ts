import { describe, expect, it } from 'vitest';
import type { PhaseEvents, PhaseName } from '../model/types';
import { PHASE_ORDER } from '../model/types';
import { stripItems } from './phase-strip';

const phases = (
  times: Partial<Record<PhaseName, number>>,
  user: PhaseName[] = [],
): PhaseEvents => ({
  events: Object.fromEntries(
    PHASE_ORDER.map((n) => [
      n,
      times[n] == null ? null : { timeMs: times[n]!, source: user.includes(n) ? 'user' : 'auto' },
    ]),
  ) as PhaseEvents['events'],
  needsReview: false,
});

// 10 frames, 100 ms apart.
const realTimes = Array.from({ length: 10 }, (_, i) => i * 0.1);

describe('stripItems', () => {
  it('lists every phase in order, with frames and times relative to contact', () => {
    const items = stripItems(
      phases({ stance: 0, launch: 610, contact: 800 }, ['launch']),
      realTimes,
    );
    expect(items.map((i) => i.phase)).toEqual(PHASE_ORDER);
    expect(items[0]).toMatchObject({
      frame: 0,
      when: 'Frame 1 · 800 ms before contact',
      byUser: false,
    });
    const launch = items.find((i) => i.phase === 'launch')!;
    expect(launch).toMatchObject({ frame: 6, byUser: true });
    expect(items.find((i) => i.phase === 'contact')!.when).toBe('Frame 9');
  });

  it('marks missing phases as not found', () => {
    const items = stripItems(phases({ contact: 800 }), realTimes);
    const plant = items.find((i) => i.phase === 'footPlant')!;
    expect(plant).toMatchObject({ frame: null, when: 'Not found', byUser: false });
  });

  it('has no frames when there are no times', () => {
    expect(stripItems(phases({ contact: 800 }), []).every((i) => i.frame == null)).toBe(true);
  });
});
