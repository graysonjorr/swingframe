/**
 * Data-quality checks on a tracked athlete. Each warning carries the number
 * that triggered it — never a bare "bad quality" verdict.
 */
import type { Gap } from '../signal/gaps';
import { realFps } from '../signal/time';
import { MAX_REPEAT_FRACTION } from '../video/repeats';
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
export const KEY_LANDMARKS = [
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
  | 'no-athlete'
  | 'low-fps'
  | 'athlete-small'
  | 'pose-missing'
  | 'long-gap'
  | 'gaps-filled'
  | 'low-confidence'
  | 'side-swaps'
  | 'side-uncertain'
  | 'repeated-frames'
  | 'repeated-frames-elsewhere'
  | 'variable-fps';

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

/**
 * @param frames the athlete as detected (before gap filling)
 * @param fps the rate the video was sampled at (video time)
 * @param gaps gap analysis from src/signal (optional)
 */
export function assessQuality(
  frames: readonly PoseFrame[],
  fps: number,
  gaps: readonly Gap[] = [],
  {
    timeScale = 1,
    swappedFrames = 0,
    uncertainLabelFrames = 0,
    repeats,
    variableFps,
  }: {
    timeScale?: number;
    swappedFrames?: number;
    uncertainLabelFrames?: number;
    /** Fraction of frames repeating the previous picture: in the swing, and in the whole clip. */
    repeats?: { swing: number | null; clip: number | null };
    /** Slowest and fastest frame rates of a file whose frame rate varies. */
    variableFps?: { min: number; max: number } | null;
  } = {},
): QualityWarning[] {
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

  // What matters is real time between frames: a 240 fps slo-mo exported at
  // 30 fps and sampled at 30 fps is still 240 frames per real second.
  const captured = realFps(fps, timeScale);
  if (captured < MIN_TIMING_FPS) {
    warnings.push({
      id: 'low-fps',
      level: 'info',
      message:
        `Sampled at ${+captured.toFixed(1)} fps (${(1000 / captured).toFixed(0)} ms between frames). ` +
        `Swing timing such as the kinematic sequence needs about ${MIN_TIMING_FPS}+ fps — use slo-mo. ` +
        `If this clip is slo-mo that plays slowed, set “Slow motion” above.`,
      value: captured,
    });
  }

  if (repeats?.swing != null && repeats.swing > MAX_REPEAT_FRACTION) {
    warnings.push({
      id: 'repeated-frames',
      level: 'warn',
      message:
        `${pct(repeats.swing)} of the frames during the swing repeat the picture before them — ` +
        `typical of screen recordings and converted videos. The body moves in jumps, so speeds and ` +
        `phase times are unreliable. Use the original video file.`,
      value: repeats.swing,
    });
  } else if (repeats?.clip != null && repeats.clip > MAX_REPEAT_FRACTION) {
    warnings.push({
      id: 'repeated-frames-elsewhere',
      level: 'info',
      message:
        `${pct(repeats.clip)} of the clip's frames repeat the picture before them (e.g. a replay), ` +
        `but not during the swing.`,
      value: repeats.clip,
    });
  }

  if (variableFps) {
    warnings.push({
      id: 'variable-fps',
      level: 'warn',
      message:
        `The file's frame rate varies (${Math.round(variableFps.min)}–${Math.round(variableFps.max)} fps), ` +
        `typical of screen recordings, so frame timing is uneven. Use the original video file.`,
      value: variableFps.max - variableFps.min,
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

  const longGaps = gaps.filter((g) => !g.filled && !g.atEdge);
  if (longGaps.length > 0) {
    const worst = longGaps.reduce((a, b) => (b.durationSec > a.durationSec ? b : a));
    const at = frames[worst.start]?.timeSec ?? 0;
    warnings.push({
      id: 'long-gap',
      level: 'warn',
      message:
        `Athlete lost for ${worst.durationSec.toFixed(2)} s at ${at.toFixed(2)} s — too long to fill, ` +
        `so metrics there are unavailable` +
        (longGaps.length > 1 ? ` (${longGaps.length} such gaps).` : '.'),
      value: worst.durationSec,
    });
  }

  const filled = gaps.filter((g) => g.filled);
  if (filled.length > 0) {
    const n = filled.reduce((s, g) => s + g.end - g.start + 1, 0);
    warnings.push({
      id: 'gaps-filled',
      level: 'info',
      message: `Filled ${filled.length} short ${filled.length === 1 ? 'gap' : 'gaps'} (${n} ${
        n === 1 ? 'frame' : 'frames'
      }) by interpolation. Those frames are drawn dashed.`,
      value: n,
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

  if (swappedFrames > 0) {
    warnings.push({
      id: 'side-swaps',
      level: 'info',
      message: `Fixed a brief left/right mix-up by the pose model in ${swappedFrames} ${
        swappedFrames === 1 ? 'frame' : 'frames'
      }.`,
      value: swappedFrames,
    });
  }

  if (uncertainLabelFrames > 0) {
    warnings.push({
      id: 'side-uncertain',
      level: 'warn',
      message:
        `The pose model switched which side it calls left and right in ${uncertainLabelFrames} frames ` +
        `and it couldn't be settled — often the athlete is seen from behind or overlapped. ` +
        `Metrics using those frames are marked low confidence.`,
      value: uncertainLabelFrames,
    });
  }

  return warnings;
}
