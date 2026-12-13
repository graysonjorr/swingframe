/** The Mechanics section: headline tiles, clip notes and the full metric list. */
import type { SwingAnalysis } from '../analysis/swing';
import { formatNumber, ALL_METRICS, HEADLINE, showMetric, showSequence } from './format';
import type { Shown } from './format';

export interface MetricsViewElements {
  tiles: HTMLElement;
  notes: HTMLUListElement;
  groups: HTMLElement;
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

const CONF_TEXT = { low: 'Low confidence', unavailable: 'Not available' } as const;

function tile(label: string, shown: Shown, sub: string): HTMLElement {
  const t = el('div', `metric-tile ${shown.confidence}`);
  t.append(el('h3', undefined, label), el('p', 'metric-value', shown.text));
  if (shown.confidence !== 'ok') t.append(el('span', 'conf', CONF_TEXT[shown.confidence]));
  t.append(el('p', 'metric-note', shown.confidence !== 'ok' && shown.note ? shown.note : sub));
  return t;
}

export class MetricsView {
  private readonly el: MetricsViewElements;

  constructor(elements: MetricsViewElements) {
    this.el = elements;
  }

  clear(): void {
    this.el.tiles.replaceChildren();
    this.el.groups.replaceChildren();
    this.el.notes.replaceChildren();
    this.el.notes.hidden = true;
  }

  render(a: SwingAnalysis): void {
    const m = a.mechanics.mechanics;
    const contactMs = a.phases.events.contact?.timeMs ?? null;

    const seq = showSequence(m);
    const gaps = [m.sequence.gapPelvisTorsoMs.value, m.sequence.gapTorsoArmMs.value];
    const seqSub =
      gaps[0] != null && gaps[1] != null
        ? `Peaks ${formatNumber(gaps[0], 'ms')} then ${formatNumber(gaps[1], 'ms')} apart`
        : 'Pelvis → torso → arm';
    this.el.tiles.replaceChildren(
      ...HEADLINE.slice(0, 3).map((s) => tile(s.label, showMetric(s, m, contactMs), s.sub)),
      tile('Kinematic sequence', seq, seqSub),
      ...HEADLINE.slice(3).map((s) => tile(s.label, showMetric(s, m, contactMs), s.sub)),
    );

    const notes = a.mechanics.notes;
    this.el.notes.replaceChildren(
      ...notes.map((n) => {
        const li = el('li', 'info');
        li.append(el('span', 'tag', 'Note'), n);
        return li;
      }),
    );
    this.el.notes.hidden = notes.length === 0;

    this.el.groups.replaceChildren(
      ...ALL_METRICS.map((g) => {
        const section = el('div', 'metric-group');
        section.append(el('h3', undefined, g.title), el('p', undefined, g.about));
        if (g.title === 'Kinematic sequence') {
          section.append(row('Order', seq));
        }
        for (const item of g.items) section.append(row(item.label, showMetric(item, m, contactMs)));
        return section;
      }),
    );
  }
}

function row(label: string, shown: Shown): HTMLElement {
  const r = el('div', `metric-row ${shown.confidence}`);
  const value = el('span', 'metric-row-value');
  if (shown.confidence === 'low') value.append(el('span', 'conf', 'Low'));
  value.append(shown.text);
  r.append(el('span', undefined, label), value);
  if (shown.confidence !== 'ok' && shown.note) r.append(el('span', 'metric-note', shown.note));
  return r;
}
