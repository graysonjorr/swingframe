/**
 * The swing data model: one swing = one pass through the hitting chain
 *   PITCH → DECISION & TIMING → MECHANICS → BAT → CONTACT → OUTCOME
 * (CHAIN_MODEL.md §1). Only MECHANICS is computed from video; every other
 * layer is optional coach-entered context, and missing context is normal.
 *
 * Additions to CHAIN_MODEL.md §1.1 (approved 2026-12-12):
 *  - Player entity.
 *  - video.fileFps / video.timeScale: slo-mo clips are often exported with the
 *    slow-down baked in, so video time ≠ real time.
 *  - analysis: everything needed to reproduce or re-run the analysis.
 *  - phases: detected/adjusted events with their source.
 *  - quality: the CHAIN_MODEL.md §5 quality object, stored with the swing.
 *  - Every metric carries a confidence label (never hide uncertainty).
 *
 * All times stored in a record are REAL time in milliseconds from the start
 * of the clip (video time × timeScale × 1000).
 */

export const SCHEMA_VERSION = 1;

export type Handedness = 'R' | 'L';
/** How a player bats; 'S' = switch hitter (each swing still records R or L). */
export type Bats = Handedness | 'S';
export type CameraView = 'open_side' | 'behind' | 'front' | 'other';
export type DrillType = 'tee' | 'front_toss' | 'bp' | 'machine' | 'live' | 'game';
export type PitchType = 'FB' | 'CH' | 'CB' | 'SL' | 'other' | 'unknown';
export type TimingTag = 'early' | 'on_time' | 'late' | 'unknown';
export type ContactResult = 'miss' | 'foul' | 'weak' | 'solid' | 'barreled' | 'unknown';
export type VerticalMethod = 'camera' | 'trunk';

export const CAMERA_VIEWS: readonly CameraView[] = ['open_side', 'behind', 'front', 'other'];
export const DRILL_TYPES: readonly DrillType[] = [
  'tee',
  'front_toss',
  'bp',
  'machine',
  'live',
  'game',
];
export const PITCH_TYPES: readonly PitchType[] = ['FB', 'CH', 'CB', 'SL', 'other', 'unknown'];
export const TIMING_TAGS: readonly TimingTag[] = ['early', 'on_time', 'late', 'unknown'];
export const CONTACT_RESULTS: readonly ContactResult[] = [
  'miss',
  'foul',
  'weak',
  'solid',
  'barreled',
  'unknown',
];
/** Strike-zone grid (catcher's view): 1–9 in the zone, 11–14 out-of-zone quadrants. */
export const ZONES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14];

export interface Player {
  id: string;
  name: string;
  bats: Bats;
  createdAt: string;
  schemaVersion: number;
  notes?: string;
}

/**
 * A computed number plus how much to trust it.
 *  - 'ok': inputs were good.
 *  - 'low': computed, but from low-visibility, interpolated or otherwise
 *    doubtful inputs — show it, visibly marked.
 *  - 'unavailable': could not be computed (value is null).
 */
export type Confidence = 'ok' | 'low' | 'unavailable';
export interface Metric {
  value: number | null;
  confidence: Confidence;
  /** Short reason, shown to the user when confidence isn't 'ok'. */
  note?: string;
}

/** Kinematic-sequence verdict; 'indeterminate' when peaks are closer than the timing resolution. */
export type SequenceOrder = 'in_sequence' | 'out_of_sequence' | 'indeterminate';

/** CHAIN_MODEL.md §3. Filled in by src/metrics; every value nullable. */
export interface MechanicsResult {
  pelvisRotation: { atFootPlantDeg: Metric; atContactDeg: Metric };
  torsoRotation: { atFootPlantDeg: Metric; atContactDeg: Metric };
  separation: {
    /** Change from stance (CHAIN_MODEL.md §3.2): peak in stride start → contact. */
    peakDeg: Metric;
    peakTimeMs: Metric;
    atFootPlantDeg: Metric;
    /** Absolute hip-line vs shoulder-line angle, comparable with published X-factor values. */
    absolutePeakDeg: Metric;
    absoluteAtFootPlantDeg: Metric;
  };
  angularVelocity: {
    pelvisPeakDegPerSec: Metric;
    pelvisPeakTimeMs: Metric;
    torsoPeakDegPerSec: Metric;
    torsoPeakTimeMs: Metric;
    /** Proxy: 3D angular speed of the lead upper arm segment. */
    armPeakDegPerSec: Metric;
    armPeakTimeMs: Metric;
  };
  sequence: {
    order: SequenceOrder | null;
    gapPelvisTorsoMs: Metric;
    gapTorsoArmMs: Metric;
    gainTorsoPelvis: Metric;
    gainArmTorso: Metric;
  };
  leadKnee: { flexionAtFootPlantDeg: Metric; flexionAtContactDeg: Metric; changeDeg: Metric };
  /** Stride as a multiple of leg length (no absolute scale is trusted). */
  stride: { normalized: Metric };
  /** Head movement stance → contact as a fraction of body height (2D image). */
  head: { displacementNorm: Metric; horizontalNorm: Metric; verticalNorm: Metric };
  /** Proxy: hands relative to the pelvis; model-scaled metres. */
  hands: { peakSpeedMps: Metric; peakSpeedMph: Metric };
}

