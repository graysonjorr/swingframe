/**
 * Swing phases on screen: markers under the scrub bar, the phase list with
 * "Go" / "Set" / "Auto" buttons, and the review banner.
 */
import { frameAtMs, phaseLabel, reviewReasons } from '../analysis/swing';
import type { PhaseCorrections, SwingAnalysis } from '../analysis/swing';
import type { PhaseName } from '../model/types';
import { PHASE_ORDER } from '../model/types';
import { formatRelativeToContact } from './format';

export const PHASE_SHORT: Record<PhaseName, string> = {
  stance: 'ST',
  loadStart: 'LD',
  strideStart: 'SS',
  footPlant: 'FP',
  launch: 'LA',
  contact: 'C',
  followThrough: 'FT',
};

export interface PhasesViewElements {
  marks: HTMLElement;
  list: HTMLOListElement;
  review: HTMLElement;
}

export interface PhasesViewActions {
  goTo: (frame: number) => void;
  set: (phase: PhaseName) => void;
  reset: (phase: PhaseName) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
};

export class PhasesView {
  /** Frame of each phase in the last render (for highlighting the current one). */
  private frames: Partial<Record<PhaseName, number>> = {};
  private rows = new Map<PhaseName, HTMLLIElement>();

  private readonly el: PhasesViewElements;
  private readonly actions: PhasesViewActions;

  constructor(elements: PhasesViewElements, actions: PhasesViewActions) {
    this.el = elements;
    this.actions = actions;
  }

  clear(): void {
    this.el.marks.replaceChildren();
    this.el.marks.hidden = true;
    this.el.list.replaceChildren();
    this.el.review.hidden = true;
    this.frames = {};
    this.rows.clear();
  }

  render(
    a: SwingAnalysis,
    realTimes: readonly number[],
    corrections: PhaseCorrections,
    currentFrame: number,
  ): void {
    const { events } = a.phases;
    const contactMs = events.contact?.timeMs ?? null;
    this.frames = {};
    for (const name of PHASE_ORDER) {
      const e = events[name];
      if (e) this.frames[name] = frameAtMs(realTimes, e.timeMs);
    }

    // Markers under the scrub bar. Neighbours closer than ~4% of the bar
    // alternate between two rows so their labels don't overlap.
    const n = Math.max(realTimes.length - 1, 1);
    let lastAt = -1;
    let low = false;
    this.el.marks.replaceChildren(
      ...PHASE_ORDER.flatMap((name) => {
        const f = this.frames[name];
        if (f == null) return [];
        const at = f / n;
        low = at - lastAt < 0.04 ? !low : false;
        lastAt = at;
        const b = el(
          'button',
          `phase-mark${low ? ' low' : ''}${events[name]!.source === 'user' ? ' user' : ''}`,
          PHASE_SHORT[name],
        );
        b.type = 'button';
        b.style.setProperty('--at', String(at));
        b.title = `${phaseLabel(name)} — frame ${f + 1}`;
        b.setAttribute('aria-label', `Go to ${phaseLabel(name)}`);
        b.addEventListener('click', () => this.actions.goTo(f));
        return [b];
      }),
    );
    this.el.marks.hidden = this.el.marks.childElementCount === 0;

    // Review banner: why the phases need checking, then the detector's notes.
    const reasons = reviewReasons(events);
    const notes = a.detection.notes.filter((t) => !/^(Missing|Phases out of order)/.test(t));
    this.el.review.replaceChildren();
    if (reasons.length || notes.length) {
      if (reasons.length) {
        this.el.review.append(el('strong', undefined, 'Check these phases'));
      }
      const ul = el('ul');
      for (const r of reasons) ul.append(el('li', undefined, r));
      for (const t of notes) ul.append(el('li', 'muted', t));
      this.el.review.append(ul);
    }
    this.el.review.hidden = !reasons.length && !notes.length;

    // The list.
    this.rows.clear();
    this.el.list.replaceChildren(
      ...PHASE_ORDER.map((name) => {
        const li = el('li');
        const e = events[name];
        const f = this.frames[name];
        const when = el('span', `phase-when${e ? '' : ' missing'}`);
        if (e && f != null) {
          const rel =
            name === 'contact' ? '' : ` · ${formatRelativeToContact(e.timeMs, contactMs)}`;
          when.textContent = `Frame ${f + 1}${rel}`;
          const src = el(
            'span',
            `src${e.source === 'user' ? ' user' : ''}`,
            e.source === 'user' ? 'You' : 'Auto',
          );
          when.append(src);
        } else {
          when.textContent = 'Not found';
        }
        const actions = el('span', 'phase-actions');
        const go = el('button', 'btn-outline small', 'Go');
        go.type = 'button';
        go.disabled = f == null;
        go.setAttribute('aria-label', `Go to ${phaseLabel(name)}`);
        go.addEventListener('click', () => f != null && this.actions.goTo(f));
        const set = el('button', 'btn-outline small', 'Set');
        set.type = 'button';
        set.setAttribute('aria-label', `Set ${phaseLabel(name)} to this frame`);
        set.addEventListener('click', () => this.actions.set(name));
        actions.append(go, set);
        if (corrections[name] != null) {
          const reset = el('button', 'btn-outline small', 'Auto');
          reset.type = 'button';
          reset.setAttribute('aria-label', `Use the automatic ${phaseLabel(name)}`);
          reset.addEventListener('click', () => this.actions.reset(name));
          actions.append(reset);
        }
        li.append(el('span', 'phase-name', phaseLabel(name)), when, actions);
        this.rows.set(name, li);
        return li;
      }),
    );
    this.highlight(currentFrame);
  }

  /** Mark the phases that fall on the frame being shown. */
  highlight(frame: number): void {
    for (const [name, li] of this.rows) li.classList.toggle('current', this.frames[name] === frame);
  }
}
