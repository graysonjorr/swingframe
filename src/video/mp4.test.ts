import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VARIABLE_RATE_FRACTION, parseMoov, readVideoTiming, timingFrom } from './mp4';

// ——— tiny box builder ———
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
};
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const ascii = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
const box = (type: string, ...body: Uint8Array[]) => {
  const content = cat(...body);
  return cat(u32(8 + content.length), ascii(type), content);
};
const mdhd = (timescale: number, duration: number) =>
  box('mdhd', u32(0), u32(0), u32(0), u32(timescale), u32(duration), u32(0));
const hdlr = (type: string) => box('hdlr', u32(0), u32(0), ascii(type), u32(0), u32(0), u32(0));
const stts = (entries: [number, number][]) =>
  box('stts', u32(0), u32(entries.length), ...entries.flatMap(([c, d]) => [u32(c), u32(d)]));
const trak = (type: string, timescale: number, entries: [number, number][]) =>
  box(
    'trak',
    box('tkhd', u32(0)),
    box(
      'mdia',
      mdhd(
        timescale,
        entries.reduce((n, [c, d]) => n + c * d, 0),
      ),
      hdlr(type),
      box('minf', box('stbl', stts(entries))),
    ),
  );
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

describe('parseMoov', () => {
  it('reads a constant 240 fps video track, skipping the audio track', () => {
    const moov = cat(trak('soun', 44100, [[100, 1024]]), trak('vide', 2400, [[720, 10]]));
    const t = parseMoov(view(moov))!;
    expect(t.fps).toBeCloseTo(240);
    expect(t.frameCount).toBe(720);
    expect(t.durationSec).toBeCloseTo(3);
    expect(t.offRateFraction).toBe(0);
  });

  it('returns null without a video track', () => {
    expect(parseMoov(view(trak('soun', 44100, [[10, 1024]])))).toBeNull();
  });

  it('stops safely on a truncated box', () => {
    const t = trak('vide', 600, [[30, 20]]);
    expect(parseMoov(view(t.slice(0, t.length - 5)))).toBeNull();
  });
});

describe('timingFrom', () => {
  it('ignores a single odd first frame (as in phone files)', () => {
    // IMG_0884's table: 7.5 fps first frame, then 30 fps with two 28.6 fps frames.
    const t = timingFrom(600, 3102, [
      [1, 80],
      [45, 20],
      [1, 21],
      [68, 20],
      [1, 21],
      [36, 20],
    ])!;
    expect(t.fps).toBeCloseTo(30);
    expect(t.offRateFraction).toBeLessThan(VARIABLE_RATE_FRACTION);
    expect(t.minFps).toBeCloseTo(30);
    expect(t.maxFps).toBeCloseTo(30);
  });

  it('flags a variable frame rate (screen recording)', () => {
    const t = timingFrom(600, 0, [
      [10, 10],
      [12, 20],
      [10, 30],
    ])!;
    expect(t.fps).toBeCloseTo(30);
    expect(t.offRateFraction).toBeGreaterThan(VARIABLE_RATE_FRACTION);
    expect(t.minFps).toBeCloseTo(20);
    expect(t.maxFps).toBeCloseTo(60);
  });
});

describe('readVideoTiming', () => {
  it('finds moov after mdat, reading only headers and moov', async () => {
    const file = cat(
      box('ftyp', ascii('qt  '), u32(0)),
      box('mdat', new Uint8Array(1000)),
      box('moov', trak('vide', 600, [[150, 20]])),
    );
    const t = await readVideoTiming(new Blob([file]));
    expect(t!.fps).toBeCloseTo(30);
    expect(t!.frameCount).toBe(150);
  });

  it('returns null for a non-MP4 file', async () => {
    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await readVideoTiming(new Blob([webm]))).toBeNull();
    expect(await readVideoTiming(new Blob([]))).toBeNull();
  });

  // The sample clips are local only (git-ignored); these run when present.
  const sample = (name: string) => new URL(`../../samples/${name}`, import.meta.url).pathname;
  const cases: [string, number, boolean][] = [
    ['IMG_0884.mov', 30, false],
    ['ScreenRecording_09-08-2026 19-36-27_1.mov', 60, false],
    ['RPReplay_Final1796690476.mov', 60, true],
  ];
  for (const [name, fps, variable] of cases) {
    it.skipIf(!existsSync(decodeURIComponent(sample(name))))(`reads ${name}`, async () => {
      const t = await readVideoTiming(new Blob([readFileSync(decodeURIComponent(sample(name)))]));
      expect(t!.fps).toBeCloseTo(fps, 0);
      expect(t!.offRateFraction > VARIABLE_RATE_FRACTION).toBe(variable);
    });
  }
});
