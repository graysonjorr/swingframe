/**
 * Automatic swing phase detection: finds the seven PhaseEvents of one swing
 * from the cleaned athlete track. Method, thresholds and limits are
 * documented in src/phases/README.md.
 *
 * Order of work, each step anchored on the previous one:
 *  1. Swing anchor: the clip's peak pelvis angular velocity (must be fast
 *     enough to be a swing, so a waggle or a check of the bat isn't one).
 *  2. Stride start / foot plant: the lead ankle's speed relative to the back
 *     ankle, before the anchor.
 *  3. Launch: the pelvis burst's rise (30% of its peak), not before foot plant.
 *  4. Contact: peak hand speed after launch (a proxy, see README).
 *  5. Stance: the last still stretch before the stride.
 *  6. Load start: hands drifting back toward the catcher after stance.
 *  7. Follow-through: a fixed time after contact.
 *
 * Nothing is guessed: an event that can't be found is null, and if a core
 * event is missing or the order is wrong the result is flagged needsReview.
 */
import type { Handedness, PhaseEvent, PhaseEvents, PhaseName } from '../model/types';
import { PHASE_ORDER } from '../model/types';
import { LM } from '../pose/skeleton';
import type { PoseFrame } from '../pose/types';
import { smoothAngle } from '../signal/angles';
import { findPeak } from '../signal/peaks';
import type { SmoothOptions } from '../signal/savgol';
import { CAMERA_UP, bodyFrame, segmentAngles, world } from '../metrics/frame';
import type { BodyFrame } from '../metrics/frame';
import { smoothPoint, weights } from '../metrics/series';
import { side } from '../metrics/sides';
import { cross, dot, mid, norm, sub, v3 } from '../metrics/vec';
import type { Vec3 } from '../metrics/vec';

export interface PhaseConfig {
  /** Savitzky–Golay settings for the fast peaks: pelvis rate, hand speed (order 3 keeps short peaks, see METRICS.md). */
  smoothing: SmoothOptions;
  /**
   * Smoothing for "is it moving?" series: foot speed, and hand speed for
   * stillness. These are compared with low thresholds, where order-3
   * derivatives are too noisy (at 30 fps the 80 ms window is 5 frames).
   */
  motionSmoothing: SmoothOptions;
  /** Where foot motion is measured: image pixels (default, steadier) or 3D world. */
  footSpace: 'image' | 'world';
  /** A swing's pelvis must turn at least this fast toward the pitcher, deg/s. */
  minPelvisPeakDegPerSec: number;
  /** The swing is the biggest net pelvis turn toward the pitcher within this time, seconds. */
  swingTurnSec: number;
  /** ...and that turn must be at least this big, degrees. */
  minSwingTurnDeg: number;
  /** Launch: the pelvis rate rises past this fraction of its peak. */
  launchFraction: number;
  /** Smoothing of the pelvis rate whose rise marks launch (order 2: steadier slope). */
  launchSmoothing: SmoothOptions;
  /** The stride is searched this long before the pelvis peak, seconds. */
  strideSearchSec: number;
  /** Lead foot "moving" above this speed relative to the back foot, leg lengths/s. */
  footMovingLegPerSec: number;
  /** A stride must reach at least this foot speed, leg lengths/s. */
  minStridePeakLegPerSec: number;
  /** Foot plant: the foot must stay slow at least this long, seconds. */
  footPlantHoldSec: number;
  /** Foot plant fallback: first local minimum of foot speed below this fraction of the stride peak. */
  plantDipFraction: number;
  /** Contact is searched this long after launch, seconds. */
  contactSearchSec: number;
  /** Stance: hands slower than this, m/s. */
  stillHandsMps: number;
  /** Stance: feet slower than this relative to each other, leg lengths/s. */
  stillFeetLegPerSec: number;
  /** Stance: the still stretch must last at least this long, seconds. */
  minStanceSec: number;
  /** Stance is placed at most this long before the end of the still stretch, seconds. */
  maxStanceSec: number;
  /** Load: hands move back toward the catcher by more than this, leg lengths. */
  loadLegLengths: number;
  /** Load start is walked back to where the hands had moved this fraction of the load threshold. */
  loadOnsetFraction: number;
  /** Follow-through = contact + this (or the clip end), seconds. */
  followThroughSec: number;
}

