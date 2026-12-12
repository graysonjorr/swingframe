/** Valid records for tests. */
import { METRICS_VERSION, newPlayer, newSwingRecord } from './defaults';
import type { Player, SwingRecord } from './types';

export const testPlayer = (name = 'Test Hitter'): Player => newPlayer(name, 'R');

export function testSwing(playerId: string, now = new Date('2026-12-12T15:00:00Z')): SwingRecord {
  return newSwingRecord({
    playerId,
    now,
    video: {
      fps: 240,
      fpsSource: 'detected',
      fileFps: 30,
      timeScale: 0.125,
      durationMs: 2500,
      width: 1920,
      height: 1080,
      view: 'open_side',
      batterHandedness: 'R',
    },
    analysis: {
      appVersion: '0.1.0',
      metricsVersion: METRICS_VERSION,
      analyzedAt: now.toISOString(),
      model: 'full',
      delegate: 'GPU',
      sampleFps: 30,
      signal: { maxGapSec: 0.03, windowSec: 0.08, order: 2 },
      vertical: 'camera',
      athleteSeed: { frameIndex: 0, candidateIndex: 0, source: 'auto' },
    },
  });
}
