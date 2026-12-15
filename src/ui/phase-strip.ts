/**
 * Phase frame strip: a still of the swing at each phase, in order, under the
 * video. Tapping a still moves the player there. Stills are grabbed from a
 * second, hidden copy of the clip so making them never moves the main player.
 */
import { frameAtMs, phaseLabel } from '../analysis/swing';
import type { PhaseEvents, PhaseName } from '../model/types';
import { PHASE_ORDER } from '../model/types';
import { seekTo } from '../pose/analyze';
import { timeOfFrame } from '../pose/frames';
import type { NormalizedPoint } from '../pose/types';
import { formatRelativeToContact } from './format';
import { drawSkeleton } from './overlay';

/** Height the stills are grabbed at, in canvas pixels; shown smaller, so lines stay thin. */
const GRAB_HEIGHT = 360;

export interface StripItem {
  phase: PhaseName;
  label: string;
  /** Frame index, or null when the phase wasn't found. */
  frame: number | null;
  /** "Frame 121 · 80 ms before contact", or "Not found". */
  when: string;
  byUser: boolean;
}

/** What each tile of the strip shows, in phase order. */
export function stripItems(phases: PhaseEvents, realTimes: readonly number[]): StripItem[] {
  const { events } = phases;
  const contactMs = events.contact?.timeMs ?? null;
  return PHASE_ORDER.map((phase) => {
    const e = events[phase];
    if (!e || realTimes.length === 0) {
      return { phase, label: phaseLabel(phase), frame: null, when: 'Not found', byUser: false };
    }
    const frame = frameAtMs(realTimes, e.timeMs);
    const rel = phase === 'contact' ? '' : ` · ${formatRelativeToContact(e.timeMs, contactMs)}`;
    return {
      phase,
      label: phaseLabel(phase),
      frame,
      when: `Frame ${frame + 1}${rel}`,
      byUser: e.source === 'user',
    };
  });
}

export interface PhaseStripData {
  phases: PhaseEvents;
  /** Phases the coach set by hand (these get an "Auto" button). */
  corrected: ReadonlySet<PhaseName>;
  realTimes: readonly number[];
  fps: number;
  skeletonAt: (frame: number) => NormalizedPoint[] | null;
}

export interface PhaseStripActions {
  goTo: (frame: number) => void;
  /** Set this phase to the frame on screen. */
  set: (phase: PhaseName) => void;
  /** Go back to the automatic frame for this phase. */
  reset: (phase: PhaseName) => void;
}

interface Tile {
  phase: PhaseName;
  frame: number | null;
  item: HTMLLIElement;
  canvas: HTMLCanvasElement;
  set: HTMLButtonElement;
}

export class PhaseStripView {
  private readonly root: HTMLElement;
  private readonly list: HTMLOListElement;
  private readonly skeletonToggle: HTMLInputElement;
  private readonly actions: PhaseStripActions;
  /** Hidden copy of the clip, used only for grabbing stills. */
  private readonly video: HTMLVideoElement;
  /** Plain video stills by frame index (no skeleton), reused across re-renders. */
  private stills = new Map<number, HTMLCanvasElement>();
  private tiles: Tile[] = [];
  private data: PhaseStripData | null = null;
  /** Bumped on every render/clear so a slow grab for old data is dropped. */
  private token = 0;
  /** Grabs run one at a time on the hidden video. */
  private queue: Promise<void> = Promise.resolve();
  private current = -1;

  constructor(
    el: { root: HTMLElement; list: HTMLOListElement; skeletonToggle: HTMLInputElement },
    actions: PhaseStripActions,
  ) {
    this.root = el.root;
    this.list = el.list;
    this.skeletonToggle = el.skeletonToggle;
    this.actions = actions;
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.video.setAttribute('aria-hidden', 'true');
    // Kept in the page (some browsers won't decode a detached video) but out of sight.
    this.video.className = 'grab-video';
    document.body.append(this.video);
    this.skeletonToggle.addEventListener('change', () => this.paintAll());
  }

  /** A new clip: forget every still. */
  setSource(url: string | null): void {
    this.clear();
    this.stills.clear();
    if (url) this.video.src = url;
    else this.video.removeAttribute('src');
  }

  /** New frames for the same clip (re-analysed): stills by index are stale. */
  forgetStills(): void {
    this.stills.clear();
  }

  clear(): void {
    this.token++;
    this.data = null;
    this.tiles = [];
    this.list.replaceChildren();
    this.root.hidden = true;
  }

