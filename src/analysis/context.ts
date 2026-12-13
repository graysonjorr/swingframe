/**
 * Coach-entered context for a swing (CHAIN_MODEL.md §1 layers 1, 2 and 5)
 * and which batting side to analyse. Pure functions; the UI holds the state.
 */
import type {
  Bats,
  ContactResult,
  DrillType,
  Handedness,
  PitchType,
  Player,
  SwingRecord,
  TimingTag,
} from '../model/types';

/** The tags a coach can set on one swing. Missing tags are normal. */
export interface SwingContext {
  drillType: DrillType | null;
  pitchType: PitchType | null;
  timing: TimingTag;
  contact: ContactResult;
  /** The coach's note for the player (saved as the record's `notes`). */
  note: string;
}

/** Longest coach note, in characters. */
export const MAX_NOTE_LENGTH = 500;

export const emptyContext = (): SwingContext => ({
  drillType: null,
  pitchType: null,
  timing: 'unknown',
  contact: 'unknown',
  note: '',
});

/** Context for the next clip: the drill usually stays the same within a session; tags and note are per swing. */
export const nextClipContext = (prev: SwingContext): SwingContext => ({
  ...emptyContext(),
  drillType: prev.drillType,
});

/** Off a tee there is no pitch, so pitch type and timing don't apply. */
export const hasPitch = (drill: DrillType | null): boolean => drill !== 'tee';

/** Set (or clear, with null) the drill; switching to tee clears the pitch tags. */
export function withDrill(ctx: SwingContext, drill: DrillType | null): SwingContext {
  return hasPitch(drill)
    ? { ...ctx, drillType: drill }
    : { ...ctx, drillType: drill, pitchType: null, timing: 'unknown' };
}

/** The record fields this context fills in. */
export function contextToRecord(
  ctx: SwingContext,
): Pick<SwingRecord, 'pitch' | 'timing' | 'contact' | 'notes'> {
  const pitch: SwingRecord['pitch'] = {};
  if (ctx.drillType) pitch.drillType = ctx.drillType;
  if (ctx.pitchType && hasPitch(ctx.drillType)) pitch.pitchType = ctx.pitchType;
  return {
    pitch,
    timing: { tag: hasPitch(ctx.drillType) ? ctx.timing : 'unknown' },
    contact:
      ctx.contact === 'unknown'
        ? { result: 'unknown' }
        : { result: ctx.contact, source: 'coach_tag' },
    ...(ctx.note.trim() ? { notes: ctx.note.trim().slice(0, MAX_NOTE_LENGTH) } : {}),
  };
}

/** Labels for the tag chips. 'unknown' is "not tagged", shown by no chip being selected. */
export const DRILL_LABELS: Record<DrillType, string> = {
  tee: 'Tee',
  front_toss: 'Front toss',
  bp: 'BP',
  machine: 'Machine',
  live: 'Live',
  game: 'Game',
};
export const PITCH_LABELS: Record<Exclude<PitchType, 'unknown'>, string> = {
  FB: 'Fastball',
  CH: 'Changeup',
  CB: 'Curveball',
  SL: 'Slider',
  other: 'Other',
};
export const TIMING_LABELS: Record<Exclude<TimingTag, 'unknown'>, string> = {
  early: 'Early',
  on_time: 'On time',
  late: 'Late',
};
export const CONTACT_LABELS: Record<Exclude<ContactResult, 'unknown'>, string> = {
  miss: 'Miss',
  foul: 'Foul',
  weak: 'Weak',
  solid: 'Solid',
  barreled: 'Barreled',
};

export const BATS_LABELS: Record<Bats, string> = { R: 'Right', L: 'Left', S: 'Switch' };

export type HandednessSource = 'user' | 'player' | 'guess' | 'default';

export interface HandednessChoice {
  handedness: Handedness;
  source: HandednessSource;
  /** The swing looked like the other side from the one chosen (worth a check). */
  mismatch: boolean;
}

/**
 * Which side to analyse. In order: the user's tap on the toggle, the
 * hitter's profile (unless a switch hitter), the guess from the swing, R.
 */
export function chooseHandedness(
  userBats: Handedness | null,
  player: Pick<Player, 'bats'> | null,
  guess: Handedness | null,
): HandednessChoice {
  const pick = (handedness: Handedness, source: HandednessSource): HandednessChoice => ({
    handedness,
    source,
    mismatch: guess !== null && source !== 'guess' && guess !== handedness,
  });
  if (userBats) return pick(userBats, 'user');
  if (player && player.bats !== 'S') return pick(player.bats, 'player');
  if (guess) return pick(guess, 'guess');
  return pick('R', 'default');
}

/** The hint shown next to the Bats toggle. */
export function handednessHint(choice: HandednessChoice, playerName: string | null): string {
  const side = (h: Handedness) => (h === 'R' ? 'right' : 'left');
  const check = choice.mismatch
    ? ` The swing looks ${side(choice.handedness === 'R' ? 'L' : 'R')}-handed — check.`
    : '';
  switch (choice.source) {
    case 'user':
      return `Set by you.${check}`;
    case 'player':
      return `From ${playerName ?? 'the hitter'}’s profile.${check}`;
    case 'guess':
      return 'Guessed from the swing — tap to change.';
    case 'default':
      return 'No swing found — tap to choose.';
  }
}

/** "BP · Fastball · Late · Solid" for a stored swing; empty if untagged. */
export function tagSummary(r: Pick<SwingRecord, 'pitch' | 'timing' | 'contact'>): string {
  const parts: string[] = [];
  if (r.pitch.drillType) parts.push(DRILL_LABELS[r.pitch.drillType]);
  if (r.pitch.pitchType && r.pitch.pitchType !== 'unknown')
    parts.push(PITCH_LABELS[r.pitch.pitchType]);
  if (r.timing.tag !== 'unknown') parts.push(TIMING_LABELS[r.timing.tag]);
  if (r.contact.result !== 'unknown') parts.push(CONTACT_LABELS[r.contact.result]);
  return parts.join(' · ');
}