export type PhaseName =
  'stance' | 'loadStart' | 'strideStart' | 'footPlant' | 'launch' | 'contact' | 'followThrough';
export const PHASE_ORDER: readonly PhaseName[] = [
  'stance',
  'loadStart',
  'strideStart',
  'footPlant',
  'launch',
  'contact',
  'followThrough',
];

export interface PhaseEvent {
  /** Real time, ms from clip start. */
  timeMs: number;
  source: 'auto' | 'user';
}

export interface PhaseEvents {
  events: Record<PhaseName, PhaseEvent | null>;
  /** True when auto-detected events were out of order or missing; never guessed. */
  needsReview: boolean;
}

export interface QualityItem {
  id: string;
  level: 'warn' | 'info';
  message: string;
  value: number;
}

/** CHAIN_MODEL.md §5. */
export interface SwingQuality {
  fpsOk: boolean;
  subjectSizeOk: boolean;
  /** Mean visibility of key joints in the foot plant → contact window (null until phases exist). */
  meanVisibility: number | null;
  gapsInCriticalWindow: number;
  overall: 'good' | 'fair' | 'poor';
  items: QualityItem[];
}

/** What produced this record — enough to reproduce it or re-run it with new formulas. */
export interface AnalysisProvenance {
  appVersion: string;
  /** Bumped whenever a metric formula changes. */
  metricsVersion: number;
  analyzedAt: string;
  model: 'lite' | 'full' | 'heavy';
  delegate: 'GPU' | 'CPU';
  /** Frames sampled per second of VIDEO time. */
  sampleFps: number;
  signal: { maxGapSec: number; windowSec: number; order: number };
  vertical: VerticalMethod;
  athleteSeed: { frameIndex: number; candidateIndex: number; source: 'auto' | 'user' } | null;
}

export interface SwingRecord {
  id: string;
  playerId: string;
  createdAt: string;
  schemaVersion: number;

  video: {
    /** True capture frame rate (real frames per real second). */
    fps: number;
    fpsSource: 'detected' | 'user';
    /** Frame rate of the file as it plays back; differs from fps for baked-in slo-mo. */
    fileFps: number | null;
    /** Real seconds per second of video time (1 = normal; 0.125 = 240 fps played at 30). */
    timeScale: number;
    /** Real-time duration. */
    durationMs: number;
    width: number;
    height: number;
    view: CameraView;
    batterHandedness: Handedness;
  };

  analysis: AnalysisProvenance;
  phases: PhaseEvents;
  quality: SwingQuality;

  // LAYER 1 — PITCH (context)
  pitch: {
    drillType?: DrillType;
    pitchType?: PitchType;
    speedMph?: number;
    zone?: number;
  };
  // LAYER 2 — DECISION & TIMING (coach-tagged in v1)
  timing: { tag: TimingTag };
  // LAYER 3 — MECHANICS (computed from video)
  mechanics: MechanicsResult;
  // LAYER 4 — BAT (reserved for future bat tracking; empty in v1)
  bat: {
    batSpeedMph?: number;
    attackAngleDeg?: number;
    source?: 'sensor' | 'video_model' | 'manual';
  };
  // LAYER 5 — CONTACT
  contact: {
    result: ContactResult;
    exitVeloMph?: number;
    launchAngleDeg?: number;
    source?: 'radar' | 'hittrax' | 'coach_tag' | 'other';
  };
  // LAYER 6 — OUTCOME (optional)
  outcome?: { description?: string };
  notes?: string;
}
