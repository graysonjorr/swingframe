/**
 * The mechanics layer (CHAIN_MODEL.md §3): every metric of MechanicsResult,
 * computed from the cleaned athlete track, the swing phase times, and the
 * hitter's handedness. Formulas, units and limits are documented in
 * METRICS.md; this file follows it.
 *
 * Inputs (from src/signal):
 *  - `filled`: swaps fixed, short gaps filled, NOT smoothed. Angles and
 *    velocities start here and are smoothed exactly once (Savitzky–Golay),
 *    which gives value and derivative together.
 *  - `smoothed`: for positions read at an instant (knee, stride, head).
 *  - `realTimes`: real-time seconds per frame (slo-mo aware).
 */
import { emptyMechanics } from '../model/defaults';
import type {
  CameraView,
  Confidence,
  Handedness,
  MechanicsResult,
  Metric,
  PhaseEvents,
  PhaseName,
  SequenceOrder,
  VerticalMethod,
} from '../model/types';
import { LM } from '../pose/skeleton';
import type { PoseFrame } from '../pose/types';
import { smoothAngle } from '../signal/angles';
import { windowConfidence } from '../signal/confidence';
import { frameInterval } from '../signal/gaps';
import { findPeak } from '../signal/peaks';
import type { Peak } from '../signal/peaks';
import { DEFAULT_SIGNAL_OPTIONS } from '../signal/pose';
import { smoothSeriesMulti } from '../signal/savgol';
import type { SmoothOptions } from '../signal/savgol';
import { VERTICAL_DISAGREE_DEG, bodyFrame, segmentAngles, world } from './frame';
import type { BodyFrame } from './frame';
import { side } from './sides';
import { angleDeg, cross, norm, projectOut, sub, v3 } from './vec';
import type { Vec3 } from './vec';

export interface MetricsOptions {
  vertical: VerticalMethod;
  /**
   * Savitzky–Golay settings for angle and velocity series. Order 3, not the
   * order 2 used for drawing: for a centred window the smoothed VALUES are
   * identical, but the order-2 slope is a straight-line fit over the whole
   * window and cuts short speed peaks (−14% for a 30 ms-wide peak at 80 ms,
   * −27% at 20 ms). Order 3 keeps 99% / 96%, with ~2.5× the noise. Measured
   * table in METRICS.md.
   */
  smoothing: SmoothOptions;
  /** Stance window length when no load start is known, seconds. */
  stanceSec: number;
  /** Peaks are searched up to contact + this, seconds (CHAIN_MODEL.md §3.3). */
  peakTailSec: number;
  /** Half-width of the window whose data quality rates an "at event" value, seconds. */
  eventWindowSec: number;
  /** Sequence order is indeterminate if a gap is under this many frame intervals. */
  minSequenceGapFrames: number;
  /** Flag stride when the 2D and 3D estimates differ by more than this (leg lengths). */
  strideCrossCheck: number;
  /** Flag pelvis rotation when the 2D hip-width estimate differs by more than this, degrees. */
  hipWidthCrossCheckDeg: number;
}

export const DEFAULT_METRICS_OPTIONS: MetricsOptions = {
  vertical: 'camera',
  smoothing: { windowSec: DEFAULT_SIGNAL_OPTIONS.windowSec, order: 3 },
  stanceSec: 0.15,
  peakTailSec: 0.05,
  eventWindowSec: 0.02,
  minSequenceGapFrames: 2,
  strideCrossCheck: 0.25,
  hipWidthCrossCheckDeg: 25,
};

export interface MechanicsInput {
  filled: readonly PoseFrame[];
  smoothed: readonly PoseFrame[];
  realTimes: readonly number[];
  handedness: Handedness;
  phases: PhaseEvents;
  videoWidth: number;
  videoHeight: number;
  view: CameraView;
}

