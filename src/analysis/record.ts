/**
 * Turns the analysis on screen into a stored SwingRecord plus its landmark
 * data. Pure: the UI passes everything in. The video itself is never stored.
 */
import { METRICS_VERSION, newId } from '../model/defaults';
import { SCHEMA_VERSION } from '../model/types';
import type {
  AnalysisProvenance,
  CameraView,
  PhaseEvents,
  Player,
  SwingQuality,
  SwingRecord,
} from '../model/types';
import { APP_VERSION } from '../model/version';
import { KEY_LANDMARKS, MIN_KEY_VISIBILITY, MIN_TIMING_FPS } from '../pose/quality';
import type { QualityWarning } from '../pose/quality';
import type { PoseTrack } from '../pose/types';
import { DEFAULT_SIGNAL_OPTIONS } from '../signal/pose';
import { realFps } from '../signal/time';
import { encodeLandmarks } from '../storage/landmarks';
import type { LandmarkBlob } from '../storage/landmarks';
import { contextToRecord } from './context';
import type { SwingContext } from './context';
import type { SwingAnalysis } from './swing';

export type RecordTrack = Pick<
  PoseTrack,
  | 'fps'
  | 'timeScale'
  | 'fileFps'
  | 'fpsSource'
  | 'videoWidth'
  | 'videoHeight'
  | 'model'
  | 'delegate'
  | 'seed'
  | 'frames'
  | 'gaps'
  | 'realTimes'
>;

/** Frame indices from foot plant to contact (inclusive); null if either is missing. */
export function criticalWindow(
  phases: PhaseEvents,
  realTimes: readonly number[],
): [number, number] | null {
  const fp = phases.events.footPlant;
  const c = phases.events.contact;
  if (!fp || !c || c.timeMs < fp.timeMs) return null;
  let from = -1;
  let to = -1;
  realTimes.forEach((t, i) => {
    const ms = t * 1000;
    if (ms >= fp.timeMs - 0.5 && ms <= c.timeMs + 0.5) {
      if (from < 0) from = i;
      to = i;
    }
  });
  return from < 0 ? null : [from, to];
}

/**
 * The CHAIN_MODEL.md §5 quality object. Thresholds are the ones the on-screen
 * warnings use (MIN_TIMING_FPS, the 'athlete-small' check), so the stored
 * verdict never disagrees with what the user was shown.
 *
 * overall:
 *  - poor: no foot plant → contact window, low key-joint visibility in it,
 *    an unfilled gap in it, or two or more warnings;
 *  - fair: one warning, frames too far apart for timing, athlete too small,
 *    or phases flagged for review;
 *  - good: otherwise.
 */
export function swingQuality(
  track: Pick<RecordTrack, 'fps' | 'timeScale' | 'frames' | 'gaps' | 'realTimes'>,
  phases: PhaseEvents,
  warnings: readonly QualityWarning[],
): SwingQuality {
  const fpsOk = realFps(track.fps, track.timeScale) >= MIN_TIMING_FPS;
  const subjectSizeOk = !warnings.some((w) => w.id === 'athlete-small');
  const win = criticalWindow(phases, track.realTimes);

  let meanVisibility: number | null = null;
  let gapsInCriticalWindow = 0;
  if (win) {
    const [from, to] = win;
    let sum = 0;
    let n = 0;
    for (let i = from; i <= to; i++) {
      const lm = track.frames[i]?.landmarks;
      if (!lm) continue;
      for (const k of KEY_LANDMARKS) {
        sum += lm[k]!.visibility;
        n++;
      }
    }
    meanVisibility = n ? sum / n : 0;
    gapsInCriticalWindow = track.gaps.filter(
      (g) => !g.filled && g.start <= to && g.end >= from,
    ).length;
  }

  const warns = warnings.filter((w) => w.level === 'warn').length;
  const overall: SwingQuality['overall'] =
    !win || meanVisibility! < MIN_KEY_VISIBILITY || gapsInCriticalWindow > 0 || warns >= 2
      ? 'poor'
      : warns === 1 || !fpsOk || !subjectSizeOk || phases.needsReview
        ? 'fair'
        : 'good';

  return {
    fpsOk,
    subjectSizeOk,
    meanVisibility,
    gapsInCriticalWindow,
    overall,
    items: warnings.map(({ id, level, message, value }) => ({ id, level, message, value })),
  };
}

export interface SwingRecordInput {
  player: Pick<Player, 'id'>;
  track: RecordTrack;
  analysis: SwingAnalysis;
  context: SwingContext;
  warnings: readonly QualityWarning[];
  /** Length of the video file in VIDEO seconds. */
  videoDurationSec: number;
  view?: CameraView;
  /** Re-saving an existing swing keeps its id and creation time. */
  existing?: Pick<SwingRecord, 'id' | 'createdAt'> | null;
  now?: Date;
}

const asModel = (m: string): AnalysisProvenance['model'] =>
  m === 'lite' || m === 'heavy' ? m : 'full';

export function buildSwingRecord({
  player,
  track,
  analysis,
  context,
  warnings,
  videoDurationSec,
  view = 'open_side',
  existing = null,
  now = new Date(),
}: SwingRecordInput): SwingRecord {
  return {
    id: existing?.id ?? newId(),
    playerId: player.id,
    createdAt: existing?.createdAt ?? now.toISOString(),
    schemaVersion: SCHEMA_VERSION,
    video: {
      fps: realFps(track.fps, track.timeScale),
      fpsSource: track.fpsSource,
      fileFps: track.fileFps,
      timeScale: track.timeScale,
      durationMs: videoDurationSec * track.timeScale * 1000,
      width: track.videoWidth,
      height: track.videoHeight,
      view,
      batterHandedness: analysis.handedness,
    },
    analysis: {
      appVersion: APP_VERSION,
      metricsVersion: METRICS_VERSION,
      analyzedAt: now.toISOString(),
      model: asModel(track.model),
      delegate: track.delegate === 'GPU' ? 'GPU' : 'CPU',
      sampleFps: track.fps,
      signal: { ...DEFAULT_SIGNAL_OPTIONS },
      vertical: analysis.mechanics.frame?.method ?? 'camera',
      athleteSeed: track.seed ? { ...track.seed } : null,
    },
    phases: analysis.phases,
    quality: swingQuality(track, analysis.phases, warnings),
    ...contextToRecord(context),
    mechanics: analysis.mechanics.mechanics,
    bat: {},
  };
}

/** The athlete as detected (before gap filling and smoothing), for re-analysis later. */
export const buildLandmarks = (swingId: string, track: Pick<RecordTrack, 'frames'>): LandmarkBlob =>
  encodeLandmarks(swingId, track.frames);
