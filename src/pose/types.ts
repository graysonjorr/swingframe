import type { SwingGuess } from '../phases/window';
import type { Gap } from '../signal/gaps';

/** A 2D landmark in normalized image coordinates (x, y in [0, 1], origin top-left). */
export interface NormalizedPoint {
  x: number;
  y: number;
  /** Relative depth; smaller = closer to camera. Roughly same scale as x. */
  z: number;
  /** Model's estimate (0–1) that the landmark is visible (not occluded). */
  visibility: number;
}

/** A 3D landmark in metres, origin at the hip midpoint ("world" coordinates). */
export interface WorldPoint {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

/** One person MediaPipe detected in a frame. */
export interface PoseCandidate {
  /** 33 BlazePose landmarks in normalized image coordinates. */
  landmarks: NormalizedPoint[];
  worldLandmarks: WorldPoint[];
}

/** Everything detected in one sampled frame, before choosing the athlete. */
export interface RawPoseFrame {
  /** Index into the sampled frame sequence (0-based). */
  index: number;
  /** Video time (seconds) the frame was sampled at. */
  timeSec: number;
  /** Every person detected (up to the landmarker's numPoses), in MediaPipe's order. */
  candidates: PoseCandidate[];
  /**
   * How much the picture changed since the previous sampled frame (mean grey
   * level change, 0–255; see src/video/repeats.ts). Null for the first frame
   * or if pixels couldn't be read.
   */
  pictureChange?: number | null;
}

/** The tracked athlete's pose in one sampled frame. */
export interface PoseFrame {
  index: number;
  timeSec: number;
  /** The athlete's 33 landmarks, or null if the athlete wasn't found in this frame. */
  landmarks: NormalizedPoint[] | null;
  worldLandmarks: WorldPoint[] | null;
  /** Which entry of RawPoseFrame.candidates is the athlete; -1 if not found. */
  candidateIndex: number;
  /** True if this frame's pose was interpolated across a short gap, not detected. */
  interpolated?: boolean;
  /**
   * True if the model switched which side it calls left/right here and it
   * couldn't be settled as a brief glitch (src/signal/swaps.ts).
   */
  labelsUncertain?: boolean;
}

/** The (frame, person) the athlete track is grown from. */
export interface AthleteSeed {
  frameIndex: number;
  candidateIndex: number;
  /** 'auto' = chosen by candidateScore; 'user' = tapped by the user. */
  source: 'auto' | 'user';
}

export interface PoseTrack {
  /** Sampling rate used during analysis (frames per second of video time). */
  fps: number;
  /** All detected people per frame — kept so re-selecting the athlete needs no re-analysis. */
  rawFrames: RawPoseFrame[];
  /** The athlete only, one entry per raw frame, as detected. */
  frames: PoseFrame[];
  /** `frames` after swap fixing, short-gap filling and smoothing (src/signal). */
  smoothed: PoseFrame[];
  /** `frames` after swap fixing and short-gap filling, NOT smoothed — angle metrics start here. */
  filled: PoseFrame[];
  /** Real seconds per video second: 1 normally, e.g. 0.125 for 240 fps slo-mo exported at 30 fps. */
  timeScale: number;
  /** Real-time seconds of each frame (timeSec × timeScale). */
  realTimes: number[];
  /** Frames where a brief left/right label glitch was corrected. */
  swappedFrames: number;
  /** Frames where the left/right labels switched and couldn't be settled. */
  uncertainLabelFrames: number;
  /** Runs of frames without the athlete, and whether each was filled. */
  gaps: Gap[];
  /** null if nobody was detected anywhere in the clip. */
  seed: AthleteSeed | null;
  /** Frame rate read from the file's header; null if it couldn't be read (e.g. WebM). */
  fileFps: number | null;
  /** Whether the sampling rate came from the file or was typed by the user. */
  fpsSource: 'detected' | 'user';
  /** Slowest and fastest frame rates, if the file's frame rate varies (screen recordings). */
  variableFps: { min: number; max: number } | null;
  /** Where the swing is and a first handedness guess (src/phases/window.ts); null if no swing found. */
  swing: SwingGuess | null;
  /** Source video dimensions in pixels. */
  videoWidth: number;
  videoHeight: number;
  model: string;
  delegate: string;
}
