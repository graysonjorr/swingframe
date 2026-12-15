import {
  chooseHandedness,
  emptyContext,
  handednessHint,
  nextClipContext,
} from '../analysis/context';
import { buildLandmarks, buildSwingRecord } from '../analysis/record';
import { analyzeSwing, phaseLabel } from '../analysis/swing';
import type { PhaseCorrections, SwingAnalysis } from '../analysis/swing';
import type { Handedness, PhaseName, Player as Hitter } from '../model/types';
import { SwingStore } from '../storage/db';
import { analyzeVideo } from '../pose/analyze';
import { autoSeed, candidateAtPoint, trackAthlete } from '../pose/athlete';
import { createPoseLandmarker } from '../pose/landmarker';
import type { DelegatePreference, LoadedLandmarker, PoseModel } from '../pose/landmarker';
import { assessQuality } from '../pose/quality';
import { findSwing } from '../phases/window';
import { cleanPoseFrames } from '../signal/pose';
import { clipSettings, clipSummary, fpsHint, roundFps, slowMoHint } from '../video/clip';
import type { ClipSettings } from '../video/clip';
import { VARIABLE_RATE_FRACTION, readVideoTiming } from '../video/mp4';
import type { VideoTiming } from '../video/mp4';
import { repeatedFraction } from '../video/repeats';
import type { AthleteSeed, PoseTrack, RawPoseFrame } from '../pose/types';
import { AnnotateView } from './annotate-view';
import { ChartsView } from './charts-view';
import { ContextView } from './context-view';
import { HistoryView } from './history-view';
import { HitterView } from './hitter-view';
import { MetricsView } from './metrics-view';
import { PhaseStripView } from './phase-strip';
import { PhasesView } from './phases-view';
import { SendView } from './send-view';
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
  const clipSetup = $('clip-setup');
  const fpsSourceText = $('fps-source');
  const slowmoSelect = $<HTMLSelectElement>('slowmo-select');
  const slowmoHintText = $('slowmo-hint');
  const clipSummaryText = $('clip-summary');
  const analyzeButton = $<HTMLButtonElement>('analyze-button');
  const cancelButton = $<HTMLButtonElement>('cancel-button');
  const progress = $('progress');
  const progressBar = $('progress-bar');
  const progressValues = $('progress-values');
  const resultsSection = $('results-section');
  const stat = (id: string) => $(id);
  const status = $('status');
  const playerSection = $('player-section');
  const video = $<HTMLVideoElement>('video');
  const warningsList = $<HTMLUListElement>('warnings');
  const athleteInfo = $('athlete-info');
  const pickButton = $<HTMLButtonElement>('pick-athlete');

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
    viewButtons: [...document.querySelectorAll<HTMLButtonElement>('#view-toggle button')],
  });

  // ——— hitter and swing context ———
  let hitter: Hitter | null = null;
  const hitterView = new HitterView(
    {
      select: $<HTMLSelectElement>('hitter-select'),
      edit: $<HTMLButtonElement>('hitter-edit'),
      hint: $('hitter-hint'),
      form: $<HTMLFormElement>('hitter-form'),
      formTitle: $('hitter-form-title'),
      name: $<HTMLInputElement>('hitter-name'),
      batsButtons: [...document.querySelectorAll<HTMLButtonElement>('#hitter-bats button')],
      cancel: $<HTMLButtonElement>('hitter-cancel'),
      remove: $<HTMLButtonElement>('hitter-delete'),
      error: $('hitter-error'),
    },
    (p) => {
      hitter = p;
      refreshAnalysis();
    },
  );
  const historyView = new HistoryView(
    {
      section: $('history-section'),
      filter: $<HTMLSelectElement>('history-filter'),
      count: $('history-count'),
      list: $<HTMLOListElement>('history-list'),
      empty: $('history-empty'),
      exportCsv: $<HTMLButtonElement>('export-csv'),
      backup: $<HTMLButtonElement>('backup-button'),
      restore: $<HTMLInputElement>('restore-input'),
      status: $('history-status'),
      storageNote: $('storage-note'),
    },
    () => void hitterView.reload(),
  );
  hitterView.onListChanged = () => void historyView.refresh().then(syncSaved);
  historyView.onChanged = () => void syncSaved();
  let store: SwingStore | null = null;
  void SwingStore.open()
    .catch((err: unknown) => {
      console.warn('Local storage unavailable', err);
      return null;
    })
    .then(async (s) => {
      store = s;
      await hitterView.load(s);
      await historyView.load(s);
      updateSaveBar();
    })
    .catch((err: unknown) => console.error(err));
  const contextSection = $('context-section');
  const contextView = new ContextView($('context-groups'), emptyContext(), () => {
    markChanged();
    exposeForDebug();
  });
  const coachNote = $<HTMLTextAreaElement>('coach-note');
  coachNote.addEventListener('input', () => {
    contextView.set({ ...contextView.context, note: coachNote.value });
    markChanged();
    exposeForDebug();
  });

  // ——— saving ———
  const saveButton = $<HTMLButtonElement>('save-swing');
  const saveStatus = $('save-status');
  /** The stored copy of the swing on screen, if it has been saved. */
  let saved: { id: string; createdAt: string; playerId: string } | null = null;
  /** Something changed since the last save. */
  let changedSinceSave = false;
  let saving = false;

  /** Forget the saved copy if it was deleted (with its hitter, or from History). */
  async function syncSaved(): Promise<void> {
    if (saved && store && !(await store.getSwing(saved.id))) {
      saved = null;
      changedSinceSave = false;
    }
    updateSaveBar();
  }

  function markChanged(): void {
    sendView.changed();
    if (saved) changedSinceSave = true;
    updateSaveBar();
  }

  function updateSaveBar(): void {
    const can = !!(store && hitter && track && analysis) && !saving;
    let label = 'Save Swing';
    let text = 'Saves the measurements, phases and tags on this device. The video isn’t saved.';
    let enabled = can;
    if (!store) text = 'Saving isn’t available in this browser (private browsing?).';
    else if (!hitter) text = 'Choose a hitter at the top of the page to save this swing.';
    else if (saved && !changedSinceSave) {
      label = 'Saved';
      text = 'Saved — see History below.';
      enabled = false;
    } else if (saved && saved.playerId !== hitter.id) {
      label = 'Save Changes';
      text = `Saved under another hitter. Saving moves it to ${hitter.name}.`;
    } else if (saved) {
      label = 'Save Changes';
      text = 'You’ve changed this swing since saving it.';
    }
    saveButton.textContent = saving ? 'Saving…' : label;
    saveButton.disabled = !enabled;
    saveStatus.textContent = text;
  }

  saveButton.addEventListener('click', async () => {
    if (!store || !hitter || !track || !analysis) return;
    saving = true;
    updateSaveBar();
    try {
      const record = buildSwingRecord({
        player: hitter,
        track,
        analysis,
        context: contextView.context,
        warnings: currentWarnings(track),
        videoDurationSec: Number.isFinite(video.duration) ? video.duration : 0,
        existing: saved,
      });
      await store.saveSwing(record, buildLandmarks(record.id, track));
      const first = !saved;
      saved = { id: record.id, createdAt: record.createdAt, playerId: record.playerId };
      changedSinceSave = false;
      if (first) await historyView.requestPersistence();
      await historyView.refresh();
    } catch (err) {
      console.error(err);
      saveStatus.textContent = `Couldn’t save: ${err instanceof Error ? err.message : String(err)}`;
      saving = false;
      saveButton.disabled = false;
      return;
    }
    saving = false;
    updateSaveBar();
  });

  // ——— swing phases and mechanics ———
  const phasesSection = $('phases-section');
  const metricsSection = $('metrics-section');
  const batsButtons = [...document.querySelectorAll<HTMLButtonElement>('#bats-toggle button')];
  const batsSource = $('bats-source');
  /** Handedness chosen by the user; null = use the guess from the swing. */
  let userBats: Handedness | null = null;
  /** Phases the user set by hand (frame indices). */
  let corrections: PhaseCorrections = {};
  let analysis: SwingAnalysis | null = null;

  /** Shared by the phase list and the phase frame strip. */
  const phaseActions = {
    goTo: (frame: number) => player.goToFrame(frame),
    set: (name: PhaseName) => {
      const i = player.frameIndex;
      if (i < 0) return;
      corrections = { ...corrections, [name]: i };
      refreshAnalysis();
      setStatus(`${phaseLabel(name)} set to frame ${i + 1}.`);
    },
    reset: (name: PhaseName) => {
      corrections = { ...corrections };
      delete corrections[name];
      refreshAnalysis();
      setStatus(`${phaseLabel(name)} back to automatic.`);
    },
  };
  const phasesView = new PhasesView(
    { marks: $('phase-marks'), list: $<HTMLOListElement>('phase-list'), review: $('phase-review') },
    phaseActions,
  );
  const phaseStrip = new PhaseStripView(
    {
      root: $('phase-strip'),
      list: $<HTMLOListElement>('phase-strip-list'),
      skeletonToggle: $<HTMLInputElement>('skeleton-toggle'),
    },
    phaseActions,
  );
  const metricsView = new MetricsView({
    tiles: $('metric-tiles'),
    notes: $<HTMLUListElement>('metric-notes'),
    groups: $('metric-groups'),
  });
  const chartsSection = $('charts-section');
  const chartsNote = $('charts-note');
  const chartsView = new ChartsView($('charts'), (frame) => player.goToFrame(frame));
  const annotateView = new AnnotateView({
    stage: $('stage'),
    canvas: $<HTMLCanvasElement>('annotations'),
    toggle: $<HTMLButtonElement>('draw-toggle'),
    toolbar: $('draw-toolbar'),
    toolButtons: [...document.querySelectorAll<HTMLButtonElement>('#draw-toolbar [data-tool]')],
    colorButtons: [...document.querySelectorAll<HTMLButtonElement>('#draw-toolbar [data-color]')],
    pin: $<HTMLButtonElement>('draw-pin'),
    undo: $<HTMLButtonElement>('draw-undo'),
    remove: $<HTMLButtonElement>('draw-delete'),
    clearFrame: $<HTMLButtonElement>('draw-clear'),
    done: $<HTMLButtonElement>('draw-done'),
    textRow: $('draw-text-row'),
    textInput: $<HTMLInputElement>('draw-text'),
    hint: $('draw-hint'),
    marks: $('annotation-marks'),
  });
  annotateView.onPause = () => video.pause();
  annotateView.onGoTo = (frame) => player.goToFrame(frame);
  annotateView.onModeChange = (drawing) => {
    if (drawing && picking) setPicking(false);
    pickButton.disabled = drawing;
  };
  const sendView = new SendView(
    {
      section: $('send-section'),
      list: $<HTMLUListElement>('send-frame-list'),
      empty: $('send-empty'),
      addCurrent: $<HTMLButtonElement>('send-add-current'),
      addFootPlant: $<HTMLButtonElement>('send-add-footplant'),
      addContact: $<HTMLButtonElement>('send-add-contact'),
      skeleton: $<HTMLInputElement>('send-skeleton'),
      card: $<HTMLInputElement>('send-card'),
      make: $<HTMLButtonElement>('send-make'),
      status: $('send-status'),
      preview: $('send-preview'),
      actions: $('send-actions'),
      share: $<HTMLButtonElement>('send-share'),
      download: $<HTMLButtonElement>('send-download'),
    },
    video,
    {
      currentFrame: () => player.frameIndex,
      goToFrame: (frame) => player.goToFrame(frame),
      data: () => {
        if (!track || !analysis) return null;
        const t = track;
        const a = analysis;
        return {
          fps: t.fps,
          realTimes: t.realTimes,
          phases: a.phases,
          annotations: annotateView.store.list,
          skeletonAt: (f) => t.smoothed[f]?.landmarks ?? null,
          record: () =>
            buildSwingRecord({
              player: hitter ?? { id: 'unsaved' },
              track: t,
              analysis: a,
              context: contextView.context,
              warnings: currentWarnings(t),
              videoDurationSec: Number.isFinite(video.duration) ? video.duration : 0,
              existing: saved,
            }),
          name: hitter?.name ?? 'Player',
        };
      },
    },
  );
  annotateView.onDrawingsChange = () => sendView.changed();
  player.onFrameChange = (frame) => {
    phasesView.highlight(frame);
    phaseStrip.highlight(frame);
    chartsView.highlight(frame);
    annotateView.setFrame(frame);
  };

  const exposeForDebug = () => {
    // Handy for inspecting results in the dev console.
    (window as unknown as { swingframe: unknown }).swingframe = {
      track,
      analysis,
      hitter,
      context: contextView.context,
      annotations: () => annotateView.store.list,
    };
  };

  /** Re-run phases and mechanics for the current track, handedness and corrections. */
  function refreshAnalysis(): void {
    if (!track) {
      analysis = null;
      phasesView.clear();
      phaseStrip.clear();
      metricsView.clear();
      phasesSection.hidden = true;
      metricsSection.hidden = true;
      contextSection.hidden = true;
      chartsView.clear();
      chartsSection.hidden = true;
      sendView.refresh();
      return;
    }
    const choice = chooseHandedness(userBats, hitter, track.swing?.handedness ?? null);
    const bats = choice.handedness;
    analysis = analyzeSwing(track, bats, corrections);
    for (const b of batsButtons) {
      const on = b.dataset.bats === bats;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    batsSource.textContent = handednessHint(choice, hitter?.name ?? null);
    batsSource.classList.toggle('warn', choice.mismatch);
    phasesView.render(analysis, track.realTimes, corrections, player.frameIndex);
    const t = track;
    phaseStrip.render(
      {
        phases: analysis.phases,
        corrected: new Set(Object.keys(corrections) as PhaseName[]),
        realTimes: t.realTimes,
        fps: t.fps,
        skeletonAt: (f) => t.smoothed[f]?.landmarks ?? null,
      },
      player.frameIndex,
    );
    metricsView.render(analysis);
    phasesSection.hidden = false;
    metricsSection.hidden = false;
    contextSection.hidden = false;
    // Visible before drawing, so the charts can measure their width.
    chartsSection.hidden = false;
    chartsSection.hidden = !chartsView.render(analysis, player.frameIndex);
    const real = track.fps / track.timeScale;
    chartsNote.textContent =
      (real < 100
        ? `At ${roundFps(real)} frames per second the lines join points ${Math.round(1000 / real)} ms apart, so true peaks can fall between frames. `
        : '') + 'Hover or tap a chart to read values; tapping also moves the video there.';
    markChanged();
    exposeForDebug();
  }

  for (const b of batsButtons) {
    b.addEventListener('click', () => {
      userBats = b.dataset.bats as Handedness;
      refreshAnalysis();
      setStatus(`Hitter set to bat ${userBats === 'R' ? 'right' : 'left'}-handed.`);
    });
  }

  /** Forget per-swing choices (new file or new analysis). */
  const resetSwingChoices = () => {
    userBats = null;
    corrections = {};
    saved = null;
    changedSinceSave = false;
  };

  let objectUrl: string | null = null;
  let loaded: (LoadedLandmarker & { pref: DelegatePreference }) | null = null;
  let abort: AbortController | null = null;
  let track: PoseTrack | null = null;
  let picking = false;
  /** Frame timing read from the current file's header (null: unreadable). */
  let timing: VideoTiming | null = null;
  /** Guards against a slow header read finishing after another file was chosen. */
  let fileToken = 0;

  /** Read the clip controls, update their hints, and return the settings (null if invalid). */
  const readClipSetup = (): ClipSettings | null => {
    const fps = Number(fpsInput.value);
    const slow = Number(slowmoSelect.value);
    const valid = Number.isFinite(fps) && fps >= 1 && fps <= 480;
    const hint = fpsHint(timing, fps);
    fpsSourceText.textContent = valid ? hint.text : 'Enter a frame rate between 1 and 480.';
    fpsSourceText.classList.toggle('warn', !valid || hint.warn);
    const settings = valid ? clipSettings(timing, fps, slow) : null;
    slowmoHintText.textContent = slowMoHint(settings?.fileFps ?? null, slow);
    clipSummaryText.textContent = settings ? clipSummary(settings) : '';
    return settings;
  };

  const describeSampling = (t: PoseTrack) => {
    const real = t.fps / t.timeScale;
    stat('stat-frames-sub').textContent =
      `Sampled at ${roundFps(t.fps)} fps` +
      (t.timeScale !== 1 ? ` · ${roundFps(real)} real fps (slowed ${1 / t.timeScale}×)` : '');
  };

  const setStatus = (text: string, isError = false) => {
    status.textContent = text;
    status.classList.toggle('error', isError);
  };

  const currentWarnings = (t: PoseTrack) =>
    assessQuality(t.frames, t.fps, t.gaps, {
      timeScale: t.timeScale,
      swappedFrames: t.swappedFrames,
      uncertainLabelFrames: t.uncertainLabelFrames,
      repeats: {
        swing: t.swing
          ? repeatedFraction(
              t.rawFrames.slice(t.swing.fromIndex, t.swing.toIndex + 1).map((f) => f.pictureChange),
            )
          : null,
        clip: repeatedFraction(t.rawFrames.map((f) => f.pictureChange)),
      },
      variableFps: t.variableFps,
    });

  const showWarnings = (t: PoseTrack | null) => {
    warningsList.replaceChildren(
      ...(t ? currentWarnings(t) : []).map((w) => {
        const li = document.createElement('li');
        li.className = w.level;
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = w.level === 'warn' ? 'Warning' : 'Note';
        li.append(tag, w.message);
        return li;
      }),
    );
    warningsList.hidden = warningsList.childElementCount === 0;
  };

  const describeAthlete = (t: PoseTrack | null) => {
    pickButton.hidden = !t?.rawFrames.some((f) => f.candidates.length > 0);
    if (!t?.seed) {
      athleteInfo.textContent = t ? 'No athlete detected' : '';
      return;
    }
    const found = t.frames.filter((f) => f.landmarks).length;
    const who = t.seed.source === 'user' ? 'Athlete you selected' : 'Athlete (auto-selected)';
    athleteInfo.textContent = `${who}: found in ${found} of ${t.frames.length} frames`;
    const pct = t.frames.length ? Math.round((100 * found) / t.frames.length) : 0;
    stat('stat-athlete').textContent = `${pct}%`;
    stat('stat-athlete-sub').textContent = `${found} of ${t.frames.length} frames · ${
      t.seed.source === 'user' ? 'you selected' : 'auto-selected'
    }`;
  };

  /** Build the athlete track from raw detections and a seed, and show it. */
  const applyTrack = (
    base: Omit<
      PoseTrack,
      | 'frames'
      | 'seed'
      | 'smoothed'
      | 'gaps'
      | 'filled'
      | 'realTimes'
      | 'swappedFrames'
      | 'uncertainLabelFrames'
      | 'swing'
    >,
    seed: AthleteSeed | null,
    keepPosition = false,
  ) => {
    const aspect = base.videoWidth / base.videoHeight;
    const frames = trackAthlete(base.rawFrames, seed, aspect);
    const clean = cleanPoseFrames(frames, undefined, { timeScale: base.timeScale, aspect });
    track = {
      ...base,
      seed,
      frames,
      smoothed: clean.frames,
      filled: clean.filled,
      realTimes: clean.realTimes,
      gaps: clean.gaps,
      swappedFrames: clean.swappedFrames,
      uncertainLabelFrames: clean.uncertainFrames,
      swing: findSwing({
        filled: clean.filled,
        realTimes: clean.realTimes,
        videoWidth: base.videoWidth,
        videoHeight: base.videoHeight,
      }),
    };
    player.setTrack(track, { keepPosition });
    // Same frames (athlete re-picked, slow motion changed): drawings stay.
    if (!keepPosition) {
      annotateView.reset(track.frames.length);
      sendView.reset();
      phaseStrip.forgetStills();
    }
    describeAthlete(track);
    showWarnings(track);
    refreshAnalysis();
  };

  const setPicking = (on: boolean) => {
    if (on) annotateView.setDrawing(false);
    picking = on;
    pickButton.textContent = on ? 'Cancel' : 'Wrong person?';
    if (on) {
      // Shown next to the video, where the user is looking while tapping.
      athleteInfo.textContent = 'Tap the hitter. Step frames if they aren’t outlined.';
      player.startPicking(onPick);
    } else {
      player.stopPicking();
      describeAthlete(track);
    }
  };

  function onPick(frameIndex: number, x: number, y: number) {
    if (!track) return;
    const raw: RawPoseFrame | undefined = track.rawFrames[frameIndex];
    const ci = raw ? candidateAtPoint(raw, x, y, track.videoWidth / track.videoHeight) : -1;
    if (ci < 0) {
      athleteInfo.textContent = 'Nobody detected there. Tap an outlined body, or step frames.';
      return;
    }
    applyTrack(track, { frameIndex, candidateIndex: ci, source: 'user' }, true);
    setPicking(false);
    setStatus('Athlete updated.');
  }

  pickButton.addEventListener('click', () => setPicking(!picking));

  const setBusy = (busy: boolean) => {
    analyzeButton.disabled = busy || !objectUrl;
    fileInput.disabled = busy;
    modelSelect.disabled = busy;
    delegateSelect.disabled = busy;
    fpsInput.disabled = busy;
    slowmoSelect.disabled = busy;
    cancelButton.hidden = !busy;
    pickButton.disabled = busy;
    hitterView.setDisabled(busy);
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    // A local blob: URL — the video stays on this device.
    objectUrl = URL.createObjectURL(file);
    if (picking) setPicking(false);
    track = null;
    player.setTrack(null);
    annotateView.reset(0);
    describeAthlete(null);
    showWarnings(null);
    resetSwingChoices();
    contextView.set(nextClipContext(contextView.context));
    coachNote.value = '';
    refreshAnalysis();
    resultsSection.hidden = true;
    video.src = objectUrl;
    phaseStrip.setSource(objectUrl);
    fileName.textContent = file.name;
    // Frame rate from the file header (MP4/MOV); only the header is read.
    timing = null;
    slowmoSelect.value = '1';
    clipSetup.hidden = false;
    fpsSourceText.textContent = 'Reading the frame rate…';
    const token = ++fileToken;
    void readVideoTiming(file).then((t) => {
      if (token !== fileToken) return;
      timing = t;
      fpsInput.value = String(t ? roundFps(t.fps) : 30);
      readClipSetup();
    });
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

  fpsInput.addEventListener('input', () => {
    readClipSetup();
    if (track && Number(fpsInput.value) !== track.fps) {
      setStatus('Frame rate changed — tap “Analyze Swing” to run it again.');
    }
  });

  // Slow motion only changes how video time maps to real time: the frames
  // already analysed stay valid, so timing is recalculated without re-running.
  slowmoSelect.addEventListener('change', () => {
    const settings = readClipSetup();
    if (!track || !settings) return;
    applyTrack({ ...track, timeScale: settings.timeScale }, track.seed, true);
    describeSampling(track);
    setStatus('Slow motion updated — timing recalculated.');
  });

  analyzeButton.addEventListener('click', async () => {
    const settings = readClipSetup();
    if (!settings) {
      setStatus('Frame rate must be between 1 and 480 fps.', true);
      return;
    }
    const fps = settings.sampleFps;
    abort = new AbortController();
    setBusy(true);
    progress.hidden = false;
    progressBar.style.width = '0%';
    progressValues.textContent = '';
    resultsSection.hidden = true;
    if (picking) setPicking(false);
    track = null;
    player.setTrack(null);
    annotateView.reset(0);
    describeAthlete(null);
    showWarnings(null);
    resetSwingChoices();
    refreshAnalysis();

    try {
      const lm = await getLandmarker(
        modelSelect.value as PoseModel,
        delegateSelect.value as DelegatePreference,
      );
      const total = Math.floor(video.duration * fps);
      const started = performance.now();
      const rawFrames = await analyzeVideo(video, lm.landmarker, {
        fps,
        signal: abort.signal,
        onProgress: (done, n) => {
          progressBar.style.width = `${((100 * done) / n).toFixed(1)}%`;
          progressValues.textContent = `${done} / ${n} frames`;
          const note = total > LARGE_JOB_FRAMES ? ' Long clip — this may take a while.' : '';
          setStatus(`Running on ${lm.delegate}.${note}`);
        },
      });
      const secs = (performance.now() - started) / 1000;

      const base = {
        fps,
        rawFrames,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        model: lm.model,
        delegate: lm.delegate,
        timeScale: settings.timeScale,
        fileFps: settings.fileFps,
        fpsSource: settings.fpsSource,
        variableFps:
          timing && timing.offRateFraction > VARIABLE_RATE_FRACTION
            ? { min: timing.minFps, max: timing.maxFps }
            : null,
      };
      applyTrack(base, autoSeed(rawFrames, base.videoWidth / base.videoHeight));

      const people = Math.max(0, ...rawFrames.map((f) => f.candidates.length));
      stat('stat-frames').textContent = String(rawFrames.length);
      describeSampling(track!);
      stat('stat-people').textContent = String(people);
      stat('stat-time').textContent = `${secs.toFixed(1)}s`;
      stat('stat-time-sub').textContent = `${lm.model} model · ${lm.delegate}`;
      resultsSection.hidden = false;
      setStatus(
        people === 0
          ? 'Done — but no people were detected in this clip.'
          : 'Done. The swing is ready to review.',
        people === 0,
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
