import { analyzeVideo } from '../pose/analyze';
import { createPoseLandmarker } from '../pose/landmarker';
import type { DelegatePreference, LoadedLandmarker, PoseModel } from '../pose/landmarker';
import type { PoseTrack } from '../pose/types';
import { Player } from './player';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

/** Above this many frames, warn that analysis will take a while. */
const LARGE_JOB_FRAMES = 1500;

export function startApp(): void {
  const fileInput = $<HTMLInputElement>('file-input');
  const fileName = $('file-name');
  const modelSelect = $<HTMLSelectElement>('model-select');
  const delegateSelect = $<HTMLSelectElement>('delegate-select');
  const fpsInput = $<HTMLInputElement>('fps-input');
  const analyzeButton = $<HTMLButtonElement>('analyze-button');
  const cancelButton = $<HTMLButtonElement>('cancel-button');
  const progress = $('progress');
  const progressBar = $<HTMLProgressElement>('progress-bar');
  const status = $('status');
  const playerSection = $('player-section');
  const video = $<HTMLVideoElement>('video');

  const player = new Player({
    stage: $('stage'),
    video,
    canvas: $<HTMLCanvasElement>('overlay'),
    scrub: $<HTMLInputElement>('scrub'),
    playPause: $<HTMLButtonElement>('play-pause'),
    prev: $<HTMLButtonElement>('prev-frame'),
    next: $<HTMLButtonElement>('next-frame'),
    speed: $<HTMLSelectElement>('speed-select'),
    readout: $('frame-readout'),
    skeletonToggle: $<HTMLInputElement>('skeleton-toggle'),
  });

  let objectUrl: string | null = null;
  let loaded: (LoadedLandmarker & { pref: DelegatePreference }) | null = null;
  let abort: AbortController | null = null;

  const setStatus = (text: string, isError = false) => {
    status.textContent = text;
    status.classList.toggle('error', isError);
  };

  const setBusy = (busy: boolean) => {
    analyzeButton.disabled = busy || !objectUrl;
    fileInput.disabled = busy;
    modelSelect.disabled = busy;
    delegateSelect.disabled = busy;
    fpsInput.disabled = busy;
    cancelButton.hidden = !busy;
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    // A local blob: URL — the video stays on this device.
    objectUrl = URL.createObjectURL(file);
    player.setTrack(null);
    video.src = objectUrl;
    fileName.textContent = file.name;
    playerSection.hidden = false;
    setStatus('Loading video…');
    analyzeButton.disabled = true;
  });

  // 'loadedmetadata', not 'loadeddata': iOS Safari doesn't buffer frames until
  // playback or a seek, so 'loadeddata' may never fire there.
  video.addEventListener('loadedmetadata', () => {
    if (!objectUrl) return;
    analyzeButton.disabled = false;
    setStatus(
      `Ready · ${video.duration.toFixed(2)} s · ${video.videoWidth}×${video.videoHeight}. Tap “Analyze swing”.`,
    );
  });

  video.addEventListener('error', () => {
    if (!objectUrl) return;
    setStatus(
      'This browser can’t play that video file. Try exporting it as MP4 (H.264), or use another browser.',
      true,
    );
  });

  async function getLandmarker(model: PoseModel, pref: DelegatePreference) {
    if (loaded && loaded.model === model && loaded.pref === pref) return loaded;
    loaded?.landmarker.close();
    loaded = null;
    setStatus(`Loading ${model} pose model…`);
    loaded = { ...(await createPoseLandmarker(model, pref)), pref };
    return loaded;
  }

  analyzeButton.addEventListener('click', async () => {
    const fps = Number(fpsInput.value);
    if (!Number.isFinite(fps) || fps < 1 || fps > 480) {
      setStatus('Sample rate must be between 1 and 480 fps.', true);
      return;
    }
    abort = new AbortController();
    setBusy(true);
    progress.hidden = false;
    progressBar.value = 0;
    player.setTrack(null);

    try {
      const lm = await getLandmarker(
        modelSelect.value as PoseModel,
        delegateSelect.value as DelegatePreference,
      );
      const total = Math.floor(video.duration * fps);
      const started = performance.now();
      const frames = await analyzeVideo(video, lm.landmarker, {
        fps,
        signal: abort.signal,
        onProgress: (done, n) => {
          progressBar.value = done / n;
          const note = total > LARGE_JOB_FRAMES ? ' (long clip — this may take a while)' : '';
          setStatus(`Analyzing frame ${done} of ${n} on ${lm.delegate}…${note}`);
        },
      });
      const secs = (performance.now() - started) / 1000;

      const track: PoseTrack = {
        fps,
        frames,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        model: lm.model,
        delegate: lm.delegate,
      };
      // Handy for inspecting results in the dev console during Phase 0.
      (window as unknown as { swingframe: unknown }).swingframe = { track };
      player.setTrack(track);

      const found = frames.filter((f) => f.landmarks).length;
      const pct = frames.length ? Math.round((100 * found) / frames.length) : 0;
      setStatus(
        `Done in ${secs.toFixed(1)} s · pose found in ${found} of ${frames.length} frames (${pct}%) · ` +
          `${lm.model} model on ${lm.delegate}`,
        found === 0,
      );
    } catch (err) {
      if (abort.signal.aborted) {
        setStatus('Analysis cancelled.');
      } else {
        console.error(err);
        setStatus(`Analysis failed: ${err instanceof Error ? err.message : String(err)}`, true);
      }
    } finally {
      abort = null;
      progress.hidden = true;
      setBusy(false);
    }
  });

  cancelButton.addEventListener('click', () => abort?.abort());
}