export const DEFAULT_PHASE_CONFIG: PhaseConfig = {
  smoothing: { windowSec: 0.08, order: 3 },
  motionSmoothing: { windowSec: 0.12, order: 2 },
  footSpace: 'image',
  minPelvisPeakDegPerSec: 300,
  swingTurnSec: 0.15,
  minSwingTurnDeg: 30,
  launchFraction: 0.3,
  launchSmoothing: { windowSec: 0.08, order: 2 },
  strideSearchSec: 1.0,
  footMovingLegPerSec: 0.5,
  minStridePeakLegPerSec: 0.8,
  footPlantHoldSec: 0.05,
  plantDipFraction: 0.5,
  contactSearchSec: 0.3,
  stillHandsMps: 0.4,
  stillFeetLegPerSec: 0.3,
  minStanceSec: 0.15,
  maxStanceSec: 0.5,
  loadLegLengths: 0.03,
  loadOnsetFraction: 0.2,
  followThroughSec: 0.3,
};

/** Core events: without them the mechanics can't be measured reliably. */
export const CORE_PHASES: readonly PhaseName[] = ['stance', 'footPlant', 'launch', 'contact'];
/** Optional events: left out, not flagged, when they can't be found or don't fit. */
export const OPTIONAL_PHASES: readonly PhaseName[] = ['loadStart', 'strideStart'];

export interface PhaseInput {
  /** Swaps fixed and short gaps filled, not smoothed (PoseTrack.filled). */
  filled: readonly PoseFrame[];
  /** Real-time seconds per frame (slo-mo aware). */
  realTimes: readonly number[];
  handedness: Handedness;
  videoWidth: number;
  videoHeight: number;
}

/** What the detector measured, for debugging and the UI. */
export interface SwingSummary {
  pelvisPeakSec: number;
  pelvisPeakDegPerSec: number;
  stridePeakLegPerSec: number | null;
  handPeakMps: number | null;
  legLengthM: number;
}

export interface PhaseDetection {
  phases: PhaseEvents;
  notes: string[];
  swing: SwingSummary | null;
}

type Series = readonly (number | null)[];

/** Time where `values` crosses `thr` between samples i and j (linear interpolation). */
function crossingTime(values: Series, times: readonly number[], i: number, j: number, thr: number) {
  const a = values[i]!;
  const b = values[j]!;
  const f = a === b ? 0 : Math.min(1, Math.max(0, (thr - a) / (b - a)));
  return times[i]! + f * (times[j]! - times[i]!);
}

/**
 * Walk back from `from` while values stay ≥ thr; returns the time of the
 * crossing below thr, or null if the data runs out (or a gap) first.
 */
export function riseStart(values: Series, times: readonly number[], from: number, thr: number) {
  for (let i = from; i > 0; i--) {
    const prev = values[i - 1];
    if (prev == null) return null;
    if (prev < thr) return crossingTime(values, times, i - 1, i, thr);
  }
  return null;
}

/**
 * First time after index `from` where values fall below thr and stay below
 * for `holdSec` (gaps end a hold). Null if never.
 */
export function settleTime(
  values: Series,
  times: readonly number[],
  from: number,
  toSec: number,
  thr: number,
  holdSec: number,
) {
  for (let i = from + 1; i < values.length && times[i]! <= toSec; i++) {
    const v = values[i];
    const p = values[i - 1];
    if (v == null || p == null || v >= thr || p < thr) continue;
    let j = i;
    while (j + 1 < values.length && values[j + 1] != null && values[j + 1]! < thr) j++;
    if (times[j]! - times[i]! >= holdSec - 1e-9) return crossingTime(values, times, i - 1, i, thr);
  }
  return null;
}

