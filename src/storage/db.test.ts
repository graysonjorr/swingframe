import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { testPlayer, testSwing } from '../model/fixtures';
import { SCHEMA_VERSION } from '../model/types';
import { person } from '../pose/synthetic';
import { SwingStore } from './db';
import { encodeLandmarks } from './landmarks';

let n = 0;
const stores: SwingStore[] = [];
async function freshStore(name = `test-${++n}`) {
  const s = await SwingStore.open(name);
  stores.push(s);
  return s;
}
afterEach(() => {
  stores.splice(0).forEach((s) => s.close());
});

const blobFor = (swingId: string) =>
  encodeLandmarks(swingId, [
    {
      index: 0,
      timeSec: 0.01,
      landmarks: person({ cx: 0.5 }),
      worldLandmarks: person({ cx: 0 }),
      candidateIndex: 0,
    },
  ]);

describe('SwingStore players', () => {
  it('saves, reads and lists players alphabetically', async () => {
    const db = await freshStore();
    const [b, a] = [testPlayer('Bo'), testPlayer('Ana')];
    await db.savePlayer(b);
    await db.savePlayer(a);
    expect(await db.getPlayer(a.id)).toEqual(a);
    expect((await db.listPlayers()).map((p) => p.name)).toEqual(['Ana', 'Bo']);
    expect(await db.getPlayer('nope')).toBeUndefined();
  });

  it('rejects an invalid player', async () => {
    const db = await freshStore();
    await expect(db.savePlayer({ ...testPlayer(), name: ' ' })).rejects.toThrow(/name is required/);
  });

  it('deleting a player deletes their swings and landmark data, not others', async () => {
    const db = await freshStore();
    const [p1, p2] = [testPlayer('One'), testPlayer('Two')];
    await db.savePlayer(p1);
    await db.savePlayer(p2);
    const s1 = testSwing(p1.id);
    const s2 = testSwing(p1.id);
    const s3 = testSwing(p2.id);
    await db.saveSwing(s1, blobFor(s1.id));
    await db.saveSwing(s2);
    await db.saveSwing(s3, blobFor(s3.id));

    expect(await db.deletePlayer(p1.id)).toBe(2);
    expect(await db.getPlayer(p1.id)).toBeUndefined();
    expect(await db.getSwing(s1.id)).toBeUndefined();
    expect(await db.getLandmarks(s1.id)).toBeUndefined();
    expect(await db.getSwing(s3.id)).toBeDefined();
    expect(await db.getLandmarks(s3.id)).toBeDefined();
  });
});

describe('SwingStore swings', () => {
  it('saves a swing with its landmark data and reads both back', async () => {
    const db = await freshStore();
    const p = testPlayer();
    await db.savePlayer(p);
    const s = testSwing(p.id);
    s.contact = { result: 'barreled', exitVeloMph: 95 };
    await db.saveSwing(s, blobFor(s.id));

    expect(await db.getSwing(s.id)).toEqual(s);
    const blob = await db.getLandmarks(s.id);
    expect(blob?.image).toBeInstanceOf(Float32Array);
    expect(blob?.frameCount).toBe(1);
  });

  it('refuses swings for unknown players, invalid swings and mismatched landmark data', async () => {
    const db = await freshStore();
    await expect(db.saveSwing(testSwing('ghost'))).rejects.toThrow(/Unknown player/);

    const p = testPlayer();
    await db.savePlayer(p);
    const bad = testSwing(p.id);
    bad.video.fps = -1;
    await expect(db.saveSwing(bad)).rejects.toThrow(/video.fps/);

    const s = testSwing(p.id);
    await expect(db.saveSwing(s, blobFor('other'))).rejects.toThrow(/different swing/);
    expect(await db.getSwing(s.id)).toBeUndefined();
  });

  it('lists swings newest first, optionally per player', async () => {
    const db = await freshStore();
    const [p1, p2] = [testPlayer('One'), testPlayer('Two')];
    await db.savePlayer(p1);
    await db.savePlayer(p2);
    const old = testSwing(p1.id, new Date('2026-01-01T00:00:00Z'));
    const recent = testSwing(p1.id, new Date('2026-06-01T00:00:00Z'));
    const other = testSwing(p2.id, new Date('2026-03-01T00:00:00Z'));
    for (const s of [old, other, recent]) await db.saveSwing(s);

    expect((await db.listSwings(p1.id)).map((s) => s.id)).toEqual([recent.id, old.id]);
    expect((await db.listSwings()).map((s) => s.id)).toEqual([recent.id, other.id, old.id]);
  });

  it('deleting a swing removes its landmark data', async () => {
    const db = await freshStore();
    const p = testPlayer();
    await db.savePlayer(p);
    const s = testSwing(p.id);
    await db.saveSwing(s, blobFor(s.id));
    await db.deleteSwing(s.id);
    expect(await db.getSwing(s.id)).toBeUndefined();
    expect(await db.getLandmarks(s.id)).toBeUndefined();
  });

  it('skips and reports corrupt or too-new stored records instead of failing the list', async () => {
    const name = `test-${++n}`;
    const db = await freshStore(name);
    const p = testPlayer();
    await db.savePlayer(p);
    const good = testSwing(p.id);
    await db.saveSwing(good);

    // Write bad records directly, bypassing validation.
    const raw = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res, rej) => {
      const tx = raw.transaction('swings', 'readwrite');
      tx.objectStore('swings').put({ ...testSwing(p.id), id: 'corrupt', video: null });
      tx.objectStore('swings').put({
        ...testSwing(p.id),
        id: 'future',
        schemaVersion: SCHEMA_VERSION + 1,
      });
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    raw.close();

    const problems: string[] = [];
    const list = await db.listSwings(p.id, (id) => problems.push(id));
    expect(list.map((s) => s.id)).toEqual([good.id]);
    expect(problems.sort()).toEqual(['corrupt', 'future']);
    await expect(db.getSwing('future')).rejects.toThrow(/newer than this app/);
  });

  it('persists across reopening the database', async () => {
    const name = `test-${++n}`;
    const first = await SwingStore.open(name);
    const p = testPlayer();
    await first.savePlayer(p);
    first.close();
    const second = await freshStore(name);
    expect(await second.getPlayer(p.id)).toEqual(p);
  });
});
