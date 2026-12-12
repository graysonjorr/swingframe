import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';

export type PoseModel = 'lite' | 'full' | 'heavy';
export type DelegatePreference = 'auto' | 'CPU';

export interface LoadedLandmarker {
  landmarker: PoseLandmarker;
  model: PoseModel;
  /** The delegate actually in use (GPU may have fallen back to CPU). */
  delegate: 'GPU' | 'CPU';
}

// Assets are served from our own origin (see scripts/setup-assets.mjs).
const assetUrl = (path: string): string =>
  new URL(`${import.meta.env.BASE_URL}mediapipe/${path}`, window.location.href).href;

let filesetPromise: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;

/**
 * Create a PoseLandmarker in VIDEO mode. With 'auto' we try the GPU (WebGL)
 * delegate first and fall back to CPU (WASM/XNNPACK) if it fails — WebGL
 * support varies, notably on iOS Safari.
 */
/**
 * How many people to detect per frame. More than one, so the athlete can be
 * picked out of a scene with coaches, catchers or bystanders (see athlete.ts).
 */
export const MAX_POSES = 3;

export async function createPoseLandmarker(
  model: PoseModel,
  delegatePref: DelegatePreference = 'auto',
): Promise<LoadedLandmarker> {
  filesetPromise ??= FilesetResolver.forVisionTasks(assetUrl('wasm'));
  const fileset = await filesetPromise;

  const make = (delegate: 'GPU' | 'CPU') =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: assetUrl(`models/pose_landmarker_${model}.task`), delegate },
      runningMode: 'VIDEO',
      numPoses: MAX_POSES,
      outputSegmentationMasks: false,
    });

  if (delegatePref === 'auto') {
    try {
      return { landmarker: await make('GPU'), model, delegate: 'GPU' };
    } catch (err) {
      console.warn('GPU delegate unavailable, falling back to CPU:', err);
    }
  }
  return { landmarker: await make('CPU'), model, delegate: 'CPU' };
}
