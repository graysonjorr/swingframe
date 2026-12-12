import { describe, expect, it, vi } from 'vitest';
import { newId, newPlayer } from './defaults';
import { testPlayer, testSwing } from './fixtures';
import { migratePlayer, migrateSwing } from './migrate';
import { SCHEMA_VERSION } from './types';
import { validatePlayer, validateSwingRecord } from './validate';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('newId', () => {
  it('returns distinct v4 UUIDs', () => {
    const ids = new Set(Array.from({ length: 100 }, newId));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(id).toMatch(UUID);
  });

  it('falls back when crypto.randomUUID is missing (older iOS)', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    try {
      const a = newId();
      expect(a).toMatch(UUID);
      expect(newId()).not.toBe(a);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('records', () => {
  it('creates a valid player and swing with empty context and unavailable metrics', () => {
    const player = newPlayer('  Sam  ', 'S');
    expect(player.name).toBe('Sam');
    expect(validatePlayer(player)).toEqual([]);

    const swing = testSwing(player.id);
    expect(validateSwingRecord(swing)).toEqual([]);
    expect(swing.schemaVersion).toBe(SCHEMA_VERSION);
    expect(swing.pitch).toEqual({});
    expect(swing.timing.tag).toBe('unknown');
    expect(swing.contact.result).toBe('unknown');
    expect(swing.mechanics.separation.peakDeg).toEqual({ value: null, confidence: 'unavailable' });
    expect(Object.values(swing.phases.events).every((e) => e === null)).toBe(true);
  });
});

describe('validateSwingRecord', () => {
  const base = () => testSwing('p1');

  it('rejects out-of-range and unknown values with readable messages', () => {
    const s = base();
    s.video.fps = 0;
    s.video.timeScale = 2;
    s.pitch.zone = 10;
    s.pitch.speedMph = 300;
    (s.pitch as { drillType?: string }).drillType = 'softtoss';
    (s.contact as { result: string }).result = 'great';
    expect(validateSwingRecord(s)).toEqual([
      'video.fps must be 0–1000',
      'video.timeScale must be in (0, 1]',
      'pitch.drillType must be one of tee, front_toss, bp, machine, live, game',
      'pitch.speedMph must be a number from 0 to 120',
      'pitch.zone must be one of 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14',
      'contact.result must be one of miss, foul, weak, solid, barreled, unknown',
    ]);
  });

  it('accepts every valid zone, including out-of-zone quadrants', () => {
    for (const zone of [1, 5, 9, 11, 14]) {
      const s = base();
      s.pitch.zone = zone;
      expect(validateSwingRecord(s)).toEqual([]);
    }
  });

  it('allows out-of-order phases only when flagged for review', () => {
    const s = base();
    s.phases.events.footPlant = { timeMs: 500, source: 'auto' };
    s.phases.events.launch = { timeMs: 400, source: 'auto' };
    expect(validateSwingRecord(s)).toEqual([
      'phases.launch is before an earlier phase but needsReview is false',
    ]);
    s.phases.needsReview = true;
    expect(validateSwingRecord(s)).toEqual([]);
  });

  it('rejects non-objects and missing sections', () => {
    expect(validateSwingRecord(null)).toEqual(['swing must be an object']);
    expect(validateSwingRecord({})).toContain('video is required');
  });
});

describe('migrations', () => {
  it('passes current-version records through unchanged', () => {
    const s = testSwing('p1');
    expect(migrateSwing(s)).toEqual(s);
    const p = testPlayer();
    expect(migratePlayer(p)).toEqual(p);
  });

  it('refuses records from a newer app version', () => {
    expect(() => migrateSwing({ ...testSwing('p1'), schemaVersion: SCHEMA_VERSION + 1 })).toThrow(
      /newer than this app/,
    );
  });

  it('refuses records without a schema version', () => {
    expect(() => migrateSwing({ id: 'x' })).toThrow(/no valid schemaVersion/);
    expect(() => migrateSwing('nope')).toThrow(/not an object/);
  });
});
