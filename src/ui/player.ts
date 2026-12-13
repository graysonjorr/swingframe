import { frameIndexAtTime, timeOfFrame } from '../pose/frames';
import type { PoseTrack } from '../pose/types';
import { drawSkeleton } from './overlay';

export interface PlayerElements {
  stage: HTMLElement;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  scrub: HTMLInputElement;
  playPause: HTMLButtonElement;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
  speed: HTMLSelectElement;
  readout: HTMLElement;
  skeletonToggle: HTMLInputElement;
  /** Buttons with data-view="raw" | "smoothed". */
  viewButtons: HTMLButtonElement[];
}

export type SkeletonView = 'raw' | 'smoothed';

type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
};

/**
 * Video player with a skeleton overlay drawn from pre-computed pose frames.
 * Because analysis already happened, the overlay is exact at every frame,
 * whether playing, scrubbing, or stepping.
 */
export class Player {
  private track: PoseTrack | null = null;
  private view: SkeletonView = 'smoothed';
  /** Set while the user is choosing the athlete: receives the tapped point. */
  private onPick: ((frameIndex: number, x: number, y: number) => void) | null = null;
  /** Called with the frame index whenever the frame on screen changes. */
  onFrameChange: ((frameIndex: number) => void) | null = null;
  private lastIndex = -1;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly el: PlayerElements;

  constructor(el: PlayerElements) {
    this.el = el;
    const ctx = el.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not supported in this browser');
    this.ctx = ctx;

    new ResizeObserver(() => this.resizeCanvas()).observe(el.stage);

    el.video.addEventListener('loadedmetadata', () => this.fitStage());
    el.video.addEventListener('seeked', () => this.render());
    el.video.addEventListener('play', () => this.onPlayState());
    el.video.addEventListener('pause', () => this.onPlayState());
    el.video.addEventListener('ended', () => this.onPlayState());

    el.playPause.addEventListener('click', () => this.togglePlay());
    el.prev.addEventListener('click', () => this.step(-1));
    el.next.addEventListener('click', () => this.step(1));
    el.scrub.addEventListener('input', () => this.seekToFrame(Number(el.scrub.value)));
    el.speed.addEventListener('change', () => this.applySpeed());
    el.skeletonToggle.addEventListener('change', () => this.render());
    el.canvas.addEventListener('pointerdown', (e) => this.handleTap(e));
    for (const b of el.viewButtons) {
      b.addEventListener('click', () => this.setView(b.dataset.view as SkeletonView));
    }
    this.setView(this.view);
    this.applySpeed();
  }

