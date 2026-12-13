/**
 * How metrics are shown: labels, units, rounding, and confidence. Pure, so
 * the wording is tested; METRICS.md defines what each value means.
 */
import type { Confidence, MechanicsResult, Metric, SequenceOrder } from '../model/types';

export type Unit = 'deg' | 'degps' | 'ms' | 'ratio' | 'leg' | 'pct' | 'mph' | 'mps';

const UNIT_TEXT: Record<Unit, string> = {
  deg: '°',
  degps: '°/s',
  ms: ' ms',
  ratio: '×',
  leg: '× leg',
  pct: '%',
  mph: ' mph',
  mps: ' m/s',
};

/** A number with a real minus sign and the unit; '–' when missing. */
export function formatNumber(value: number | null | undefined, unit: Unit, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '–';
  const v = unit === 'pct' ? value * 100 : value;
  const text = Math.abs(v).toFixed(digits);
  const sign = v < 0 && Number(text) !== 0 ? '−' : '';
  return `${sign}${text}${UNIT_TEXT[unit]}`;
}

/** A time from clip start shown relative to contact: "45 ms before contact". */
export function formatRelativeToContact(timeMs: number | null, contactMs: number | null): string {
  if (timeMs == null) return '–';
  if (contactMs == null) return `${(timeMs / 1000).toFixed(3)} s`;
  const d = Math.round(timeMs - contactMs);
  if (d === 0) return 'at contact';
  const size = Math.abs(d) >= 1000 ? `${(Math.abs(d) / 1000).toFixed(2)} s` : `${Math.abs(d)} ms`;
  return `${size} ${d < 0 ? 'before' : 'after'} contact`;
}

export const SEQUENCE_TEXT: Record<SequenceOrder, string> = {
  in_sequence: 'In sequence',
  out_of_sequence: 'Out of sequence',
  indeterminate: 'Too close to call',
};

export interface MetricSpec {
  label: string;
  get: (m: MechanicsResult) => Metric;
  unit: Unit;
  digits?: number;
  /** Shown as a time relative to contact instead of a plain number. */
  time?: boolean;
}

export interface MetricGroup {
  title: string;
  /** One line on what the group measures. */
  about: string;
  items: MetricSpec[];
}

export interface Shown {
  text: string;
  confidence: Confidence;
  note?: string;
}

export function showMetric(spec: MetricSpec, m: MechanicsResult, contactMs: number | null): Shown {
  const metric = spec.get(m);
  const text = spec.time
    ? formatRelativeToContact(metric.value, contactMs)
    : formatNumber(metric.value, spec.unit, spec.digits);
  return {
    text: metric.value == null ? '–' : text,
    confidence: metric.value == null ? 'unavailable' : metric.confidence,
    note: metric.note,
  };
}

/** Sequence order with the confidence of its timing gaps (the order is only as good as they are). */
export function showSequence(m: MechanicsResult): Shown {
  const order = m.sequence.order;
  const gaps = [m.sequence.gapPelvisTorsoMs, m.sequence.gapTorsoArmMs];
  const confidence: Confidence =
    order == null
      ? 'unavailable'
      : gaps.some((g) => g.confidence !== 'ok') || order === 'indeterminate'
        ? 'low'
        : 'ok';
  return {
    text: order ? SEQUENCE_TEXT[order] : '–',
    confidence,
    note: gaps.find((g) => g.note)?.note,
  };
}

/** The headline tiles; `short` labels the same value in the history list. */
export const HEADLINE: (MetricSpec & { sub: string; short: string })[] = [
  {
    label: 'Hip–shoulder separation',
    short: 'Separation',
    get: (m) => m.separation.peakDeg,
    unit: 'deg',
    sub: 'Peak, stride to contact',
  },
  {
    label: 'Pelvis speed',
    short: 'Pelvis',
    get: (m) => m.angularVelocity.pelvisPeakDegPerSec,
    unit: 'degps',
    sub: 'Peak turning speed',
  },
  {
    label: 'Torso speed',
    short: 'Torso',
    get: (m) => m.angularVelocity.torsoPeakDegPerSec,
    unit: 'degps',
    sub: 'Peak turning speed',
  },
  {
    label: 'Stride',
    short: 'Stride',
    get: (m) => m.stride.normalized,
    unit: 'leg',
    digits: 2,
    sub: 'Length in leg lengths',
  },
  {
    label: 'Hand speed',
    short: 'Hands',
    get: (m) => m.hands.peakSpeedMph,
    unit: 'mph',
    digits: 1,
    sub: 'Peak, relative to the hips',
  },
];

