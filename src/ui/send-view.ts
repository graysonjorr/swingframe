/**
 * Send to Player: choose frames, make the pictures (frames with drawings plus
 * a summary card), preview them, then share or download. Pictures are made on
 * this device and go only where the coach sends them.
 */
import { annotatedFrames, visibleOn } from '../annotate/types';
import type { Annotation } from '../annotate/types';
import type { PhaseEvents, SwingRecord } from '../model/types';
import { seekTo } from '../pose/analyze';
import { timeOfFrame } from '../pose/frames';
import type { NormalizedPoint } from '../pose/types';
import {
  cardContent,
  cardName,
  defaultFrames,
  frameCaption,
  frameOfPhase,
  pictureName,
} from '../share/content';
import { renderFramePicture, renderSummaryCard } from '../share/render';
import { canShareFiles, downloadFiles, shareFiles } from '../share/send';

export interface SendElements {
  section: HTMLElement;
  list: HTMLUListElement;
  empty: HTMLElement;
  addCurrent: HTMLButtonElement;
  addFootPlant: HTMLButtonElement;
  addContact: HTMLButtonElement;
  skeleton: HTMLInputElement;
  card: HTMLInputElement;
  make: HTMLButtonElement;
  status: HTMLElement;
  preview: HTMLElement;
  actions: HTMLElement;
  share: HTMLButtonElement;
  download: HTMLButtonElement;
}

/** What the view needs from the swing on screen. */
export interface SendData {
  fps: number;
  realTimes: readonly number[];
  phases: PhaseEvents;
  annotations: readonly Annotation[];
  skeletonAt: (frame: number) => NormalizedPoint[] | null;
  /** The swing as it would be saved (for the summary card). */
  record: () => SwingRecord;
  name: string;
}

