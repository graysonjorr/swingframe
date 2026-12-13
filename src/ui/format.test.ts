import { describe, expect, it } from 'vitest';
import { emptyMechanics } from '../model/defaults';
import {
  ALL_METRICS,
  HEADLINE,
  formatNumber,
  formatRelativeToContact,
  showMetric,
  showSequence,
} from './format';

describe('formatNumber', () => {
  it('rounds, uses a real minus sign and adds the unit', () => {
    expect(formatNumber(41.6, 'deg')).toBe('42°');
    expect(formatNumber(-12.04, 'deg', 1)).toBe('−12.0°');
    expect(formatNumber(-0.2, 'deg')).toBe('0°');
    expect(formatNumber(1311.8, 'degps')).toBe('1312°/s');
    expect(formatNumber(0.034, 'pct', 1)).toBe('3.4%');
    expect(formatNumber(0.436, 'leg', 2)).toBe('0.44× leg');
    expect(formatNumber(null, 'mph')).toBe('–');
  });

  it('shows times relative to contact', () => {
    expect(formatRelativeToContact(700, 780)).toBe('80 ms before contact');
    expect(formatRelativeToContact(800, 780)).toBe('20 ms after contact');
    expect(formatRelativeToContact(780.2, 780)).toBe('at contact');
    expect(formatRelativeToContact(780 - 2009, 780)).toBe('2.01 s before contact');
    expect(formatRelativeToContact(700, null)).toBe('0.700 s');
  });
});

describe('showMetric', () => {
  it('passes on confidence and note; missing values are unavailable', () => {
    const m = emptyMechanics();
    m.separation.peakDeg = { value: 38.2, confidence: 'low', note: 'Peak is at the edge.' };
    expect(showMetric(HEADLINE[0]!, m, 780)).toEqual({
      text: '38°',
      confidence: 'low',
      note: 'Peak is at the edge.',
    });
    expect(showMetric(HEADLINE[1]!, m, 780).text).toBe('–');
    expect(showMetric(HEADLINE[1]!, m, 780).confidence).toBe('unavailable');
  });

  it('rates the sequence by its timing gaps', () => {
    const m = emptyMechanics();
    m.sequence.order = 'in_sequence';
    m.sequence.gapPelvisTorsoMs = { value: 25, confidence: 'ok' };
    m.sequence.gapTorsoArmMs = { value: 20, confidence: 'low', note: 'Peaks too close.' };
    expect(showSequence(m)).toEqual({
      text: 'In sequence',
      confidence: 'low',
      note: 'Peaks too close.',
    });
    expect(showSequence(emptyMechanics()).confidence).toBe('unavailable');
  });

  it('covers every metric of MechanicsResult', () => {
    const m = emptyMechanics();
    const shown = new Set(ALL_METRICS.flatMap((g) => g.items.map((i) => i.get(m))));
    const all = Object.values(m).flatMap((g) =>
      Object.values(g as Record<string, unknown>).filter(
        (x) => typeof x === 'object' && x !== null,
      ),
    );
    for (const x of all) expect(shown.has(x as never), JSON.stringify(x)).toBe(true);
  });
});