/**
 * Peak of `values` in [fromSec, toSec]. Unlike findPeak alone, a sample just
 * inside the window that is higher than its neighbour just outside counts as
 * a real peak (refined with both neighbours), not as "at the edge".
 */
export function peakWithin(
  values: Series,
  times: readonly number[],
  fromSec: number,
  toSec: number,
) {
  const strict = findPeak(values, times, { fromSec, toSec });
  if (!strict?.atWindowEdge) return strict;
  const i = strict.index;
  const wide = findPeak(values, times, {
    fromSec: times[i - 1] ?? fromSec,
    toSec: times[i + 1] ?? toSec,
  });
  return wide && wide.index === i && !wide.atWindowEdge ? wide : strict;
}

/**
 * The window of length `windowSec` with the largest net increase of `deg`
 * (start to end). Null if no window has data at both ends.
 */
export function biggestTurn(deg: Series, times: readonly number[], windowSec: number) {
  let best: { deg: number; fromSec: number; toSec: number } | null = null;
  let j = 0;
  for (let i = 0; i < deg.length; i++) {
    if (deg[i] == null) continue;
    if (j < i) j = i;
    while (j + 1 < deg.length && times[j + 1]! - times[i]! <= windowSec + 1e-9) j++;
    // Last sample with data in the window.
    let k = j;
    while (k > i && deg[k] == null) k--;
    if (k === i) continue;
    const d = deg[k]! - deg[i]!;
    if (!best || d > best.deg) best = { deg: d, fromSec: times[i]!, toSec: times[k]! };
  }
  return best;
}