const formatDate = (d: Date) =>
  d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export class SendView {
  private readonly el: SendElements;
  private readonly video: HTMLVideoElement;
  private readonly data: () => SendData | null;
  private readonly currentFrame: () => number;
  private readonly goToFrame: (frame: number) => void;
  /** Frames added by hand (beyond the ones with drawings). */
  private added = new Set<number>();
  /** Frames the coach unticked. */
  private unticked = new Set<number>();
  private files: File[] = [];
  private urls: string[] = [];
  private busy = false;

  constructor(
    el: SendElements,
    video: HTMLVideoElement,
    deps: {
      data: () => SendData | null;
      currentFrame: () => number;
      goToFrame: (frame: number) => void;
    },
  ) {
    this.el = el;
    this.video = video;
    this.data = deps.data;
    this.currentFrame = deps.currentFrame;
    this.goToFrame = deps.goToFrame;

    el.addCurrent.addEventListener('click', () => this.add(this.currentFrame()));
    el.addFootPlant.addEventListener('click', () => this.addPhase('footPlant'));
    el.addContact.addEventListener('click', () => this.addPhase('contact'));
    el.skeleton.addEventListener('change', () => this.changed());
    el.card.addEventListener('change', () => this.changed());
    el.make.addEventListener('click', () => void this.make());
    el.share.addEventListener('click', () => void this.share());
    el.download.addEventListener('click', () => {
      downloadFiles(this.files);
      this.setStatus(`Saved ${this.files.length} pictures to your downloads.`);
    });
  }

  /** New clip or analysis: start over. */
  reset(): void {
    this.added.clear();
    this.unticked.clear();
    this.clearPictures();
    this.setStatus('');
    this.refresh();
  }

  /** Something the pictures show changed (drawings, phases, note, tags…). */
  changed(): void {
    if (this.files.length) {
      this.clearPictures();
      this.setStatus('Changed since the pictures were made — tap “Make Pictures” again.');
    }
    this.refresh();
  }

  /** Redraw the frame list. */
  refresh(): void {
    const d = this.data();
    this.el.section.hidden = !d;
    if (!d) return;
    const frames = this.frames(d);
    const drawn = annotatedFrames(d.annotations);
    this.el.list.replaceChildren(
      ...frames.map((f) => {
        const li = document.createElement('li');
        const label = document.createElement('label');
        label.className = 'toggle';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = !this.unticked.has(f);
        box.addEventListener('change', () => {
          if (box.checked) this.unticked.delete(f);
          else this.unticked.add(f);
          this.changed();
        });
        const n = d.annotations.filter((a) => !a.pinned && a.frame === f).length;
        const text = document.createElement('span');
        text.textContent =
          frameCaption(f, d.phases, d.realTimes) +
          (n ? ` · ${n} ${n === 1 ? 'drawing' : 'drawings'}` : '') +
          (frameCaption(f, d.phases, d.realTimes).startsWith('Frame') ? '' : ` · frame ${f + 1}`);
        label.append(box, text);
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'btn-outline small';
        go.textContent = 'Go';
        go.addEventListener('click', () => this.goToFrame(f));
        li.append(label, go);
        if (this.added.has(f) && !drawn.includes(f)) {
          const rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'btn-outline small';
          rm.textContent = 'Remove';
          rm.addEventListener('click', () => {
            this.added.delete(f);
            this.changed();
          });
          li.append(rm);
        }
        return li;
      }),
    );
    this.el.empty.hidden = frames.length > 0;
    this.el.make.disabled =
      this.busy || this.chosen(d).length + (this.el.card.checked ? 1 : 0) === 0;
  }

  // ——— choosing frames ———

  /** Frames listed: drawn ∪ added; with neither, the suggested foot plant and contact. */
  private frames(d: SendData): number[] {
    const listed = new Set([...annotatedFrames(d.annotations), ...this.added]);
    if (listed.size === 0) return defaultFrames([], d.phases, d.realTimes);
    return [...listed].sort((a, b) => a - b);
  }

  private chosen(d: SendData): number[] {
    return this.frames(d).filter((f) => !this.unticked.has(f));
  }

  private add(frame: number): void {
    if (frame < 0) return;
    const d = this.data();
    // Adding to the suggestions keeps them: they become explicit choices.
    if (d && this.added.size === 0 && annotatedFrames(d.annotations).length === 0) {
      for (const f of this.frames(d)) this.added.add(f);
    }
    this.added.add(frame);
    this.unticked.delete(frame);
    this.changed();
  }

  private addPhase(name: 'footPlant' | 'contact'): void {
    const d = this.data();
    const f = d ? frameOfPhase(name, d.phases, d.realTimes) : null;
    if (f === null) {
      this.setStatus(`No ${name === 'contact' ? 'contact' : 'foot plant'} was found to add.`);
      return;
    }
    this.add(f);
  }

  // ——— making and sending ———

  private setStatus(text: string): void {
    this.el.status.textContent = text;
  }

  private clearPictures(): void {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    this.files = [];
    this.el.preview.replaceChildren();
    this.el.actions.hidden = true;
  }

  private async make(): Promise<void> {
    const d = this.data();
    if (!d || this.busy) return;
    this.busy = true;
    this.el.make.disabled = true;
    this.clearPictures();
    const frames = this.chosen(d);
    const now = new Date();
    const who = `${d.name} · ${formatDate(now)}`;
    const files: File[] = [];
    const wasAt = this.video.currentTime;
    this.video.pause();
    try {
      for (const [i, f] of frames.entries()) {
        this.setStatus(`Making pictures… ${i + 1} of ${frames.length}`);
        await seekTo(this.video, timeOfFrame(f, d.fps));
        const caption = frameCaption(f, d.phases, d.realTimes);
        const blob = await renderFramePicture({
          video: this.video,
          frame: f,
          annotations: visibleOn(d.annotations, f),
          skeleton: this.el.skeleton.checked ? d.skeletonAt(f) : null,
          who,
          caption,
        });
        files.push(
          new File([blob], pictureName(d.name, now, i + 1, caption), { type: 'image/jpeg' }),
        );
      }
      if (this.el.card.checked) {
        this.setStatus('Making the summary card…');
        const blob = await renderSummaryCard(cardContent(d.record(), d.name));
        files.push(new File([blob], cardName(d.name, now), { type: 'image/jpeg' }));
      }
    } catch (err) {
      console.error(err);
      this.setStatus(
        `Couldn’t make the pictures: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    } finally {
      await seekTo(this.video, wasAt).catch(() => undefined);
      this.busy = false;
      this.refresh();
    }
    this.files = files;
    this.showPreview();
    const mb = files.reduce((s, f) => s + f.size, 0) / 1e6;
    const sharable = canShareFiles(files);
    this.el.share.hidden = !sharable;
    this.el.download.className = sharable ? 'btn-outline' : 'btn-primary';
    this.setStatus(
      `${files.length} ${files.length === 1 ? 'picture' : 'pictures'} ready (${mb.toFixed(1)} MB). ` +
        (sharable
          ? 'Tap “Share” to send them with Messages, WhatsApp, email…'
          : 'This browser can’t share files directly: download them, then send them.'),
    );
  }

  private showPreview(): void {
    this.urls = this.files.map((f) => URL.createObjectURL(f));
    this.el.preview.replaceChildren(
      ...this.files.map((f, i) => {
        const a = document.createElement('a');
        a.href = this.urls[i]!;
        a.target = '_blank';
        a.rel = 'noopener';
        a.className = 'send-thumb';
        const img = document.createElement('img');
        img.src = this.urls[i]!;
        img.alt = f.name;
        a.append(img);
        return a;
      }),
    );
    this.el.actions.hidden = false;
  }

  private async share(): Promise<void> {
    const d = this.data();
    if (!this.files.length || !d) return;
    const note = d.record().notes;
    const text =
      `${d.name}: swing from ${formatDate(new Date())}.` +
      (note ? `\n\nCoach’s note: ${note}` : '');
    try {
      const sent = await shareFiles(this.files, `${d.name} — SwingFrame`, text);
      this.setStatus(sent ? 'Shared.' : 'Not sent.');
    } catch (err) {
      console.error(err);
      this.setStatus(
        `Sharing didn’t work here (${err instanceof Error ? err.message : String(err)}). Use “Download” instead.`,
      );
    }
  }
}
