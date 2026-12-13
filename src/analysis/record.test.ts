import { describe, expect, it } from 'vitest';
import { fullSwingSpec, syntheticSwing } from '../metrics/synthetic';
import { assertValidSwing } from '../model/validate';
import type { QualityWarning } from '../pose/quality';
import { decodeLandmarks } from '../storage/landmarks';
import { emptyContext } from './context';
import { buildLandmarks, buildSwingRecord, criticalWindow, swingQuality } from './record';
import type { RecordTrack } from './record';
import { analyzeSwing } from './swing';

/** A 240 fps synthetic swing presented as slo-mo sampled at 30 fps of video time. */
function setup(timeScale = 0.125) {
  const s = syntheticSwing(fullSwingSpec({ handedness: 'L' }));
  const track: RecordTrack = {
    fps: 240 * timeScale,
    timeScale,
    fileFps: 30,
    fpsSource: 'detected',
    videoWidth: s.videoWidth,
    videoHeight: s.videoHeight,
    model: 'full',
    delegate: 'GPU',
    seed: { frameIndex: 0, candidateIndex: 0, source: 'auto' },
    frames: s.frames,
    gaps: [],
    realTimes: s.realTimes,
  };
  const analysis = analyzeSwing({ ...track, filled: s.frames, smoothed: s.frames }, 'L', {});
  return { track, analysis };
}

const warn = (
  id: QualityWarning['id'],
  level: QualityWarning['level'] = 'warn',
): QualityWarning => ({
  id,
  level,
  message: id,
  value: 1,
});

describe('buildSwingRecord', () => {
  it('builds a valid record from the analysis, in real time', () => {
    const { track, analysis } = setup();
    const now = new Date('2026-12-13T10:00:00Z');
    const r = buildSwingRecord({
      player: { id: 'p1' },
      track,
      analysis,
      context: { ...emptyContext(), drillType: 'tee', contact: 'solid' },
      warnings: [],
      videoDurationSec: 8,
      now,
    });
    assertValidSwing(r);
    expect(r.playerId).toBe('p1');
    expect(r.createdAt).toBe(now.toISOString());
    expect(r.video).toMatchObject({
      fps: 240,
      timeScale: 0.125,
      durationMs: 1000,
      batterHandedness: 'L',
      view: 'open_side',
    });
    expect(r.analysis).toMatchObject({ model: 'full', delegate: 'GPU', sampleFps: 30 });
    expect(r.phases).toBe(analysis.phases);
    expect(r.mechanics).toBe(analysis.mechanics.mechanics);
    expect(r.pitch).toEqual({ drillType: 'tee' });
    expect(r.contact).toEqual({ result: 'solid', source: 'coach_tag' });
    expect(r.quality.overall).toBe('good');
  });

  it('keeps the id and creation time when re-saving', () => {
    const { track, analysis } = setup();
    const r = buildSwingRecord({
      player: { id: 'p1' },
      track,
      analysis,
      context: emptyContext(),
      warnings: [],
      videoDurationSec: 1,
      existing: { id: 'swing-1', createdAt: '2026-01-01T00:00:00.000Z' },
    });
    expect(r.id).toBe('swing-1');
    expect(r.createdAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('swingQuality', () => {
  it('measures visibility and gaps only from foot plant to contact', () => {
    const { track, analysis } = setup();
    const [from, to] = criticalWindow(analysis.phases, track.realTimes)!;
    expect(to).toBeGreaterThan(from);
    const q = swingQuality(
      {
        ...track,
        gaps: [
          { start: from + 1, end: from + 3, durationSec: 0.05, atEdge: false, filled: false },
          { start: 0, end: 2, durationSec: 0.01, atEdge: true, filled: false },
        ],
      },
      analysis.phases,
      [],
    );
    expect(q.meanVisibility).toBeGreaterThan(0.9);
    expect(q.gapsInCriticalWindow).toBe(1);
    expect(q.overall).toBe('poor');
  });

  it('grades good / fair / poor', () => {
    const { track, analysis } = setup();
    const grade = (w: QualityWarning[], t = track) => swingQuality(t, analysis.phases, w).overall;
    expect(grade([])).toBe('good');
    expect(grade([warn('gaps-filled', 'info')])).toBe('good');
    expect(grade([warn('pose-missing')])).toBe('fair');
    expect(grade([warn('pose-missing'), warn('long-gap')])).toBe('poor');
    // 30 real fps: too far apart for timing → fair at best.
    const slow = setup(1);
    const q = swingQuality({ ...slow.track, fps: 30 }, slow.analysis.phases, []);
    expect(q.fpsOk).toBe(false);
    expect(q.overall).toBe('fair');
    // Athlete too small.
    const small = swingQuality(track, analysis.phases, [warn('athlete-small')]);
    expect(small.subjectSizeOk).toBe(false);
  });

  it('is poor without a foot plant → contact window', () => {
    const { track, analysis } = setup();
    const phases = {
      events: { ...analysis.phases.events, footPlant: null },
      needsReview: true,
    };
    const q = swingQuality(track, phases, []);
    expect(q.meanVisibility).toBeNull();
    expect(q.overall).toBe('poor');
  });
});

describe('buildLandmarks', () => {
  it('stores the athlete frames for re-analysis', () => {
    const { track } = setup();
    const blob = buildLandmarks('s1', track);
    expect(blob.swingId).toBe('s1');
    expect(blob.frameCount).toBe(track.frames.length);
    const back = decodeLandmarks(blob);
    expect(back[10]!.worldLandmarks![0]!.x).toBeCloseTo(track.frames[10]!.worldLandmarks![0]!.x, 5);
  });
});
