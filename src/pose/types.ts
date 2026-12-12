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

/** Pose estimate for one sampled video frame. */
export interface PoseFrame {
  /** Index into the sampled frame sequence (0-based). */
  index: number;
  /** Video time (seconds) the frame was sampled at. */
  timeSec: number;
  /** 33 BlazePose landmarks, or null if no pose was detected in this frame. */
  landmarks: NormalizedPoint[] | null;
  worldLandmarks: WorldPoint[] | null;
}

export interface PoseTrack {
  /** Sampling rate used during analysis (frames per second of video time). */
  fps: number;
  frames: PoseFrame[];
  /** Source video dimensions in pixels. */
  videoWidth: number;
  videoHeight: number;
  model: string;
  delegate: string;
}