export const ALL_METRICS: MetricGroup[] = [
  {
    title: 'Rotation',
    about: 'How far each segment has turned toward the pitcher since the stance.',
    items: [
      { label: 'Pelvis at foot plant', get: (m) => m.pelvisRotation.atFootPlantDeg, unit: 'deg' },
      { label: 'Pelvis at contact', get: (m) => m.pelvisRotation.atContactDeg, unit: 'deg' },
      { label: 'Torso at foot plant', get: (m) => m.torsoRotation.atFootPlantDeg, unit: 'deg' },
      { label: 'Torso at contact', get: (m) => m.torsoRotation.atContactDeg, unit: 'deg' },
    ],
  },
  {
    title: 'Hip–shoulder separation',
    about:
      'Hips turned ahead of the shoulders. “Absolute” compares with published X-factor values.',
    items: [
      { label: 'Peak', get: (m) => m.separation.peakDeg, unit: 'deg' },
      { label: 'Peak time', get: (m) => m.separation.peakTimeMs, unit: 'ms', time: true },
      { label: 'At foot plant', get: (m) => m.separation.atFootPlantDeg, unit: 'deg' },
      { label: 'Absolute peak', get: (m) => m.separation.absolutePeakDeg, unit: 'deg' },
      {
        label: 'Absolute at foot plant',
        get: (m) => m.separation.absoluteAtFootPlantDeg,
        unit: 'deg',
      },
    ],
  },
  {
    title: 'Turning speed',
    about: 'Peak angular velocity of each segment. The arm is a proxy (lead upper arm).',
    items: [
      { label: 'Pelvis peak', get: (m) => m.angularVelocity.pelvisPeakDegPerSec, unit: 'degps' },
      {
        label: 'Pelvis peak time',
        get: (m) => m.angularVelocity.pelvisPeakTimeMs,
        unit: 'ms',
        time: true,
      },
      { label: 'Torso peak', get: (m) => m.angularVelocity.torsoPeakDegPerSec, unit: 'degps' },
      {
        label: 'Torso peak time',
        get: (m) => m.angularVelocity.torsoPeakTimeMs,
        unit: 'ms',
        time: true,
      },
      { label: 'Arm peak', get: (m) => m.angularVelocity.armPeakDegPerSec, unit: 'degps' },
      {
        label: 'Arm peak time',
        get: (m) => m.angularVelocity.armPeakTimeMs,
        unit: 'ms',
        time: true,
      },
    ],
  },
  {
    title: 'Kinematic sequence',
    about: 'Pelvis, then torso, then arm should each peak in turn, each faster than the last.',
    items: [
      { label: 'Pelvis → torso gap', get: (m) => m.sequence.gapPelvisTorsoMs, unit: 'ms' },
      { label: 'Torso → arm gap', get: (m) => m.sequence.gapTorsoArmMs, unit: 'ms' },
      {
        label: 'Torso ÷ pelvis speed',
        get: (m) => m.sequence.gainTorsoPelvis,
        unit: 'ratio',
        digits: 2,
      },
      { label: 'Arm ÷ torso speed', get: (m) => m.sequence.gainArmTorso, unit: 'ratio', digits: 2 },
    ],
  },
  {
    title: 'Lead leg',
    about: 'Lead knee bend (0° = straight). A firming front leg straightens toward contact.',
    items: [
      { label: 'Knee at foot plant', get: (m) => m.leadKnee.flexionAtFootPlantDeg, unit: 'deg' },
      { label: 'Knee at contact', get: (m) => m.leadKnee.flexionAtContactDeg, unit: 'deg' },
      { label: 'Change, foot plant → contact', get: (m) => m.leadKnee.changeDeg, unit: 'deg' },
      { label: 'Stride length', get: (m) => m.stride.normalized, unit: 'leg', digits: 2 },
    ],
  },
  {
    title: 'Head',
    about:
      'Head movement from stance to contact, as a share of body height (from the video image).',
    items: [
      { label: 'Total', get: (m) => m.head.displacementNorm, unit: 'pct', digits: 1 },
      { label: 'Toward the pitcher', get: (m) => m.head.horizontalNorm, unit: 'pct', digits: 1 },
      { label: 'Down', get: (m) => m.head.verticalNorm, unit: 'pct', digits: 1 },
    ],
  },
  {
    title: 'Hands',
    about: 'Peak hand speed relative to the hips. A proxy: wrists blur near contact.',
    items: [
      { label: 'Peak', get: (m) => m.hands.peakSpeedMph, unit: 'mph', digits: 1 },
      { label: 'Peak', get: (m) => m.hands.peakSpeedMps, unit: 'mps', digits: 1 },
    ],
  },
];

/** The stored data-quality grade, as shown to people. */
export const QUALITY_TEXT: Record<'good' | 'fair' | 'poor', string> = {
  good: 'Good data',
  fair: 'Fair data',
  poor: 'Poor data',
};