/** Per-frame series behind the metrics, for charts. Null where unavailable. */
export interface MechanicsSeries {
  timeSec: readonly number[];
  pelvisDeg: (number | null)[];
  torsoDeg: (number | null)[];
  separationDeg: (number | null)[];
  separationAbsDeg: (number | null)[];
  pelvisDegPerSec: (number | null)[];
  torsoDegPerSec: (number | null)[];
  armDegPerSec: (number | null)[];
  handSpeedMps: (number | null)[];
}

export interface MechanicsOutput {
  mechanics: MechanicsResult;
  series: MechanicsSeries | null;
  frame: BodyFrame | null;
  /** Clip-level notes (e.g. vertical axes disagree). */
  notes: string[];
}

const MPS_TO_MPH = 2.236936;
const RAD = 180 / Math.PI;

// ——— small helpers ———

function metric(
  value: number | null | undefined,
  confidence: Confidence,
  ...notes: (string | undefined)[]
): Metric {
  if (value == null || !Number.isFinite(value)) {
    return {
      value: null,
      confidence: 'unavailable',
      note: notes.filter(Boolean).join(' ') || undefined,
    };
  }
  const note = notes.filter(Boolean).join(' ');
  return note ? { value, confidence, note } : { value, confidence };
}

const worse = (a: Confidence, b: Confidence): Confidence =>
  a === 'unavailable' || b === 'unavailable'
    ? 'unavailable'
    : a === 'low' || b === 'low'
      ? 'low'
      : 'ok';

/** Linear interpolation of a series at time t; null if a neighbour is missing. */
export function valueAt(
  values: readonly (number | null)[],
  times: readonly number[],
  t: number,
): number | null {
  if (times.length === 0 || t < times[0]! - 1e-9 || t > times.at(-1)! + 1e-9) return null;
  let i = 0;
  while (i < times.length - 1 && times[i + 1]! < t) i++;
  const a = values[i];
  if (i === times.length - 1 || Math.abs(times[i]! - t) < 1e-9) return a ?? null;
  const b = values[i + 1];
  if (a == null || b == null) return Math.abs(times[i + 1]! - t) < 1e-9 ? (b ?? null) : null;
  const k = (t - times[i]!) / (times[i + 1]! - times[i]!);
  return a + (b - a) * k;
}

function meanOf(values: readonly (number | null)[], from: number, to: number): number | null {
  let s = 0;
  let n = 0;
  for (let i = Math.max(0, from); i <= Math.min(values.length - 1, to); i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) {
      s += v;
      n++;
    }
  }
  return n ? s / n : null;
}

/** First index with time ≥ t and last index with time ≤ t2. */
function indexRange(times: readonly number[], t: number, t2: number): [number, number] {
  let a = times.findIndex((x) => x >= t - 1e-9);
  if (a < 0) a = times.length;
  let b = times.length - 1;
  while (b >= 0 && times[b]! > t2 + 1e-9) b--;
  return [a, b];
}

/** Smoothing weight of a frame for the given landmarks: min visibility; interpolated frames 0.1. */
function weights(frames: readonly PoseFrame[], landmarks: readonly number[]): number[] {
  return frames.map((f) => {
    if (!f.worldLandmarks) return 0.05;
    if (f.interpolated) return 0.1;
    const v = Math.min(...landmarks.map((i) => f.worldLandmarks![i]?.visibility ?? 0));
    return Math.max(v, 0.05);
  });
}

/** Smoothed 3D trajectory of a point (value and velocity) from gap-filled frames. */
function smoothPoint(
  frames: readonly PoseFrame[],
  times: readonly number[],
  point: (f: PoseFrame) => Vec3 | null,
  w: readonly number[],
  opts: SmoothOptions,
): { pos: (Vec3 | null)[]; vel: (Vec3 | null)[] } {
  const pts = frames.map(point);
  const [x, y, z] = smoothSeriesMulti(
    (['x', 'y', 'z'] as const).map((c) => pts.map((p) => (p ? p[c] : null))),
    times,
    opts,
    w,
  );
  const pick = (i: number, s: 'value' | 'd1'): Vec3 | null => {
    const a = x![s][i];
    const b = y![s][i];
    const c = z![s][i];
    return a == null || b == null || c == null ? null : v3(a, b, c);
  };
  return {
    pos: pts.map((_, i) => pick(i, 'value')),
    vel: pts.map((_, i) => pick(i, 'd1')),
  };
}