  /** Show the skeleton as detected ('raw') or gap-filled and smoothed. */
  setView(view: SkeletonView): void {
    this.view = view;
    for (const b of this.el.viewButtons) {
      const on = b.dataset.view === view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    this.render();
  }

  /** Frame index currently on screen, or -1 before analysis. */
  get frameIndex(): number {
    return this.currentIndex();
  }

  /**
   * Enter athlete-picking mode: every detected person is drawn, and a tap on
   * the video calls `onPick` with the frame and normalized tap position.
   */
  startPicking(onPick: (frameIndex: number, x: number, y: number) => void): void {
    this.el.video.pause();
    this.onPick = onPick;
    this.el.stage.classList.add('picking');
    this.render();
  }

  stopPicking(): void {
    this.onPick = null;
    this.el.stage.classList.remove('picking');
    this.render();
  }

  private handleTap(e: PointerEvent): void {
    if (!this.onPick) return;
    const rect = this.el.canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    this.onPick(this.currentIndex(), x, y);
  }

  /** Show a new track. `keepPosition` stays on the current frame (e.g. after re-selecting the athlete). */
  setTrack(track: PoseTrack | null, { keepPosition = false } = {}): void {
    this.track = track;
    const n = track?.frames.length ?? 0;
    this.el.scrub.max = String(Math.max(n - 1, 0));
    this.el.scrub.disabled = n === 0;
    if (n > 0 && !keepPosition) this.seekToFrame(0);
    else this.render();
  }

  /** Size the stage to the video's aspect ratio so the canvas maps 1:1 onto the picture. */
  private fitStage(): void {
    const { videoWidth: w, videoHeight: h } = this.el.video;
    if (!w || !h) return;
    this.el.stage.style.aspectRatio = `${w} / ${h}`;
    this.el.stage.style.width = `min(100%, calc(70vh * ${w / h}))`;
    this.resizeCanvas();
  }

  private resizeCanvas(): void {
    const dpr = window.devicePixelRatio || 1;
    const { clientWidth, clientHeight } = this.el.stage;
    this.el.canvas.width = Math.round(clientWidth * dpr);
    this.el.canvas.height = Math.round(clientHeight * dpr);
    this.render();
  }

  private currentIndex(time = this.el.video.currentTime): number {
    if (!this.track) return -1;
    return frameIndexAtTime(time, this.track.fps, this.track.frames.length);
  }

  render(time?: number): void {
    const { canvas } = this.el;
    this.ctx.clearRect(0, 0, canvas.width, canvas.height);

    const idx = this.currentIndex(time);
    if (idx !== this.lastIndex) {
      this.lastIndex = idx;
      this.onFrameChange?.(idx);
    }
    const frames = this.view === 'smoothed' ? this.track?.smoothed : this.track?.frames;
    const frame = idx >= 0 ? frames?.[idx] : undefined;
    if (frame && this.track) {
      this.el.scrub.value = String(idx);
      const t = frame.timeSec.toFixed(3);
      this.el.readout.textContent =
        `Frame ${idx + 1} / ${this.track.frames.length} · ${t} s` +
        (frame.interpolated ? ' · interpolated' : frame.landmarks ? '' : ' · athlete not found');
      if (this.onPick) {
        // Choosing the athlete: show everyone, athlete in colour.
        this.track.rawFrames[idx]?.candidates.forEach((c, ci) => {
          if (ci !== frame.candidateIndex)
            drawSkeleton(this.ctx, c.landmarks, canvas.width, canvas.height, 'other');
        });
        if (frame.landmarks) drawSkeleton(this.ctx, frame.landmarks, canvas.width, canvas.height);
      } else if (frame.landmarks && this.el.skeletonToggle.checked) {
        drawSkeleton(this.ctx, frame.landmarks, canvas.width, canvas.height);
      }
    } else {
      this.el.readout.textContent = this.track ? '–' : 'Not analyzed yet';
    }
  }

  /** Pause and show sampled frame `index`. */
  goToFrame(index: number): void {
    this.seekToFrame(index);
  }

  private seekToFrame(index: number): void {
    if (!this.track) return;
    const i = Math.min(Math.max(index, 0), this.track.frames.length - 1);
    this.el.video.pause();
    this.el.video.currentTime = timeOfFrame(i, this.track.fps);
  }

  private step(delta: number): void {
    const idx = this.currentIndex();
    if (idx >= 0) this.seekToFrame(idx + delta);
  }

  private togglePlay(): void {
    const v = this.el.video;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      void v.play();
    } else {
      v.pause();
    }
  }

  private applySpeed(): void {
    const rate = Number(this.el.speed.value);
    this.el.video.defaultPlaybackRate = rate;
    this.el.video.playbackRate = rate;
  }

  private onPlayState(): void {
    const playing = !this.el.video.paused && !this.el.video.ended;
    this.el.playPause.dataset.playing = String(playing);
    this.el.playPause.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if (playing) this.startRenderLoop();
    else this.render();
  }

  /** Redraw on every presented video frame while playing. */
  private startRenderLoop(): void {
    const v = this.el.video as VideoWithRVFC;
    if (v.requestVideoFrameCallback) {
      const onFrame = (_: number, meta: { mediaTime: number }) => {
        this.render(meta.mediaTime);
        if (!v.paused && !v.ended) v.requestVideoFrameCallback!(onFrame);
      };
      v.requestVideoFrameCallback(onFrame);
    } else {
      const onTick = () => {
        this.render();
        if (!v.paused && !v.ended) requestAnimationFrame(onTick);
      };
      requestAnimationFrame(onTick);
    }
  }
}
