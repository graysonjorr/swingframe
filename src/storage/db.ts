/**
 * Local persistence in IndexedDB (via `idb`). Everything stays on this
 * device: there is no server.
 *
 * Stores:
 *   players    Player records
 *   swings     SwingRecord (small: context + computed metrics)
 *   landmarks  LandmarkBlob per swing (large: raw per-frame pose data)
 *
 * Every read migrates the stored object to the current schema and validates
 * it; every write validates first, so bad data never gets in.
 */
import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import { migratePlayer, migrateSwing } from '../model/migrate';
import type { Player, SwingRecord } from '../model/types';
import { assertValidPlayer, assertValidSwing, validateSwingRecord } from '../model/validate';
import type { LandmarkBlob } from './landmarks';

export const DB_NAME = 'swingframe';
export const DB_VERSION = 1;

interface SwingFrameDB extends DBSchema {
  players: { key: string; value: Player };
  swings: {
    key: string;
    value: SwingRecord;
    indexes: { byPlayer: string; byCreatedAt: string };
  };
  landmarks: { key: string; value: LandmarkBlob };
}

const readPlayer = (raw: unknown): Player => {
  const p = migratePlayer(raw);
  assertValidPlayer(p);
  return p;
};
const readSwing = (raw: unknown): SwingRecord => {
  const s = migrateSwing(raw);
  assertValidSwing(s);
  return s;
};

export class SwingStore {
  private readonly db: IDBPDatabase<SwingFrameDB>;

  private constructor(db: IDBPDatabase<SwingFrameDB>) {
    this.db = db;
  }

  static async open(name = DB_NAME): Promise<SwingStore> {
    const db = await openDB<SwingFrameDB>(name, DB_VERSION, {
      upgrade(db, oldVersion) {
        // One block per DB_VERSION bump; never edit an old block.
        if (oldVersion < 1) {
          db.createObjectStore('players', { keyPath: 'id' });
          const swings = db.createObjectStore('swings', { keyPath: 'id' });
          swings.createIndex('byPlayer', 'playerId');
          swings.createIndex('byCreatedAt', 'createdAt');
          db.createObjectStore('landmarks', { keyPath: 'swingId' });
        }
      },
    });
    return new SwingStore(db);
  }

  close(): void {
    this.db.close();
  }

  // ---------- players ----------

  async savePlayer(player: Player): Promise<void> {
    assertValidPlayer(player);
    await this.db.put('players', player);
  }

  async getPlayer(id: string): Promise<Player | undefined> {
    const raw = await this.db.get('players', id);
    return raw === undefined ? undefined : readPlayer(raw);
  }

  /** All players, alphabetical. */
  async listPlayers(): Promise<Player[]> {
    const all = (await this.db.getAll('players')).map(readPlayer);
    return all.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Delete a player and all their swings and landmark data. Returns the number of swings deleted. */
  async deletePlayer(id: string): Promise<number> {
    const tx = this.db.transaction(['players', 'swings', 'landmarks'], 'readwrite');
    const swingIds = await tx.objectStore('swings').index('byPlayer').getAllKeys(id);
    await Promise.all([
      tx.objectStore('players').delete(id),
      ...swingIds.flatMap((sid) => [
        tx.objectStore('swings').delete(sid),
        tx.objectStore('landmarks').delete(sid),
      ]),
    ]);
    await tx.done;
    return swingIds.length;
  }

  // ---------- swings ----------

  /**
   * Save (insert or replace) a swing, optionally with its landmark data, in
   * one transaction. The player must exist.
   */
  async saveSwing(record: SwingRecord, landmarks?: LandmarkBlob): Promise<void> {
    assertValidSwing(record);
    if (landmarks && landmarks.swingId !== record.id) {
      throw new Error('Landmark data belongs to a different swing');
    }
    const tx = this.db.transaction(['players', 'swings', 'landmarks'], 'readwrite');
    if ((await tx.objectStore('players').getKey(record.playerId)) === undefined) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error(`Unknown player ${record.playerId}`);
    }
    await tx.objectStore('swings').put(record);
    if (landmarks) await tx.objectStore('landmarks').put(landmarks);
    await tx.done;
  }

  async getSwing(id: string): Promise<SwingRecord | undefined> {
    const raw = await this.db.get('swings', id);
    return raw === undefined ? undefined : readSwing(raw);
  }

  /**
   * Swings newest first, optionally for one player. A stored record that
   * fails validation is reported through `onInvalid` (default: console) and
   * left out, so one bad record can't break the whole list.
   */
  async listSwings(
    playerId?: string,
    onInvalid: (id: string, problem: string) => void = (id, problem) =>
      console.warn(`Skipping invalid swing ${id}: ${problem}`),
  ): Promise<SwingRecord[]> {
    const raws = playerId
      ? await this.db.getAllFromIndex('swings', 'byPlayer', playerId)
      : await this.db.getAll('swings');
    const out: SwingRecord[] = [];
    for (const raw of raws) {
      try {
        out.push(readSwing(raw));
      } catch (err) {
        const id = (raw as { id?: string }).id ?? '?';
        onInvalid(id, err instanceof Error ? err.message : validateSwingRecord(raw).join('; '));
      }
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteSwing(id: string): Promise<void> {
    const tx = this.db.transaction(['swings', 'landmarks'], 'readwrite');
    await Promise.all([
      tx.objectStore('swings').delete(id),
      tx.objectStore('landmarks').delete(id),
    ]);
    await tx.done;
  }

  async getLandmarks(swingId: string): Promise<LandmarkBlob | undefined> {
    return this.db.get('landmarks', swingId);
  }

  // ---------- backup ----------

  /** Everything stored, for a backup file. Invalid swings are left out (and reported). */
  async exportAll(): Promise<{
    players: Player[];
    swings: SwingRecord[];
    landmarks: LandmarkBlob[];
  }> {
    const players = await this.listPlayers();
    const swings = await this.listSwings();
    const landmarks = await this.db.getAll('landmarks');
    const ids = new Set(swings.map((s) => s.id));
    return { players, swings, landmarks: landmarks.filter((l) => ids.has(l.swingId)) };
  }

  /**
   * Write restored objects in one transaction (all or nothing). Objects with
   * an id already on this device are replaced by the backup's copy.
   */
  async importAll(contents: {
    players: readonly Player[];
    swings: readonly SwingRecord[];
    landmarks: readonly LandmarkBlob[];
  }): Promise<{ players: number; swings: number; replacedSwings: number }> {
    contents.players.forEach((p) => assertValidPlayer(p));
    contents.swings.forEach((s) => assertValidSwing(s));
    const tx = this.db.transaction(['players', 'swings', 'landmarks'], 'readwrite');
    const swingStore = tx.objectStore('swings');
    let replacedSwings = 0;
    for (const s of contents.swings) {
      if ((await swingStore.getKey(s.id)) !== undefined) replacedSwings++;
    }
    await Promise.all([
      ...contents.players.map((p) => tx.objectStore('players').put(p)),
      ...contents.swings.map((s) => swingStore.put(s)),
      ...contents.landmarks.map((l) => tx.objectStore('landmarks').put(l)),
    ]);
    await tx.done;
    return {
      players: contents.players.length,
      swings: contents.swings.length,
      replacedSwings,
    };
  }
}
