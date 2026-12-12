import { describe, expect, it } from 'vitest';
import { testPlayer, testSwing } from '../model/fixtures';
import { CSV_COLUMNS, flattenSwing, swingsToCsv, toCsv } from './csv';

describe('flattenSwing', () => {
  const player = testPlayer('Alex');
  const swing = testSwing(player.id);
  swing.pitch = { drillType: 'live', speedMph: 72, zone: 5 };
  swing.contact = { result: 'solid', exitVeloMph: 88.5, source: 'radar' };
  swing.mechanics.separation.peakDeg = { value: 42.5, confidence: 'low', note: 'blur' };
  swing.phases.events.footPlant = { timeMs: 812.5, source: 'user' };
  swing.quality.items = [
    { id: 'low-fps', level: 'info', message: '', value: 30 },
    { id: 'long-gap', level: 'warn', message: '', value: 0.2 },
  ];
  const row = flattenSwing(swing, player);

  it('produces the same columns for every record, in a fixed order', () => {
    expect(Object.keys(row)).toEqual(CSV_COLUMNS);
    expect(Object.keys(flattenSwing(testSwing('other')))).toEqual(CSV_COLUMNS);
    expect(CSV_COLUMNS[0]).toBe('player_name');
  });

  it('flattens every chain layer', () => {
    expect(row).toMatchObject({
      player_name: 'Alex',
      video_fps: 240,
      video_timeScale: 0.125,
      pitch_drillType: 'live',
      pitch_speedMph: 72,
      pitch_zone: 5,
      pitch_pitchType: null,
      timing_tag: 'unknown',
      contact_result: 'solid',
      contact_exitVeloMph: 88.5,
      bat_batSpeedMph: null,
      outcome_description: null,
      analysis_athleteSeed_source: 'auto',
    });
  });

  it('writes each metric as a value column and a confidence column', () => {
    expect(row.mechanics_separation_peakDeg).toBe(42.5);
    expect(row.mechanics_separation_peakDeg_conf).toBe('low');
    expect(row.mechanics_hands_peakSpeedMph).toBeNull();
    expect(row.mechanics_hands_peakSpeedMph_conf).toBe('unavailable');
    expect(CSV_COLUMNS).not.toContain('mechanics_separation_peakDeg_note');
  });

  it('writes phases and quality in readable columns', () => {
    expect(row.phase_footPlant_ms).toBe(812.5);
    expect(row.phase_footPlant_source).toBe('user');
    expect(row.phase_contact_ms).toBeNull();
    expect(row.phases_needsReview).toBe(false);
    expect(row.quality_items).toBe('low-fps|long-gap');
    expect(row.quality_overall).toBe('poor');
  });
});

describe('toCsv', () => {
  it('escapes commas, quotes and newlines (RFC 4180)', () => {
    const csv = toCsv([{ a: 'x,y', b: 'say "hi"', c: 'line1\nline2' }], ['a', 'b', 'c']);
    expect(csv).toBe('a,b,c\r\n"x,y","say ""hi""","line1\nline2"\r\n');
  });

  it('neutralises spreadsheet formulas in text but leaves numbers alone', () => {
    const csv = toCsv(
      [{ a: '=HYPERLINK("x")', b: '-5 notes', c: -5, d: '@cmd' }],
      ['a', 'b', 'c', 'd'],
    );
    expect(csv.split('\r\n')[1]).toBe(`"'=HYPERLINK(""x"")",'-5 notes,-5,'@cmd`);
  });

  it('writes empty cells for null', () => {
    expect(toCsv([{ a: null, b: false }], ['a', 'b'])).toBe('a,b\r\n,false\r\n');
  });

  it('joins swings to their players by id', () => {
    const p = testPlayer('Jordan');
    const csv = swingsToCsv([testSwing(p.id), testSwing('missing')], [p]);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]!.startsWith('Jordan,')).toBe(true);
    expect(lines[2]!.startsWith(',')).toBe(true);
  });
});
