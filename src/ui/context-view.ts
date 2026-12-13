/**
 * Swing context tags as tap-chips. One chip per value; tapping the selected
 * chip clears it ("not tagged"). Pitch type and timing are hidden for tee work.
 */
import {
  CONTACT_LABELS,
  DRILL_LABELS,
  PITCH_LABELS,
  TIMING_LABELS,
  hasPitch,
  withDrill,
} from '../analysis/context';
import type { SwingContext } from '../analysis/context';

interface Group {
  key: keyof SwingContext;
  title: string;
  labels: Record<string, string>;
  /** The "nothing selected" value for this field. */
  none: SwingContext[keyof SwingContext];
}

const GROUPS: Group[] = [
  { key: 'drillType', title: 'Drill', labels: DRILL_LABELS, none: null },
  { key: 'pitchType', title: 'Pitch', labels: PITCH_LABELS, none: null },
  { key: 'timing', title: 'Timing', labels: TIMING_LABELS, none: 'unknown' },
  { key: 'contact', title: 'Contact', labels: CONTACT_LABELS, none: 'unknown' },
];

export class ContextView {
  private readonly root: HTMLElement;
  private readonly onChange: (ctx: SwingContext) => void;
  private ctx: SwingContext;

  constructor(root: HTMLElement, initial: SwingContext, onChange: (ctx: SwingContext) => void) {
    this.root = root;
    this.ctx = initial;
    this.onChange = onChange;
    this.render();
  }

  get context(): SwingContext {
    return this.ctx;
  }

  set(ctx: SwingContext): void {
    this.ctx = ctx;
    this.render();
  }

  private pick(group: Group, value: string): void {
    const next = this.ctx[group.key] === value ? group.none : value;
    this.ctx =
      group.key === 'drillType'
        ? withDrill(this.ctx, next as SwingContext['drillType'])
        : { ...this.ctx, [group.key]: next };
    this.render();
    this.onChange(this.ctx);
  }

  private render(): void {
    const showPitch = hasPitch(this.ctx.drillType);
    this.root.replaceChildren(
      ...GROUPS.filter((g) => showPitch || (g.key !== 'pitchType' && g.key !== 'timing')).map(
        (g) => {
          const row = document.createElement('div');
          row.className = 'context-row';
          row.setAttribute('role', 'group');
          row.setAttribute('aria-label', g.title);
          const title = document.createElement('span');
          title.className = 'setting-label';
          title.textContent = g.title;
          const chips = document.createElement('div');
          chips.className = 'chips';
          for (const [value, label] of Object.entries(g.labels)) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'chip';
            b.textContent = label;
            const on = this.ctx[g.key] === value;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', String(on));
            b.addEventListener('click', () => this.pick(g, value));
            chips.append(b);
          }
          row.append(title, chips);
          return row;
        },
      ),
    );
  }
}
