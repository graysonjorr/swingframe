import { SCHEMA_VERSION, PHASE_ORDER } from './types';
import type {
  AnalysisProvenance,
  Bats,
  MechanicsResult,
  Metric,
  PhaseEvents,
  Player,
  SwingQuality,
  SwingRecord,
} from './types';

/** Bumped whenever a metric formula changes (stored in each record's provenance). */
export const METRICS_VERSION = 1;

/** Random UUID; falls back to getRandomValues where randomUUID is missing (older iOS). */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function newPlayer(name: string, bats: Bats, now = new Date()): Player {
  return {
    id: newId(),
    name: name.trim(),
    bats,
    createdAt: now.toISOString(),
    schemaVersion: SCHEMA_VERSION,
  };
}

export const unavailable = (note?: string): Metric =>
  note
    ? { value: null, confidence: 'unavailable', note }
    : { value: null, confidence: 'unavailable' };

/** A MechanicsResult with every metric unavailable (before/without computation). */
export function emptyMechanics(): MechanicsResult {
  const u = () => unavailable();
  return {
    pelvisRotation: { atFootPlantDeg: u(), atContactDeg: u() },
    torsoRotation: { atFootPlantDeg: u(), atContactDeg: u() },
    separation: {
      peakDeg: u(),
      peakTimeMs: u(),
      atFootPlantDeg: u(),
      absolutePeakDeg: u(),
      absoluteAtFootPlantDeg: u(),
    },
    angularVelocity: {
      pelvisPeakDegPerSec: u(),
      pelvisPeakTimeMs: u(),
      torsoPeakDegPerSec: u(),
      torsoPeakTimeMs: u(),
      armPeakDegPerSec: u(),
      armPeakTimeMs: u(),
    },
    sequence: {
      order: null,
      gapPelvisTorsoMs: u(),
      gapTorsoArmMs: u(),
      gainTorsoPelvis: u(),
      gainArmTorso: u(),
    },
    leadKnee: { flexionAtFootPlantDeg: u(), flexionAtContactDeg: u(), changeDeg: u() },
    stride: { normalized: u() },
    head: { displacementNorm: u(), horizontalNorm: u(), verticalNorm: u() },
    hands: { peakSpeedMps: u(), peakSpeedMph: u() },
  };
}

export function emptyPhases(): PhaseEvents {
  return {
    events: Object.fromEntries(PHASE_ORDER.map((p) => [p, null])) as PhaseEvents['events'],
    needsReview: false,
  };
}

export function emptyQuality(): SwingQuality {
  return {
    fpsOk: false,
    subjectSizeOk: false,
    meanVisibility: null,
    gapsInCriticalWindow: 0,
    overall: 'poor',
    items: [],
  };
}

export interface NewSwingInput {
  playerId: string;
  video: SwingRecord['video'];
  analysis: AnalysisProvenance;
  now?: Date;
}

/** A new swing record: context layers empty, mechanics/phases/quality to be filled by analysis. */
export function newSwingRecord({
  playerId,
  video,
  analysis,
  now = new Date(),
}: NewSwingInput): SwingRecord {
  return {
    id: newId(),
    playerId,
    createdAt: now.toISOString(),
    schemaVersion: SCHEMA_VERSION,
    video,
    analysis,
    phases: emptyPhases(),
    quality: emptyQuality(),
    pitch: {},
    timing: { tag: 'unknown' },
    mechanics: emptyMechanics(),
    bat: {},
    contact: { result: 'unknown' },
  };
}
