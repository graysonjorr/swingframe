import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { testPlayer, testSwing } from '../model/fixtures';
import { SCHEMA_VERSION } from '../model/types';
import { person } from '../pose/synthetic';
import {
  base64ToBytes,
  bytesToBase64,
  decodeLandmarkBlob,
  encodeLandmarkBlob,
  makeBackup,
  parseBackup,
} from './backup';
import { SwingStore } from './db';
import { encodeLandmarks } from './landmarks';

let n = 0;
const blobFor = (swingId: string, frames = 3) =>
  encodeLandmarks(
    swingId,
    Array.from({ length: frames }, (_, i) => ({
      index: i,
      timeSec: i / 30,
      landmarks: i === 1 ? null : person({ cx: 0.5 + i / 100 }),
      worldLandmarks: i === 1 ? null : person({ cx: i / 100 }),
      candidateIndex: i === 1 ? -1 : 0,
    })),
  );

describe('base64', () => {
  it('round-trips bytes, including large inputs', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 7) % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(bytesToBase64(new Uint8Array([104, 105]))).toBe('aGk=');
  });

  it('round-trips landmark data exactly, NaN included', () => {
    const blob = blobFor('s1');
    const back = decodeLandmarkBlob(JSON.parse(JSON.stringify(encodeLandmarkBlob(blob))));
    expect(back.timesSec).toEqual(blob.timesSec);
    expect(back.candidateIndex).toEqual(blob.candidateIndex);
    expect(back.image).toEqual(blob.image);
    expect(back.world).toEqual(blob.world);
    expect(Number.isNaN(back.image[33 * 4])).toBe(true); // frame 1 is absent
  });

  it('rejects landmark data of the wrong length', () => {
    const e = encodeLandmarkBlob(blobFor('s1'));
    expect(() => decodeLandmarkBlob({ ...e, frameCount: 4 })).toThrow(/wrong length/);
  });
});

describe('parseBackup', () => {
  const p = testPlayer('Ana');
  const s = testSwing(p.id);
  const file = () =>
    makeBackup(
      { players: [p], swings: [s], landmarks: [blobFor(s.id)] },
      '0.1.0',
      new Date('2026-12-13T00:00:00Z'),
    );

  it('reads back what was written', () => {
    const parsed = parseBackup(JSON.stringify(file()));
    expect(parsed.players).toEqual([p]);
    expect(parsed.swings).toEqual([s]);
    expect(parsed.landmarks[0]!.world).toEqual(blobFor(s.id).world);
    expect(parsed.skipped).toEqual([]);
  });

  it('refuses files that are not backups', () => {
    expect(() => parseBackup('not json')).toThrow(/valid JSON/);
    expect(() => parseBackup('{"players":[]}')).toThrow(/isn’t a SwingFrame backup/);
    expect(() => parseBackup(JSON.stringify({ ...file(), version: 99 }))).toThrow(/newer/);
  });

  it('skips invalid objects and orphans, with reasons', () => {
    const f = file();
    const orphan = testSwing('someone-else');
    f.swings.push({ ...testSwing(p.id), video: { ...s.video, fps: -1 } }, orphan);
    f.players.push({ ...testPlayer(), name: ' ' });
    f.landmarks.push(encodeLandmarkBlob(blobFor('no-such-swing')));
    f.swings.push({ ...testSwing(p.id), schemaVersion: SCHEMA_VERSION + 1 });
    const parsed = parseBackup(JSON.stringify(f));
    expect(parsed.swings).toEqual([s]);
    expect(parsed.skipped).toHaveLength(5);
    expect(parsed.skipped.join('\n')).toMatch(/video.fps/);
    expect(parsed.skipped.join('\n')).toMatch(/hitter isn’t in the backup/);
    expect(parsed.skipped.join('\n')).toMatch(/name is required/);
    expect(parsed.skipped.join('\n')).toMatch(/swing isn’t in the backup/);
    expect(parsed.skipped.join('\n')).toMatch(/newer than this app/);
  });

  it('accepts swings whose hitter is already on this device', () => {
    const f = { ...file(), players: [] };
    expect(parseBackup(JSON.stringify(f)).swings).toEqual([]);
    expect(parseBackup(JSON.stringify(f), [p.id]).swings).toEqual([s]);
  });
});

describe('SwingStore backup round trip', () => {
  it('exports everything and restores it into an empty database', async () => {
    const a = await SwingStore.open(`backup-a-${++n}`);
    const p = testPlayer('Ana');
    const s1 = testSwing(p.id);
    const s2 = testSwing(p.id);
    await a.savePlayer(p);
    await a.saveSwing(s1, blobFor(s1.id));
    await a.saveSwing(s2);
    const text = JSON.stringify(makeBackup(await a.exportAll(), '0.1.0'));
    a.close();

    const b = await SwingStore.open(`backup-b-${++n}`);
    const parsed = parseBackup(text);
    expect(await b.importAll(parsed)).toEqual({ players: 1, swings: 2, replacedSwings: 0 });
    expect(await b.getPlayer(p.id)).toEqual(p);
    expect(await b.getSwing(s2.id)).toEqual(s2);
    expect((await b.getLandmarks(s1.id))?.image).toEqual(blobFor(s1.id).image);
    // Restoring again replaces rather than duplicates.
    expect((await b.importAll(parsed)).replacedSwings).toBe(2);
    expect(await b.listSwings()).toHaveLength(2);
    b.close();
  });
});