  render(data: PhaseStripData, currentFrame: number): void {
    const token = ++this.token;
    this.data = data;
    const items = stripItems(data.phases, data.realTimes);
    this.tiles = items.map((item) => this.tile(item, data.corrected.has(item.phase)));
    this.list.replaceChildren(...this.tiles.map((t) => t.item));
    this.list.classList.toggle('portrait', this.video.videoHeight > this.video.videoWidth);
    this.root.hidden = false;
    this.current = -1;
    this.highlight(currentFrame);

    for (const t of this.tiles) {
      if (t.frame == null) continue;
      if (this.stills.has(t.frame)) {
        this.paint(t);
        continue;
      }
      const frame = t.frame;
      this.queue = this.queue
        .then(async () => {
          if (token !== this.token || this.stills.has(frame)) return;
          const still = await this.grab(frame, data.fps);
          this.stills.set(frame, still);
          if (token !== this.token) return;
          for (const other of this.tiles) if (other.frame === frame) this.paint(other);
        })
        .catch(() => {
          // A still that can't be grabbed stays blank; the tile still works as a link.
        });
    }
  }

  /**
   * Mark the tiles on the frame being shown and keep the first one in view.
   * "Set" is off where the phase is already on this frame.
   */
  highlight(frame: number): void {
    if (frame === this.current) return;
    this.current = frame;
    let first: HTMLElement | null = null;
    for (const t of this.tiles) {
      const on = t.frame != null && t.frame === frame;
      t.item.classList.toggle('current', on);
      t.item.setAttribute('aria-current', on ? 'true' : 'false');
      t.set.disabled = on || frame < 0;
      if (on && !first) first = t.item;
    }
    if (first) {
      // Scroll the strip only, never the page.
      const left = first.offsetLeft - (this.list.clientWidth - first.offsetWidth) / 2;
      this.list.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }
  }

  private tile(item: StripItem, corrected: boolean): Tile {
    const li = document.createElement('li');
    li.className = 'strip-item';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `strip-tile${item.frame == null ? ' missing' : ''}`;
    button.disabled = item.frame == null;
    button.setAttribute(
      'aria-label',
      item.frame == null ? `${item.label}: not found` : `Go to ${item.label}, ${item.when}`,
    );
    const canvas = document.createElement('canvas');
    canvas.className = 'strip-still';
    canvas.setAttribute('aria-hidden', 'true');
    const w = this.video.videoWidth || 16;
    const h = this.video.videoHeight || 9;
    // Size the box before the still arrives, so the strip doesn't jump.
    canvas.style.aspectRatio = `${w} / ${h}`;
    const name = document.createElement('span');
    name.className = 'strip-name';
    name.textContent = item.label;
    if (item.byUser) {
      const src = document.createElement('span');
      src.className = 'src user';
      src.textContent = 'You';
      name.append(src);
    }
    const when = document.createElement('span');
    when.className = 'strip-when';
    when.textContent = item.when;
    button.append(canvas, name, when);
    if (item.frame != null) {
      const f = item.frame;
      button.addEventListener('click', () => this.actions.goTo(f));
    }

    const actions = document.createElement('span');
    actions.className = 'strip-actions';
    const set = document.createElement('button');
    set.type = 'button';
    set.className = 'chip strip-set';
    set.textContent = 'Set';
    set.title = 'Use the frame on screen';
    set.setAttribute('aria-label', `Set ${item.label} to the frame on screen`);
    set.addEventListener('click', () => this.actions.set(item.phase));
    actions.append(set);
    if (corrected) {
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'chip strip-set';
      reset.textContent = 'Auto';
      reset.title = 'Go back to the automatic frame';
      reset.setAttribute('aria-label', `Use the automatic ${item.label}`);
      reset.addEventListener('click', () => this.actions.reset(item.phase));
      actions.append(reset);
    }
    li.append(button, actions);
    return { phase: item.phase, frame: item.frame, item: li, canvas, set };
  }

  private async grab(frame: number, fps: number): Promise<HTMLCanvasElement> {
    const v = this.video;
    if (v.readyState < HTMLMediaElement.HAVE_METADATA) {
      await new Promise<void>((resolve, reject) => {
        v.addEventListener('loadedmetadata', () => resolve(), { once: true });
        v.addEventListener('error', () => reject(new Error('Video error')), { once: true });
      });
    }
    await seekTo(v, timeOfFrame(frame, fps));
    const h = Math.min(GRAB_HEIGHT, v.videoHeight);
    const w = Math.round((h * v.videoWidth) / v.videoHeight);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(v, 0, 0, w, h);
    return c;
  }

  private paintAll(): void {
    for (const t of this.tiles) this.paint(t);
  }

  /** The still, plus the skeleton when the player shows it. */
  private paint(t: { frame: number | null; canvas: HTMLCanvasElement }): void {
    if (t.frame == null || !this.data) return;
    const still = this.stills.get(t.frame);
    if (!still) return;
    const c = t.canvas;
    c.width = still.width;
    c.height = still.height;
    c.style.aspectRatio = `${still.width} / ${still.height}`;
    this.list.classList.toggle('portrait', still.height > still.width);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(still, 0, 0);
    const lm = this.skeletonToggle.checked ? this.data.skeletonAt(t.frame) : null;
    if (lm) {
      drawSkeleton(ctx, lm, c.width, c.height);
      ctx.globalAlpha = 1;
    }
  }
}
