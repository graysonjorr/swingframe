import { describe, expect, it } from 'vitest';
import { clipSettings, clipSummary, fpsHint, roundFps, slowMoHint } from './clip';
import type { VideoTiming } from './mp4';

const timing = (fps: number, over: Partial<VideoTiming> = {}): VideoTiming => ({
  fps,
  frameCount: 100,
  durationSec: 100 / fps,
  offRateFraction: 0,
  minFps: fps,
  maxFps: fps,
  ...over,
});

describe('clipSettings', () => {
  it('treats an original 240 fps file as real speed', () => {
    const s = clipSettings(timing(240.0002), 240, 1);
    expect(s).toMatchObject({ sampleFps: 240, fpsSource: 'detected', fileFps: 240, timeScale: 1 });
    expect(s.realFps).toBe(240);
  });

  it('maps a 30 fps file slowed 8× to 240 real frames per second', () => {
    const s = clipSettings(timing(30), 30, 8);
    expect(s.timeScale).toBe(0.125);
    expect(s.realFps).toBe(240);
    expect(clipSummary(s)).toMatch(
      /240 frames per real second \(4\.2 ms apart\).*every 8 seconds of video/,
    );
  });

  it('marks a typed-over or unreadable rate as the user’s', () => {
    expect(clipSettings(timing(30), 60, 1).fpsSource).toBe('user');
    expect(clipSettings(null, 30, 1)).toMatchObject({ fpsSource: 'user', fileFps: null });
  });
});

describe('hints', () => {
  it('asks to check the rate when the file can’t be read', () => {
    expect(fpsHint(null, 30)).toMatchObject({ warn: true, text: expect.stringMatching(/check/) });
  });

  it('flags a variable rate and a rate that differs from the file', () => {
    expect(fpsHint(timing(60, { offRateFraction: 0.5, minFps: 20, maxFps: 60 }), 60).text).toMatch(
      /varies between 20 and 60/,
    );
    expect(fpsHint(timing(30), 60)).toMatchObject({ warn: true });
    expect(fpsHint(timing(29.97), 29.97)).toEqual({ text: 'Read from the file.', warn: false });
  });

  it('suggests real speed for high-frame-rate files', () => {
    expect(slowMoHint(240, 1)).toMatch(/real speed/);
    expect(slowMoHint(30, 1)).toMatch(/slowed/);
    expect(slowMoHint(30, 8)).toMatch(/slow part/);
  });

  it('rounds header rates', () => {
    expect(roundFps(29.97002997)).toBe(29.97);
    expect(roundFps(239.9999)).toBe(240);
  });
});