// ——— main ———

export function computeMechanics(
  input: MechanicsInput,
  options: Partial<MetricsOptions> = {},
): MechanicsOutput {
  const o: MetricsOptions = { ...DEFAULT_METRICS_OPTIONS, ...options };
  const { handedness, phases } = input;
  // Every metric here depends on which side is lead and which is back. Frames
  // whose left/right labels couldn't be settled are left out (treated as
  // missing) rather than read with possibly flipped sides, which would turn
  // into huge fake rotations. Confidence is still judged on the original
  // frames, where those frames count as uncertain.
  const drop = (f: PoseFrame): PoseFrame =>
    f.labelsUncertain ? { ...f, landmarks: null, worldLandmarks: null } : f;
  const filled = input.filled.map(drop);
  const smoothed = input.smoothed.map(drop);
  const times = input.realTimes;
  const out = emptyMechanics();
  const notes: string[] = [];
  const dt = frameInterval(times);

  const ev = (name: PhaseName): number | null => {
    const e = phases.events[name];
    return e ? e.timeMs / 1000 : null;
  };
  const review = phases.needsReview ? 'Swing phase times need review.' : undefined;
  const reviewConf: Confidence = phases.needsReview ? 'low' : 'ok';

  // Stance window: stance → load start (or a fixed length if no load start).
  const tStance = ev('stance');
  if (tStance == null) {
    notes.push('No stance found: metrics need a stance to measure from.');
    return { mechanics: out, series: null, frame: null, notes };
  }
  const tLoad = ev('loadStart');
  const stanceEnd = tLoad != null && tLoad > tStance + dt / 2 ? tLoad : tStance + o.stanceSec;
  const [s0, s1] = indexRange(times, tStance, stanceEnd);
  const stanceFrames = filled.slice(s0, s1 + 1).filter((f) => f.worldLandmarks);
  if (stanceFrames.length === 0) {
    notes.push('Athlete not found during the stance.');
    return { mechanics: out, series: null, frame: null, notes };
  }

  const L = (which: 'lead' | 'back', j: Parameters<typeof side>[2]) => side(handedness, which, j);
  const leadHip = L('lead', 'hip');
  const backHip = L('back', 'hip');
  const leadSh = L('lead', 'shoulder');
  const backSh = L('back', 'shoulder');
  const leadElbow = L('lead', 'elbow');
  const leadKnee = L('lead', 'knee');
  const leadAnkle = L('lead', 'ankle');
  const backAnkle = L('back', 'ankle');
  const backKnee = L('back', 'knee');

  const frame = bodyFrame(stanceFrames, leadHip, backHip, o.vertical);
  if (!frame) {
    notes.push('Could not set up the body frame from the stance (hips not found).');
    return { mechanics: out, series: null, frame: null, notes };
  }
  let verticalConf: Confidence = 'ok';
  let verticalNote: string | undefined;
  if (
    frame.verticalDisagreementDeg != null &&
    frame.verticalDisagreementDeg > VERTICAL_DISAGREE_DEG
  ) {
    verticalConf = 'low';
    verticalNote = `Camera and body verticals differ by ${Math.round(frame.verticalDisagreementDeg)}° (camera tilted, or athlete leaning).`;
    notes.push(verticalNote);
  }

  /** Data-quality confidence for landmarks over [t0, t1] seconds. */
  const conf = (landmarks: readonly number[], t0: number, t1: number) => {
    const [a, b] = indexRange(times, t0, t1);
    return windowConfidence(input.filled, landmarks, a, b);
  };
  const confAt = (landmarks: readonly number[], t: number) =>
    conf(landmarks, t - o.eventWindowSec, t + o.eventWindowSec);

  // ——— rotations (§3.1) ———
  const pelvisLms = [leadHip, backHip];
  const torsoLms = [leadSh, backSh];
  const pel = smoothAngle(
    segmentAngles(filled, leadHip, backHip, frame, handedness),
    times,
    o.smoothing,
    weights(filled, pelvisLms),
  );
  const tor = smoothAngle(
    segmentAngles(filled, leadSh, backSh, frame, handedness),
    times,
    o.smoothing,
    weights(filled, torsoLms),
  );
  const pelRef = meanOf(pel.deg, s0, s1);
  const torRef = meanOf(tor.deg, s0, s1);
  const rel = (s: (number | null)[], ref: number | null) =>
    s.map((v) => (v == null || ref == null ? null : v - ref));
  const pelRel = rel(pel.deg, pelRef);
  const torRel = rel(tor.deg, torRef);
  const sep = pelRel.map((p, i) => (p == null || torRel[i] == null ? null : p - torRel[i]!));
  const sepAbs = pel.deg.map((p, i) => (p == null || tor.deg[i] == null ? null : p - tor.deg[i]!));

  const tPlant = ev('footPlant');
  const tContact = ev('contact');
  const tStride = ev('strideStart');
  const tLaunch = ev('launch');
  const need = (name: string) => `Needs the ${name} time.`;

  const atEvent = (
    series: (number | null)[],
    t: number | null,
    lms: readonly number[],
    eventName: string,
    ...extra: (string | undefined)[]
  ): Metric => {
    if (t == null) return metric(null, 'unavailable', need(eventName));
    const c = confAt(lms, t);
    return metric(
      valueAt(series, times, t),
      worse(worse(c.confidence, reviewConf), verticalConf),
      c.note,
      review,
      verticalNote,
      ...extra,
    );
  };

  // 2D hip-width cross-check of pelvis rotation (open-side view only): with the
  // hitter facing the camera, hip width in the image ≈ stance width × cos(rotation).
  let hipNote: string | undefined;
  if (input.view === 'open_side' && tContact != null) {
    const W = input.videoWidth;
    const H = input.videoHeight;
    const width2d = smoothed.map((f) => {
      const a = f.landmarks?.[leadHip];
      const b = f.landmarks?.[backHip];
      return a && b ? Math.hypot((a.x - b.x) * W, (a.y - b.y) * H) : null;
    });
    const w0 = meanOf(width2d, s0, s1);
    const wc = valueAt(width2d, times, tContact);
    const r3 = valueAt(pelRel, times, tContact);
    if (w0 && wc != null && r3 != null && Math.abs(r3) <= 80) {
      const r2 = Math.acos(Math.min(1, wc / w0)) * RAD;
      if (Math.abs(Math.abs(r3) - r2) > o.hipWidthCrossCheckDeg) {
        hipNote = `2D hip width suggests about ${Math.round(r2)}° of rotation, 3D says ${Math.round(Math.abs(r3))}°.`;
      }
    }
  }

  out.pelvisRotation.atFootPlantDeg = atEvent(pelRel, tPlant, pelvisLms, 'foot plant');
  out.pelvisRotation.atContactDeg = atEvent(pelRel, tContact, pelvisLms, 'contact', hipNote);
  if (hipNote && out.pelvisRotation.atContactDeg.confidence === 'ok') {
    out.pelvisRotation.atContactDeg.confidence = 'low';
  }
  out.torsoRotation.atFootPlantDeg = atEvent(torRel, tPlant, torsoLms, 'foot plant');
  out.torsoRotation.atContactDeg = atEvent(torRel, tContact, torsoLms, 'contact');

  // ——— separation (§3.2) ———
  const sepLms = [...pelvisLms, ...torsoLms];
  out.separation.atFootPlantDeg = atEvent(sep, tPlant, sepLms, 'foot plant');
  out.separation.absoluteAtFootPlantDeg = atEvent(sepAbs, tPlant, sepLms, 'foot plant');
  const sepStart = tStride ?? tPlant;
  if (sepStart != null && tContact != null) {
    const c = conf(sepLms, sepStart, tContact);
    const base = worse(worse(c.confidence, reviewConf), verticalConf);
    const peakMetric = (p: Peak | null): [Metric, Metric] => {
      const edge = p?.atWindowEdge ? 'Peak is at the edge of the search window.' : undefined;
      const cc = p?.atWindowEdge ? worse(base, 'low') : base;
      return [
        metric(p?.value, cc, c.note, review, verticalNote, edge),
        metric(p ? p.timeSec * 1000 : null, cc, c.note, review, edge),
      ];
    };
    [out.separation.peakDeg, out.separation.peakTimeMs] = peakMetric(
      findPeak(sep, times, { fromSec: sepStart, toSec: tContact }),
    );
    out.separation.absolutePeakDeg = peakMetric(
      findPeak(sepAbs, times, { fromSec: sepStart, toSec: tContact }),
    )[0];
  } else {
    const n = need(tContact == null ? 'contact' : 'stride start or foot plant');
    out.separation.peakDeg = metric(null, 'unavailable', n);
    out.separation.peakTimeMs = metric(null, 'unavailable', n);
    out.separation.absolutePeakDeg = metric(null, 'unavailable', n);
  }

  // ——— angular velocities (§3.3) ———
  // Arm proxy: 3D angular speed of the lead upper arm, |u × u̇| / |u|².
  const armLms = [leadSh, leadElbow];
  const arm = smoothPoint(
    filled,
    times,
    (f) => {
      const e = world(f, leadElbow);
      const s = world(f, leadSh);
      return e && s ? sub(e, s) : null;
    },
    weights(filled, armLms),
    o.smoothing,
  );
  const armSpeed = arm.pos.map((u, i) => {
    const du = arm.vel[i];
    if (!u || !du) return null;
    const n2 = norm(u) ** 2;
    return n2 > 1e-12 ? (norm(cross(u, du)) / n2) * RAD : null;
  });

  const peakFrom = tPlant;
  const peakTo = tContact != null ? tContact + o.peakTailSec : null;
  const peaks: Record<'pelvis' | 'torso' | 'arm', Peak | null> = {
    pelvis: null,
    torso: null,
    arm: null,
  };
  const velMetrics = (
    key: 'pelvis' | 'torso' | 'arm',
    series: (number | null)[],
    lms: readonly number[],
  ): [Metric, Metric] => {
    if (peakFrom == null || peakTo == null) {
      const n = need(peakFrom == null ? 'foot plant' : 'contact');
      return [metric(null, 'unavailable', n), metric(null, 'unavailable', n)];
    }
    const p = findPeak(series, times, { fromSec: peakFrom, toSec: peakTo });
    peaks[key] = p;
    const c = conf(lms, peakFrom, peakTo);
    const edge = p?.atWindowEdge ? 'Peak is at the edge of the search window.' : undefined;
    const proxy =
      key === 'arm' ? 'Proxy: lead upper-arm segment speed, not true arm speed.' : undefined;
    const cc = worse(
      worse(c.confidence, reviewConf),
      worse(key === 'arm' ? 'ok' : verticalConf, p?.atWindowEdge ? 'low' : 'ok'),
    );
    return [
      metric(p?.value, cc, c.note, review, key === 'arm' ? undefined : verticalNote, edge, proxy),
      metric(p ? p.timeSec * 1000 : null, cc, c.note, review, edge),
    ];
  };
  [out.angularVelocity.pelvisPeakDegPerSec, out.angularVelocity.pelvisPeakTimeMs] = velMetrics(
    'pelvis',
    pel.degPerSec,
    pelvisLms,
  );
  [out.angularVelocity.torsoPeakDegPerSec, out.angularVelocity.torsoPeakTimeMs] = velMetrics(
    'torso',
    tor.degPerSec,
    torsoLms,
  );
  [out.angularVelocity.armPeakDegPerSec, out.angularVelocity.armPeakTimeMs] = velMetrics(
    'arm',
    armSpeed,
    armLms,
  );

  // ——— kinematic sequence (§3.4) ———
  const { pelvis: pp, torso: tp, arm: ap } = peaks;
  const av = out.angularVelocity;
  const seqConf = worse(
    worse(av.pelvisPeakDegPerSec.confidence, av.torsoPeakDegPerSec.confidence),
    av.armPeakDegPerSec.confidence,
  );
  if (pp && tp && ap && seqConf !== 'unavailable') {
    const gapPT = (tp.timeSec - pp.timeSec) * 1000;
    const gapTA = (ap.timeSec - tp.timeSec) * 1000;
    const resolution = o.minSequenceGapFrames * dt * 1000;
    const indeterminate = Math.abs(gapPT) < resolution || Math.abs(gapTA) < resolution;
    const order: SequenceOrder = indeterminate
      ? 'indeterminate'
      : gapPT > 0 && gapTA > 0
        ? 'in_sequence'
        : 'out_of_sequence';
    const resNote = indeterminate
      ? `Peaks are closer than ${o.minSequenceGapFrames} frames (${resolution.toFixed(0)} ms) — too close to order at this frame rate.`
      : undefined;
    out.sequence.order = order;
    out.sequence.gapPelvisTorsoMs = metric(gapPT, seqConf, resNote);
    out.sequence.gapTorsoArmMs = metric(gapTA, seqConf, resNote);
    out.sequence.gainTorsoPelvis = metric(pp.value > 0 ? tp.value / pp.value : null, seqConf);
    out.sequence.gainArmTorso = metric(
      tp.value > 0 ? ap.value / tp.value : null,
      seqConf,
      'Uses the arm proxy.',
    );
  } else {
    const n = 'Needs all three peak speeds.';
    out.sequence.gapPelvisTorsoMs = metric(null, 'unavailable', n);
    out.sequence.gapTorsoArmMs = metric(null, 'unavailable', n);
    out.sequence.gainTorsoPelvis = metric(null, 'unavailable', n);
    out.sequence.gainArmTorso = metric(null, 'unavailable', n);
  }

  // ——— lead knee (§3.5) ———
  const kneeLms = [leadHip, leadKnee, leadAnkle];
  const flexion = smoothed.map((f) => {
    const h = world(f, leadHip);
    const k = world(f, leadKnee);
    const a = world(f, leadAnkle);
    if (!h || !k || !a) return null;
    const ang = angleDeg(sub(h, k), sub(a, k));
    return ang == null ? null : 180 - ang;
  });
  out.leadKnee.flexionAtFootPlantDeg = atEvent(flexion, tPlant, kneeLms, 'foot plant');
  out.leadKnee.flexionAtContactDeg = atEvent(flexion, tContact, kneeLms, 'contact');
  const kfp = out.leadKnee.flexionAtFootPlantDeg;
  const kc = out.leadKnee.flexionAtContactDeg;
  out.leadKnee.changeDeg =
    kfp.value != null && kc.value != null
      ? metric(kc.value - kfp.value, worse(kfp.confidence, kc.confidence), kfp.note ?? kc.note)
      : metric(null, 'unavailable', kfp.note ?? kc.note);

  // ——— stride (§3.6), measured from the back foot ———
  // World coordinates are centred on the hips, which move during the stride,
  // so the lead ankle is measured relative to the back ankle (planted).
  const strideLms = [leadHip, backHip, leadKnee, backKnee, leadAnkle, backAnkle];
  if (tPlant != null) {
    const legs = smoothed.slice(s0, s1 + 1).flatMap((f) => {
      const lh = world(f, leadHip);
      const la = world(f, leadAnkle);
      const bh = world(f, backHip);
      const ba = world(f, backAnkle);
      return lh && la && bh && ba ? [(norm(sub(lh, la)) + norm(sub(bh, ba))) / 2] : [];
    });
    const legLength = legs.length ? legs.reduce((a, b) => a + b, 0) / legs.length : null;
    const sep3 = smoothed.map((f) => {
      const la = world(f, leadAnkle);
      const ba = world(f, backAnkle);
      return la && ba ? projectOut(sub(la, ba), frame.v) : null;
    });
    const comp = (c: 'x' | 'y' | 'z') => sep3.map((p) => (p ? p[c] : null));
    const at = (c: 'x' | 'y' | 'z') => valueAt(comp(c), times, tPlant);
    const st = (c: 'x' | 'y' | 'z') => meanOf(comp(c), s0, s1);
    let stride3: number | null = null;
    const xs = [at('x'), at('y'), at('z'), st('x'), st('y'), st('z')];
    if (legLength && xs.every((x) => x != null)) {
      stride3 = norm(v3(xs[0]! - xs[3]!, xs[1]! - xs[4]!, xs[2]! - xs[5]!)) / legLength;
    }
    // 2D cross-check in image pixels, normalized by the 2D leg length.
    const W = input.videoWidth;
    const H = input.videoHeight;
    const px = (f: PoseFrame, i: number) => {
      const p = f.landmarks?.[i];
      return p ? { x: p.x * W, y: p.y * H } : null;
    };
    const legs2 = smoothed.slice(s0, s1 + 1).flatMap((f) => {
      const [lh, la, bh, ba] = [px(f, leadHip), px(f, leadAnkle), px(f, backHip), px(f, backAnkle)];
      return lh && la && bh && ba
        ? [(Math.hypot(lh.x - la.x, lh.y - la.y) + Math.hypot(bh.x - ba.x, bh.y - ba.y)) / 2]
        : [];
    });
    const leg2 = legs2.length ? legs2.reduce((a, b) => a + b, 0) / legs2.length : null;
    const d2 = (c: 'x' | 'y') =>
      smoothed.map((f) => {
        const la = px(f, leadAnkle);
        const ba = px(f, backAnkle);
        return la && ba ? la[c] - ba[c] : null;
      });
    const dx = d2('x');
    const dy = d2('y');
    const ax = valueAt(dx, times, tPlant);
    const ay = valueAt(dy, times, tPlant);
    const sx = meanOf(dx, s0, s1);
    const sy = meanOf(dy, s0, s1);
    const stride2 =
      leg2 && ax != null && ay != null && sx != null && sy != null
        ? Math.hypot(ax - sx, ay - sy) / leg2
        : null;
    const c = conf(strideLms, tStance, tPlant);
    let crossNote: string | undefined;
    let cc = worse(c.confidence, reviewConf);
    if (stride3 != null && stride2 != null && Math.abs(stride3 - stride2) > o.strideCrossCheck) {
      crossNote = `3D and 2D estimates disagree (${stride3.toFixed(2)} vs ${stride2.toFixed(2)} leg lengths).`;
      cc = worse(cc, 'low');
    }
    out.stride.normalized = metric(stride3, cc, c.note, review, crossNote);
  } else {
    out.stride.normalized = metric(null, 'unavailable', need('foot plant'));
  }

  // ——— head (§3.7), 2D pixels ———
  const HEAD = [LM.nose, LM.left_eye, LM.right_eye, LM.left_ear, LM.right_ear];
  if (tContact != null) {
    const W = input.videoWidth;
    const H = input.videoHeight;
    const head = smoothed.map((f) => {
      if (!f.landmarks) return null;
      let sw = 0;
      let x = 0;
      let y = 0;
      for (const i of HEAD) {
        const p = f.landmarks[i]!;
        const w = Math.max(p.visibility, 0.01);
        sw += w;
        x += w * p.x * W;
        y += w * p.y * H;
      }
      return { x: x / sw, y: y / sw };
    });
    const hx = head.map((p) => (p ? p.x : null));
    const hy = head.map((p) => (p ? p.y : null));
    const body = smoothed.map((f) => {
      const l = f.landmarks;
      if (!l) return null;
      const ax = ((l[LM.left_ankle]!.x + l[LM.right_ankle]!.x) / 2) * W;
      const ay = ((l[LM.left_ankle]!.y + l[LM.right_ankle]!.y) / 2) * H;
      return Math.hypot(l[LM.nose]!.x * W - ax, l[LM.nose]!.y * H - ay);
    });
    const bodyPx = meanOf(body, s0, s1);
    // "Toward the pitcher" in the image: back hip → lead hip at stance.
    const towardPx = meanOf(
      smoothed.map((f) => {
        const a = f.landmarks?.[leadHip];
        const b = f.landmarks?.[backHip];
        return a && b ? (a.x - b.x) * W : null;
      }),
      s0,
      s1,
    );
    const sx = meanOf(hx, s0, s1);
    const sy = meanOf(hy, s0, s1);
    const cx = valueAt(hx, times, tContact);
    const cy = valueAt(hy, times, tContact);
    const c = conf([...HEAD, LM.left_ankle, LM.right_ankle], tStance, tContact);
    const cc = worse(c.confidence, reviewConf);
    if (bodyPx && sx != null && sy != null && cx != null && cy != null) {
      const ddx = cx - sx;
      const ddy = cy - sy;
      const dir = towardPx != null && towardPx < 0 ? -1 : 1;
      out.head.displacementNorm = metric(Math.hypot(ddx, ddy) / bodyPx, cc, c.note, review);
      out.head.horizontalNorm = metric((dir * ddx) / bodyPx, cc, c.note, review);
      out.head.verticalNorm = metric(ddy / bodyPx, cc, c.note, review);
    } else {
      const n = 'Head or feet not found at stance or contact.';
      out.head.displacementNorm = metric(null, 'unavailable', n);
      out.head.horizontalNorm = metric(null, 'unavailable', n);
      out.head.verticalNorm = metric(null, 'unavailable', n);
    }
  } else {
    const n = need('contact');
    out.head.displacementNorm = metric(null, 'unavailable', n);
    out.head.horizontalNorm = metric(null, 'unavailable', n);
    out.head.verticalNorm = metric(null, 'unavailable', n);
  }

  // ——— hands (§3.8), proxy ———
  const handLms = [LM.left_wrist, LM.right_wrist];
  const hands = smoothPoint(
    filled,
    times,
    (f) => {
      const a = world(f, LM.left_wrist);
      const b = world(f, LM.right_wrist);
      return a && b ? v3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2) : null;
    },
    weights(filled, handLms),
    o.smoothing,
  );
  const handSpeed = hands.vel.map((v) => (v ? norm(v) : null));
  const handFrom = tLaunch ?? tPlant;
  if (handFrom != null && peakTo != null) {
    const p = findPeak(handSpeed, times, { fromSec: handFrom, toSec: peakTo });
    const c = conf(handLms, handFrom, peakTo);
    const cc = worse(worse(c.confidence, reviewConf), p?.atWindowEdge ? 'low' : 'ok');
    const proxy = 'Proxy: hands relative to the hips, model-scaled; wrists blur near contact.';
    out.hands.peakSpeedMps = metric(p?.value, cc, c.note, review, proxy);
    out.hands.peakSpeedMph = metric(p ? p.value * MPS_TO_MPH : null, cc, c.note, review, proxy);
  } else {
    const n = need(handFrom == null ? 'launch or foot plant' : 'contact');
    out.hands.peakSpeedMps = metric(null, 'unavailable', n);
    out.hands.peakSpeedMph = metric(null, 'unavailable', n);
  }

  return {
    mechanics: out,
    frame,
    notes,
    series: {
      timeSec: times,
      pelvisDeg: pelRel,
      torsoDeg: torRel,
      separationDeg: sep,
      separationAbsDeg: sepAbs,
      pelvisDegPerSec: pel.degPerSec,
      torsoDegPerSec: tor.degPerSec,
      armDegPerSec: armSpeed,
      handSpeedMps: handSpeed,
    },
  };
}
