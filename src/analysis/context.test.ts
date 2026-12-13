import { describe, expect, it } from 'vitest';
import { testPlayer, testSwing } from '../model/fixtures';
import { assertValidSwing } from '../model/validate';
import {
  chooseHandedness,
  contextToRecord,
  emptyContext,
  handednessHint,
  nextClipContext,
  tagSummary,
  withDrill,
} from './context';

describe('swing context', () => {
  it('keeps only the drill for the next clip', () => {
    const ctx = {
      drillType: 'bp',
      pitchType: 'CH',
      timing: 'late',
      contact: 'solid',
      note: 'Hands back',
    } as const;
    expect(nextClipContext(ctx)).toEqual({ ...emptyContext(), drillType: 'bp' });
  });

  it('clears pitch type and timing when switching to tee', () => {
    const ctx = {
      drillType: 'live',
      pitchType: 'CB',
      timing: 'early',
      contact: 'foul',
      note: '',
    } as const;
    expect(withDrill(ctx, 'tee')).toEqual({
      drillType: 'tee',
      pitchType: null,
      timing: 'unknown',
      contact: 'foul',
      note: '',
    });
    expect(withDrill(ctx, 'machine')).toEqual({ ...ctx, drillType: 'machine' });
    expect(withDrill(ctx, null).drillType).toBeNull();
  });

  it('fills the record layers, leaving untagged ones empty', () => {
    expect(contextToRecord(emptyContext())).toEqual({
      pitch: {},
      timing: { tag: 'unknown' },
      contact: { result: 'unknown' },
    });
    const tagged = contextToRecord({
      drillType: 'bp',
      pitchType: 'FB',
      timing: 'on_time',
      contact: 'barreled',
      note: '  Great load. Stay closed longer.  ',
    });
    expect(tagged).toEqual({
      pitch: { drillType: 'bp', pitchType: 'FB' },
      timing: { tag: 'on_time' },
      contact: { result: 'barreled', source: 'coach_tag' },
      notes: 'Great load. Stay closed longer.',
    });
    // The result is a valid stored record.
    assertValidSwing({ ...testSwing(testPlayer().id), ...tagged });
  });

  it('never stores pitch tags for tee work', () => {
    const r = contextToRecord({
      drillType: 'tee',
      pitchType: 'SL',
      timing: 'late',
      contact: 'weak',
      note: '',
    });
    expect(r.pitch).toEqual({ drillType: 'tee' });
    expect(r.timing.tag).toBe('unknown');
  });
});

describe('chooseHandedness', () => {
  const righty = { bats: 'R' as const };
  const switchHitter = { bats: 'S' as const };

  it('prefers the user, then the profile, then the guess, then R', () => {
    expect(chooseHandedness('L', righty, 'R')).toEqual({
      handedness: 'L',
      source: 'user',
      mismatch: true,
    });
    expect(chooseHandedness(null, righty, 'R')).toEqual({
      handedness: 'R',
      source: 'player',
      mismatch: false,
    });
    expect(chooseHandedness(null, switchHitter, 'L')).toEqual({
      handedness: 'L',
      source: 'guess',
      mismatch: false,
    });
    expect(chooseHandedness(null, null, 'L').source).toBe('guess');
    expect(chooseHandedness(null, switchHitter, null)).toEqual({
      handedness: 'R',
      source: 'default',
      mismatch: false,
    });
  });

  it('flags a profile that disagrees with the swing', () => {
    const c = chooseHandedness(null, righty, 'L');
    expect(c).toEqual({ handedness: 'R', source: 'player', mismatch: true });
    expect(handednessHint(c, 'Ana')).toBe(
      'From Ana’s profile. The swing looks left-handed — check.',
    );
  });

  it('describes each source', () => {
    expect(handednessHint(chooseHandedness('R', null, 'R'), null)).toBe('Set by you.');
    expect(handednessHint(chooseHandedness(null, null, 'R'), null)).toMatch(/Guessed/);
    expect(handednessHint(chooseHandedness(null, null, null), null)).toMatch(/No swing found/);
  });
});

describe('tagSummary', () => {
  it('lists the tags in chain order, skipping untagged ones', () => {
    expect(tagSummary(contextToRecord(emptyContext()))).toBe('');
    expect(
      tagSummary(
        contextToRecord({
          drillType: 'bp',
          pitchType: 'CH',
          timing: 'unknown',
          contact: 'barreled',
          note: '',
        }),
      ),
    ).toBe('BP · Changeup · Barreled');
  });
});
