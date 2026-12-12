/**
 * Runtime validation for records read from storage or about to be saved.
 * Returns human-readable problems; an empty list means valid. Handwritten
 * (no schema library) to keep the bundle small.
 */
import {
  CAMERA_VIEWS,
  CONTACT_RESULTS,
  DRILL_TYPES,
  PHASE_ORDER,
  PITCH_TYPES,
  TIMING_TAGS,
  ZONES,
} from './types';
import type { Player, SwingRecord } from './types';

type Problems = string[];

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isFiniteNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function check(p: Problems, ok: boolean, msg: string) {
  if (!ok) p.push(msg);
}

function optNumber(p: Problems, x: unknown, name: string, min: number, max: number) {
  if (x === undefined) return;
  check(
    p,
    isFiniteNum(x) && x >= min && x <= max,
    `${name} must be a number from ${min} to ${max}`,
  );
}

function oneOf<T>(p: Problems, x: unknown, allowed: readonly T[], name: string, optional = false) {
  if (optional && x === undefined) return;
  check(p, allowed.includes(x as T), `${name} must be one of ${allowed.join(', ')}`);
}

export function validatePlayer(x: unknown): Problems {
  const p: Problems = [];
  if (!isObj(x)) return ['player must be an object'];
  check(p, typeof x.id === 'string' && x.id.length > 0, 'player.id is required');
  check(p, typeof x.name === 'string' && x.name.trim().length > 0, 'player.name is required');
  oneOf(p, x.bats, ['R', 'L', 'S'], 'player.bats');
  check(p, typeof x.createdAt === 'string', 'player.createdAt is required');
  return p;
}

export function validateSwingRecord(x: unknown): Problems {
  const p: Problems = [];
  if (!isObj(x)) return ['swing must be an object'];
  check(p, typeof x.id === 'string' && x.id.length > 0, 'id is required');
  check(p, typeof x.playerId === 'string' && x.playerId.length > 0, 'playerId is required');
  check(p, typeof x.createdAt === 'string', 'createdAt is required');
  check(p, isFiniteNum(x.schemaVersion), 'schemaVersion is required');

  const v = x.video;
  if (!isObj(v)) p.push('video is required');
  else {
    check(p, isFiniteNum(v.fps) && v.fps > 0 && v.fps <= 1000, 'video.fps must be 0–1000');
    oneOf(p, v.fpsSource, ['detected', 'user'], 'video.fpsSource');
    check(
      p,
      v.fileFps === null || (isFiniteNum(v.fileFps) && v.fileFps > 0),
      'video.fileFps must be positive or null',
    );
    check(
      p,
      isFiniteNum(v.timeScale) && v.timeScale > 0 && v.timeScale <= 1,
      'video.timeScale must be in (0, 1]',
    );
    check(p, isFiniteNum(v.durationMs) && v.durationMs >= 0, 'video.durationMs must be ≥ 0');
    check(
      p,
      isFiniteNum(v.width) && v.width > 0 && isFiniteNum(v.height) && v.height > 0,
      'video size must be positive',
    );
    oneOf(p, v.view, CAMERA_VIEWS, 'video.view');
    oneOf(p, v.batterHandedness, ['R', 'L'], 'video.batterHandedness');
  }

  check(p, isObj(x.analysis), 'analysis is required');
  check(p, isObj(x.mechanics), 'mechanics is required');
  check(p, isObj(x.quality), 'quality is required');

  const ph = x.phases;
  if (!isObj(ph) || !isObj(ph.events)) p.push('phases.events is required');
  else {
    let last = -Infinity;
    for (const name of PHASE_ORDER) {
      const e = ph.events[name];
      if (e === null || e === undefined) continue;
      if (!isObj(e) || !isFiniteNum(e.timeMs)) {
        p.push(`phases.${name}.timeMs must be a number`);
        continue;
      }
      oneOf(p, e.source, ['auto', 'user'], `phases.${name}.source`);
      // Out-of-order events are allowed only when flagged for review.
      if (e.timeMs < last && ph.needsReview !== true) {
        p.push(`phases.${name} is before an earlier phase but needsReview is false`);
      }
      last = Math.max(last, e.timeMs);
    }
  }

  const pitch = isObj(x.pitch) ? x.pitch : {};
  oneOf(p, pitch.drillType, DRILL_TYPES, 'pitch.drillType', true);
  oneOf(p, pitch.pitchType, PITCH_TYPES, 'pitch.pitchType', true);
  optNumber(p, pitch.speedMph, 'pitch.speedMph', 0, 120);
  if (pitch.zone !== undefined) oneOf(p, pitch.zone, ZONES, 'pitch.zone');

  oneOf(p, isObj(x.timing) ? x.timing.tag : undefined, TIMING_TAGS, 'timing.tag');

  const c = isObj(x.contact) ? x.contact : {};
  oneOf(p, c.result, CONTACT_RESULTS, 'contact.result');
  optNumber(p, c.exitVeloMph, 'contact.exitVeloMph', 0, 150);
  optNumber(p, c.launchAngleDeg, 'contact.launchAngleDeg', -90, 90);

  const b = isObj(x.bat) ? x.bat : {};
  optNumber(p, b.batSpeedMph, 'bat.batSpeedMph', 0, 150);
  optNumber(p, b.attackAngleDeg, 'bat.attackAngleDeg', -90, 90);
  return p;
}

/** Narrowing helpers for callers that want to throw. */
export function assertValidSwing(x: unknown): asserts x is SwingRecord {
  const problems = validateSwingRecord(x);
  if (problems.length) throw new Error(`Invalid swing record: ${problems.join('; ')}`);
}
export function assertValidPlayer(x: unknown): asserts x is Player {
  const problems = validatePlayer(x);
  if (problems.length) throw new Error(`Invalid player: ${problems.join('; ')}`);
}
