/**
 * Schema migrations. Every stored object carries schemaVersion; reads go
 * through migrate*(), which upgrades old shapes step by step to the current
 * version. Add a step to MIGRATIONS whenever SCHEMA_VERSION is bumped.
 */
import { SCHEMA_VERSION } from './types';

type Raw = Record<string, unknown>;
/** MIGRATIONS[n] upgrades a version-n object to version n + 1. */
const MIGRATIONS: Record<number, (x: Raw) => Raw> = {};

function migrate(x: unknown, kind: string): Raw {
  if (typeof x !== 'object' || x === null) throw new Error(`Stored ${kind} is not an object`);
  let obj = x as Raw;
  let v = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : NaN;
  if (!Number.isInteger(v) || v < 1) throw new Error(`Stored ${kind} has no valid schemaVersion`);
  if (v > SCHEMA_VERSION) {
    throw new Error(
      `Stored ${kind} is schema v${v}, newer than this app (v${SCHEMA_VERSION}). Update the app.`,
    );
  }
  while (v < SCHEMA_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new Error(`No migration from ${kind} schema v${v}`);
    obj = { ...step(obj), schemaVersion: v + 1 };
    v++;
  }
  return obj;
}

export const migrateSwing = (x: unknown): Raw => migrate(x, 'swing');
export const migratePlayer = (x: unknown): Raw => migrate(x, 'player');
