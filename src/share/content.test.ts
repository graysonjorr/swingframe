import { describe, expect, it } from 'vitest';
import { emptyPhases } from '../model/defaults';
import { testPlayer, testSwing } from '../model/fixtures';
import type { PhaseEvents, PhaseName } from '../model/types';
import {
  cardContent,
  cardName,
  defaultFrames,
  frameCaption,
  phaseAtFrame,
  pictureName,
  slug,
  wrapText,
} from './content';

/** 100 frames, 10 ms apart. */
const times = Array.from({ length: 100 }, (_, i) => i / 100);
const phases = (events: Partial<Record<PhaseName, number>>): PhaseEvents => {
  const p = emptyPhases();
  for (const [k, ms] of Object.entries(events)) {
    p.events[k as PhaseName] = { timeMs: ms, source: 'auto' };
  }
  return p;
};
const ph = phases({ footPlant: 300, launch: 400, contact: 600 });

describe('frames and captions', () => {
  it('names a frame by its phase, else by time from contact', () => {
    expect(phaseAtFrame(60, ph, times)).toBe('contact');
    expect(phaseAtFrame(61, ph, times)).toBeNull();
    expect(frameCaption(60, ph, times)).toBe('Contact');
    expect(frameCaption(55, ph, times)).toBe('Frame 56 · 50 ms before contact');
    expect(frameCaption(5, emptyPhases(), times)).toBe('Frame 6 · 0.050 s');
  });

  it('sends the drawn frames, else foot plant and contact', () => {
    expect(defaultFrames([12, 40], ph, times)).toEqual([12, 40]);
    expect(defaultFrames([], ph, times)).toEqual([30, 60]);
    expect(defaultFrames([], phases({ contact: 600 }), times)).toEqual([60]);
    expect(defaultFrames([], emptyPhases(), times)).toEqual([]);
  });
});

describe('summary card', () => {
  it('lists the headline metrics with the sequence, the note and the caveats', () => {
    const r = testSwing(testPlayer().id);
    r.pitch = { drillType: 'bp' };
    r.contact = { result: 'solid', source: 'coach_tag' };
    r.notes = '  Stay closed.  ';
    r.mechanics.separation.peakDeg = { value: 31.6, confidence: 'low', note: 'x' };
    const c = cardContent(r, 'Ana');
    expect(c.name).toBe('Ana');
    expect(c.subtitle).toMatch(/2026 · Bats right · BP · Solid$/);
    expect(c.metrics.map((m) => m.label)).toEqual([
      'Hip–shoulder separation',
      'Pelvis speed',
      'Torso speed',
      'Kinematic sequence',
      'Stride',
      'Hand speed',
    ]);
    expect(c.metrics[0]).toEqual({ label: 'Hip–shoulder separation', value: '32°', low: true });
    expect(c.metrics[1]!.value).toBe('–');
    expect(c.note).toBe('Stay closed.');
    expect(c.quality).toBe('Poor data · 240 frames per second');
    expect(c.disclaimer).toMatch(/one camera/);
  });

  it('has no note section when there is no note', () => {
    expect(cardContent(testSwing('p'), 'Bo').note).toBeNull();
  });
});

describe('wrapText', () => {
  const measure = (s: string) => s.length; // 1 unit per character
  it('wraps on words and keeps paragraphs', () => {
    expect(wrapText('one two three four', 9, measure)).toEqual(['one two', 'three', 'four']);
    expect(wrapText('a\nb c', 9, measure)).toEqual(['a', 'b c']);
    expect(wrapText('incomprehensibilities x', 5, measure)).toEqual(['incomprehensibilities', 'x']);
    expect(wrapText('end\n\n', 9, measure)).toEqual(['end']);
  });
});

describe('file names', () => {
  it('are safe and readable', () => {
    expect(slug('Ana María O’Neil')).toBe('ana-maria-o-neil');
    expect(slug('!!!')).toBe('player');
    const d = new Date('2026-12-13T12:00:00Z');
    expect(pictureName('Ana', d, 2, 'Frame 56 · 50 ms before contact')).toBe(
      'swingframe-ana-2026-12-13-2-frame-56-50-ms-before-contact.jpg',
    );
    expect(cardName('Ana', d)).toBe('swingframe-ana-2026-12-13-summary.jpg');
  });
});