/** Names of events that come before an earlier-named event (PHASE_ORDER). */
export function orderViolations(events: PhaseEvents['events']): PhaseName[] {
  const bad: PhaseName[] = [];
  let last = -Infinity;
  for (const name of PHASE_ORDER) {
    const e = events[name];
    if (!e) continue;
    if (e.timeMs < last) bad.push(name);
    else last = e.timeMs;
  }
  return bad;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const empty = (): PhaseEvents['events'] =>
  Object.fromEntries(PHASE_ORDER.map((n) => [n, null])) as PhaseEvents['events'];

export function detectPhases(input: PhaseInput, config: Partial<PhaseConfig> = {}): PhaseDetection {
  const c: PhaseConfig = { ...DEFAULT_PHASE_CONFIG, ...config };
  const { handedness } = input;
  const times = input.realTimes;
  // Frames with unsettled left/right labels would read as wild rotations.
  const frames = input.filled.map((f) =>
    f.labelsUncertain ? { ...f, landmarks: null, worldLandmarks: null } : f,
  );
  const notes: string[] = [];
  const events = empty();
  const fail = (note: string): PhaseDetection => {
    notes.push(note);
    return { phases: { events, needsReview: true }, notes, swing: null };
  };
  if (frames.length < 3) return fail('Clip too short to find a swing.');

  const L = (which: 'lead' | 'back', j: Parameters<typeof side>[2]) => side(handedness, which, j);
  const leadHip = L('lead', 'hip');
  const backHip = L('back', 'hip');
  const leadAnkle = L('lead', 'ankle');
  const backAnkle = L('back', 'ankle');

  // ——— 1. swing anchor: the biggest quick hip turn, then its peak rate ———
  // Angles here are only compared with each other (turn and rate), which
  // doesn't depend on which horizontal direction is 0°, so a provisional
  // frame (camera up, image x as 0°) is enough before the stance is known.
  const ex = v3(1, 0, 0);
  const provisional: BodyFrame = {
    v: CAMERA_UP,
    e1: ex,
    e2: cross(CAMERA_UP, ex),
    method: 'camera',
    verticalDisagreementDeg: null,
  };
  const pelvisRaw = segmentAngles(frames, leadHip, backHip, provisional, handedness);
  const pelvisW = weights(frames, [leadHip, backHip]);
  const pelvis = smoothAngle(pelvisRaw, times, c.smoothing, pelvisW).degPerSec;
  // The single fastest sample can be noise (e.g. labels flickering while the
  // hitter turns their back after the swing: ±800 deg/s back and forth). A
  // swing is a large *net* turn toward the pitcher in a short time.
  const pelvisDeg = smoothAngle(pelvisRaw, times, c.launchSmoothing, pelvisW).deg;
  const turn = biggestTurn(pelvisDeg, times, c.swingTurnSec);
  if (!turn || turn.deg < c.minSwingTurnDeg) {
    return fail(
      turn
        ? `No swing found: the hips turn at most ${Math.round(turn.deg)}° in ${Math.round(c.swingTurnSec * 1000)} ms (a swing needs ${c.minSwingTurnDeg}°).`
        : 'No swing found: the hips are not visible.',
    );
  }
  const pelvisPeak = findPeak(pelvis, times, { fromSec: turn.fromSec, toSec: turn.toSec });
  if (!pelvisPeak || pelvisPeak.value < c.minPelvisPeakDegPerSec) {
    return fail(
      `No swing found: the hips turn at most ${Math.round(pelvisPeak?.value ?? 0)} deg/s (a swing needs ${c.minPelvisPeakDegPerSec}).`,
    );
  }

  // Leg length (median over the clip), to scale foot speed and the load.
  const legLengthIn = (pt: (f: PoseFrame, i: number) => Vec3 | null) =>
    median(
      frames.flatMap((f) => {
        const per = (['lead', 'back'] as const).flatMap((w) => {
          const h = pt(f, L(w, 'hip'));
          const k = pt(f, L(w, 'knee'));
          const a = pt(f, L(w, 'ankle'));
          return h && k && a ? [norm(sub(k, h)) + norm(sub(a, k))] : [];
        });
        return per.length ? [per.reduce((x, y) => x + y, 0) / per.length] : [];
      }),
    );
  const legLength = legLengthIn(world);
  const pixel = (f: PoseFrame, i: number): Vec3 | null => {
    const p = f.landmarks?.[i];
    return p ? v3(p.x * input.videoWidth, p.y * input.videoHeight, 0) : null;
  };
  const legPx = legLengthIn(pixel);
  if (!legLength || !legPx)
    return fail('Legs not visible: phases need the hips, knees and ankles.');

  // ——— the pelvis rise (launch, unless the foot lands later) ———
  // The rise is read on an order-2 series: the same centred window, but a
  // smoother slope, so one noisy frame can't stop the walk back early (seen
  // at 30 fps). Its own peak sets the threshold.
  const pelvisSlow = smoothAngle(pelvisRaw, times, c.launchSmoothing, pelvisW).degPerSec;
  const slowPeak = findPeak(pelvisSlow, times, {
    fromSec: pelvisPeak.timeSec - c.smoothing.windowSec,
    toSec: pelvisPeak.timeSec + c.smoothing.windowSec,
  });
  const pelvisRise = slowPeak
    ? riseStart(pelvisSlow, times, slowPeak.index, c.launchFraction * slowPeak.value)
    : null;

  // ——— 2. stride: lead ankle relative to back ankle ———
  // In the image by default: image positions are far steadier than the
  // model's depth estimate, and only the timing is needed here (stride length
  // itself is measured in 3D by the mechanics). A side view shows the stride
  // across the image; a view from in front or behind shows the lift and step.
  const [footPt, footScale] = c.footSpace === 'image' ? [pixel, legPx] : [world, legLength];
  const feet = smoothPoint(
    frames,
    times,
    (f) => {
      const a = footPt(f, leadAnkle);
      const b = footPt(f, backAnkle);
      return a && b ? sub(a, b) : null;
    },
    weights(frames, [leadAnkle, backAnkle]),
    c.motionSmoothing,
  );
  const footSpeed = feet.vel.map((v) => (v ? norm(v) / footScale : null));
  // The stride ends before the hips start turning; after that the back foot
  // pivots, which moves the feet apart faster than the stride did.
  const strideEnd = pelvisRise ?? pelvisPeak.timeSec;
  const stridePeak = findPeak(footSpeed, times, {
    fromSec: strideEnd - c.strideSearchSec,
    toSec: strideEnd,
  });
  let strideStart: number | null = null;
  let footPlant: number | null = null;
  if (!stridePeak || stridePeak.value < c.minStridePeakLegPerSec) {
    notes.push('No stride found before the swing (lead foot never moved clearly).');
  } else {
    strideStart = riseStart(footSpeed, times, stridePeak.index, c.footMovingLegPerSec);
    footPlant = settleTime(
      footSpeed,
      times,
      stridePeak.index,
      pelvisPeak.timeSec,
      c.footMovingLegPerSec,
      c.footPlantHoldSec,
    );
    if (footPlant == null) {
      // The back foot often starts pivoting as the lead foot lands, so the
      // feet never look still relative to each other. Fall back to the first
      // clear dip: a local minimum below a fraction of the stride's peak.
      const limit = c.plantDipFraction * stridePeak.value;
      for (let i = stridePeak.index + 1; i + 1 < footSpeed.length; i++) {
        if (times[i]! > strideEnd) break;
        const [p, v, n] = [footSpeed[i - 1], footSpeed[i], footSpeed[i + 1]];
        if (p == null || v == null || n == null) continue;
        if (v < limit && v <= p && v <= n) {
          footPlant = times[i]!;
          notes.push(
            'Foot plant estimated where the lead foot slowed most: it never fully stopped before the swing.',
          );
          break;
        }
      }
    }
    if (strideStart == null) notes.push('Stride start not found (the clip starts mid-stride?).');
    if (footPlant == null) notes.push('Foot plant not found: the lead foot never settled.');
  }

  // ——— 3. launch ———
  const launch =
    pelvisRise == null ? null : footPlant != null ? Math.max(pelvisRise, footPlant) : pelvisRise;
  if (launch == null) notes.push('Launch not found: the clip starts mid-swing?');

  // ——— 4. contact: peak hand speed after launch (hip-relative wrists) ———
  const handLms = [LM.left_wrist, LM.right_wrist];
  const handPoint = (f: PoseFrame) => {
    const a = world(f, LM.left_wrist);
    const b = world(f, LM.right_wrist);
    return a && b ? mid(a, b) : null;
  };
  const hands = smoothPoint(frames, times, handPoint, weights(frames, handLms), c.smoothing);
  const handSpeed = hands.vel.map((v) => (v ? norm(v) : null));
  const handMotion = smoothPoint(
    frames,
    times,
    handPoint,
    weights(frames, handLms),
    c.motionSmoothing,
  ).vel.map((v) => (v ? norm(v) : null));
  const from = launch ?? pelvisPeak.timeSec;
  const handPeak = peakWithin(handSpeed, times, from, from + c.contactSearchSec);
  const contact = handPeak?.timeSec ?? null;
  if (contact == null) notes.push('Contact not found: hands not visible after launch.');
  else if (handPeak!.atWindowEdge) {
    notes.push('Contact may be outside the search window (hand speed peaks at its edge).');
  }

  // ——— 5. stance: last still stretch before the stride ———
  const stanceBefore = strideStart ?? launch ?? pelvisPeak.timeSec;
  let runEnd = -1;
  let runStart = -1;
  let stance: number | null = null;
  let stanceEndSec: number | null = null;
  for (let i = 0; i < frames.length && times[i]! <= stanceBefore; i++) {
    const h = handMotion[i];
    const f = footSpeed[i];
    const still = h != null && f != null && h < c.stillHandsMps && f < c.stillFeetLegPerSec;
    if (!still) {
      runStart = -1;
      continue;
    }
    if (runStart < 0) runStart = i;
    if (times[i]! - times[runStart]! >= c.minStanceSec - 1e-9) runEnd = i;
    if (runEnd === i) {
      const start = Math.max(times[runStart]!, times[i]! - c.maxStanceSec);
      stance = start;
      stanceEndSec = times[i]!;
    }
  }
  if (stance == null) notes.push('No stance found: the athlete is never still before the stride.');

  // ——— 6. load start: hands drift back toward the catcher ———
  let loadStart: number | null = null;
  if (stance != null && stanceEndSec != null) {
    const [s0, s1] = [times.findIndex((t) => t >= stance - 1e-9), runEnd];
    const frame = bodyFrame(
      frames.slice(s0, s1 + 1).filter((f) => f.worldLandmarks),
      leadHip,
      backHip,
    );
    if (frame) {
      const along = hands.pos.map((p) => (p ? dot(p, frame.e1) / legLength : null));
      const base0 = along.slice(s0, s1 + 1).filter((a): a is number => a != null);
      const base = base0.length ? base0.reduce((x, y) => x + y, 0) / base0.length : null;
      // A load begins before the swing does.
      const toSec = launch ?? pelvisPeak.timeSec;
      if (base != null) {
        // Drop below the stance baseline, as a positive series.
        const drop = along.map((a) => (a == null ? null : base - a));
        for (let i = s1 + 1; i < frames.length && times[i]! <= toSec; i++) {
          if (drop[i] != null && drop[i]! > c.loadLegLengths) {
            loadStart = riseStart(drop, times, i, c.loadOnsetFraction * c.loadLegLengths);
            break;
          }
        }
      }
    }
    if (loadStart == null) notes.push('No load found (hands never moved back after the stance).');
  }

  // ——— 7. follow-through ———
  const clipEnd = times[times.length - 1]!;
  const followThrough = contact == null ? null : Math.min(contact + c.followThroughSec, clipEnd);

  const at = (t: number | null): PhaseEvent | null =>
    t == null ? null : { timeMs: t * 1000, source: 'auto' };
  events.stance = at(stance);
  events.loadStart = at(loadStart);
  events.strideStart = at(strideStart);
  events.footPlant = at(footPlant);
  events.launch = at(launch);
  events.contact = at(contact);
  events.followThrough = at(followThrough);

  // An optional event that doesn't fit around the core events is left out
  // (with a note) rather than flagging the swing; core events out of order
  // need review.
  const pos = (n: PhaseName) => PHASE_ORDER.indexOf(n);
  for (const name of OPTIONAL_PHASES) {
    const e = events[name];
    if (!e) continue;
    const fits = PHASE_ORDER.every((n) => {
      const o = events[n];
      if (!o || OPTIONAL_PHASES.includes(n)) return true;
      return pos(n) < pos(name) ? o.timeMs <= e.timeMs : o.timeMs >= e.timeMs;
    });
    if (!fits) {
      notes.push(`${name} did not fit the other phases and was left out.`);
      events[name] = null;
    }
  }
  if (
    events.loadStart &&
    events.strideStart &&
    events.loadStart.timeMs > events.strideStart.timeMs
  ) {
    notes.push('Load start came after stride start and was left out.');
    events.loadStart = null;
  }
  let needsReview = false;
  const remaining = orderViolations(events);
  if (remaining.length) {
    needsReview = true;
    notes.push(`Phases out of order: ${remaining.join(', ')}.`);
  }
  const missing = CORE_PHASES.filter((n) => !events[n]);
  if (missing.length) {
    needsReview = true;
    notes.push(`Missing: ${missing.join(', ')}.`);
  }

  return {
    phases: { events, needsReview },
    notes,
    swing: {
      pelvisPeakSec: pelvisPeak.timeSec,
      pelvisPeakDegPerSec: pelvisPeak.value,
      stridePeakLegPerSec: stridePeak?.value ?? null,
      handPeakMps: handPeak?.value ?? null,
      legLengthM: legLength,
    },
  };
}
