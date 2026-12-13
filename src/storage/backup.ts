/**
 * JSON backup and restore of everything stored on this device: hitters,
 * swings and their landmark data. Videos are never stored, so never backed up.
 *
 * Landmark typed arrays are written as base64 of their bytes (little-endian,
 * which every browser platform uses), about a third larger than the binary.
 *
 * Restoring checks every object the same way a read from the database does
 * (migrate, then validate) and skips anything that fails, with the reason.
 */
import { migratePlayer, migrateSwing } from '../model/migrate';
import type { Player, SwingRecord } from '../model/types';
import { validatePlayer, validateSwingRecord } from '../model/validate';
import { LANDMARK_BLOB_VERSION } from './landmarks';
import type { LandmarkBlob } from './landmarks';

export const BACKUP_FORMAT = 'swingframe-backup';
export const BACKUP_VERSION = 1;

interface EncodedLandmarks {
  swingId: string;
  version: number;
  frameCount: number;
  landmarkCount: number;
  timesSec: string;
  candidateIndex: string;
  image: string;
  world: string;
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appVersion: string;
  players: Player[];
  swings: SwingRecord[];
  landmarks: EncodedLandmarks[];
}

export interface BackupContents {
  players: Player[];
  swings: SwingRecord[];
  landmarks: LandmarkBlob[];
}

// ——— base64 of typed arrays ———

const CHUNK = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const encodeArray = (a: ArrayBufferView): string =>
  bytesToBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

function decodeArray<T>(
  b64: unknown,
  Type: { new (buf: ArrayBuffer): T; BYTES_PER_ELEMENT: number },
  length: number,
  name: string,
): T {
  if (typeof b64 !== 'string') throw new Error(`${name} is missing`);
  const bytes = base64ToBytes(b64);
  if (bytes.byteLength !== length * Type.BYTES_PER_ELEMENT) {
    throw new Error(`${name} has the wrong length`);
  }
  // A fresh copy: its buffer starts at 0, so it is aligned for any element size.
  return new Type(bytes.slice().buffer);
}

export function encodeLandmarkBlob(b: LandmarkBlob): EncodedLandmarks {
  return {
    swingId: b.swingId,
    version: b.version,
    frameCount: b.frameCount,
    landmarkCount: b.landmarkCount,
    timesSec: encodeArray(b.timesSec),
    candidateIndex: encodeArray(b.candidateIndex),
    image: encodeArray(b.image),
    world: encodeArray(b.world),
  };
}

export function decodeLandmarkBlob(x: unknown): LandmarkBlob {
  if (typeof x !== 'object' || x === null) throw new Error('not an object');
  const e = x as Partial<EncodedLandmarks>;
  if (typeof e.swingId !== 'string' || !e.swingId) throw new Error('swingId is missing');
  if (e.version !== LANDMARK_BLOB_VERSION) throw new Error(`unsupported version ${e.version}`);
  const n = e.frameCount;
  const k = e.landmarkCount;
  if (!Number.isInteger(n) || n! < 0 || !Number.isInteger(k) || k! <= 0) {
    throw new Error('bad frame or landmark count');
  }
  const values = n! * k! * 4;
  return {
    swingId: e.swingId,
    version: e.version,
    frameCount: n!,
    landmarkCount: k!,
    timesSec: decodeArray(e.timesSec, Float64Array, n!, 'timesSec'),
    candidateIndex: decodeArray(e.candidateIndex, Int8Array, n!, 'candidateIndex'),
    image: decodeArray(e.image, Float32Array, values, 'image'),
    world: decodeArray(e.world, Float32Array, values, 'world'),
  };
}

// ——— whole file ———

export function makeBackup(
  contents: BackupContents,
  appVersion: string,
  now = new Date(),
): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    appVersion,
    players: contents.players,
    swings: contents.swings,
    landmarks: contents.landmarks.map(encodeLandmarkBlob),
  };
}

export interface ParsedBackup extends BackupContents {
  /** One line per object left out, with the reason. */
  skipped: string[];
}

const describeErr = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Read a backup file's text. Throws if it isn't a SwingFrame backup at all;
 * otherwise returns every valid object and lists what was skipped.
 *
 * @param knownPlayerIds hitters already on this device, so a backup with
 *   swings only (or with a hitter deleted) still restores.
 */
export function parseBackup(text: string, knownPlayerIds: Iterable<string> = []): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file isn’t a SwingFrame backup (it isn’t valid JSON).');
  }
  const f = raw as Partial<Record<keyof BackupFile, unknown>> | null;
  if (typeof f !== 'object' || f === null || f.format !== BACKUP_FORMAT) {
    throw new Error('This file isn’t a SwingFrame backup.');
  }
  if (typeof f.version !== 'number' || f.version > BACKUP_VERSION) {
    throw new Error('This backup was made by a newer version of SwingFrame. Update the app first.');
  }
  const list = (x: unknown) => (Array.isArray(x) ? (x as unknown[]) : []);
  const skipped: string[] = [];

  const players: Player[] = [];
  for (const p of list(f.players)) {
    try {
      const m = migratePlayer(p);
      const problems = validatePlayer(m);
      if (problems.length) throw new Error(problems.join('; '));
      players.push(m as unknown as Player);
    } catch (err) {
      skipped.push(`Hitter ${(p as { name?: string })?.name ?? '?'}: ${describeErr(err)}`);
    }
  }

  const playerIds = new Set([...knownPlayerIds, ...players.map((p) => p.id)]);
  const swings: SwingRecord[] = [];
  for (const s of list(f.swings)) {
    const id = (s as { id?: string })?.id ?? '?';
    try {
      const m = migrateSwing(s);
      const problems = validateSwingRecord(m);
      if (problems.length) throw new Error(problems.join('; '));
      const rec = m as unknown as SwingRecord;
      if (!playerIds.has(rec.playerId)) throw new Error('its hitter isn’t in the backup');
      swings.push(rec);
    } catch (err) {
      skipped.push(`Swing ${id}: ${describeErr(err)}`);
    }
  }

  const swingIds = new Set(swings.map((s) => s.id));
  const landmarks: LandmarkBlob[] = [];
  for (const l of list(f.landmarks)) {
    const id = (l as { swingId?: string })?.swingId ?? '?';
    try {
      const blob = decodeLandmarkBlob(l);
      if (!swingIds.has(blob.swingId)) throw new Error('its swing isn’t in the backup');
      landmarks.push(blob);
    } catch (err) {
      skipped.push(`Landmark data for swing ${id}: ${describeErr(err)}`);
    }
  }

  return { players, swings, landmarks, skipped };
}
