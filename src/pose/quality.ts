/**
 * Data-quality checks on a tracked athlete. Each warning carries the number
 * that triggered it — never a bare "bad quality" verdict.
 */
import { bodyBox } from './athlete';
import { LM } from './skeleton';
import type { PoseFrame } from './types';

/** Below this sampled frame rate, frames are too far apart to time a kinematic sequence. */
export const MIN_TIMING_FPS = 100;
/** Athlete's median body height below this fraction of the frame → too small. */
export const MIN_ATHLETE_HEIGHT = 0.25;
/** More than this fraction of frames without the athlete → warn. */
export const MAX_MISSING_FRACTION = 0.1;
/** Mean visibility of the key swing landmarks below this → warn. */
export const MIN_KEY_VISIBILITY = 0.6;

/** Landmarks the v1 metrics depend on most. */
const KEY_LANDMARKS = [
  LM.left_shoulder,
  LM.right_shoulder,
  LM.left_hip,
  LM.right_hip,
  LM.left_knee,
  LM.right_knee,
  LM.left_ankle,
  LM.right_ankle,
];

export type QualityId =
  'no-athlete' | 'low-fps' | 'athlete-small' | 'pose-missing' | 'low-confidence';

export interface QualityWarning {
  id: QualityId;
  /** 'warn' = results likely affected; 'info' = some metrics will be limited. */
  level: 'warn' | 'info';
  message: string;
  /** The measured value that triggered the warning. */
  value: number;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function assessQuality(frames: readonly PoseFrame[], fps: number): QualityWarning[] {
  const warnings: QualityWarning[] = [];
  const found = frames.filter((f) => f.landmarks);

  if (frames.length > 0 && found.length === 0) {
    return [
      {
        id: 'no-athlete',
        level: 'warn',
        message: 'No person was detected in this clip.',
        value: 0,
      },
    ];
  }

  if (fps < MIN_TIMING_FPS) {
    warnings.push({
      id: 'low-fps',
      level: 'info',
      message:
        `Sampled at ${fps} fps (${(1000 / fps).toFixed(0)} ms between frames). ` +
        `Swing timing such as the kinematic sequence needs about ${MIN_TIMING_FPS}+ fps — use slo-mo.`,
      value: fps,
    });
  }

  const heights = found.flatMap((f) => {
    const b = bodyBox(f.landmarks!);
    return b ? [b.maxY - b.minY] : [];
  });
  if (heights.length > 0) {
    const h = median(heights);
    if (h < MIN_ATHLETE_HEIGHT) {
      warnings.push({
        id: 'athlete-small',
        level: 'warn',
        message: `Athlete fills only ${pct(h)} of the frame height. Move closer or zoom so they fill at least half.`,
        value: h,
      });
    }
  }

  const missing = 1 - found.length / Math.max(frames.length, 1);
  if (missing > MAX_MISSING_FRACTION) {
    warnings.push({
      id: 'pose-missing',
      level: 'warn',
      message: `Athlete not found in ${pct(missing)} of frames (${frames.length - found.length} of ${frames.length}).`,
      value: missing,
    });
  }

  let visSum = 0;
  let visCount = 0;
  for (const f of found) {
    for (const i of KEY_LANDMARKS) {
      visSum += f.landmarks![i]!.visibility;
      visCount++;
    }
  }
  const meanVis = visCount ? visSum / visCount : 0;
  if (visCount && meanVis < MIN_KEY_VISIBILITY) {
    warnings.push({
      id: 'low-confidence',
      level: 'warn',
      message: `Low landmark confidence on hips, shoulders and legs (average ${pct(meanVis)}). Check lighting and that the whole body is in frame.`,
      value: meanVis,
    });
  }

  return warnings;
}
