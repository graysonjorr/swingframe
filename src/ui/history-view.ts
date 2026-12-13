/**
 * History: saved swings (newest first, optionally one hitter), delete,
 * CSV export, JSON backup and restore. Everything stays on this device.
 */
import { tagSummary } from '../analysis/context';
import type { Player, SwingRecord } from '../model/types';
import { APP_VERSION } from '../model/version';
import { makeBackup, parseBackup } from '../storage/backup';
import { swingsToCsv } from '../storage/csv';
import type { SwingStore } from '../storage/db';
import { HEADLINE, showMetric } from './format';

export interface HistoryElements {
  section: HTMLElement;
  filter: HTMLSelectElement;
  count: HTMLElement;
  list: HTMLOListElement;
  empty: HTMLElement;
  exportCsv: HTMLButtonElement;
  backup: HTMLButtonElement;
  restore: HTMLInputElement;
  status: HTMLElement;
  storageNote: HTMLElement;
}

const QUALITY_TEXT: Record<SwingRecord['quality']['overall'], string> = {
  good: 'Good data',
  fair: 'Fair data',
  poor: 'Poor data',
};

const today = () => new Date().toISOString().slice(0, 10);

/** Save text as a file download (stays on this device). */
function download(text: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export class HistoryView {
  private readonly el: HistoryElements;
  private readonly onRestored: () => void;
  /** Called after swings are deleted or restored. */
  onChanged: () => void = () => undefined;
  private store: SwingStore | null = null;
  private players: Player[] = [];
  private swings: SwingRecord[] = [];

  constructor(el: HistoryElements, onRestored: () => void) {
    this.el = el;
    this.onRestored = onRestored;
    el.filter.addEventListener('change', () => void this.refresh());
    el.exportCsv.addEventListener('click', () => this.exportCsv());
    el.backup.addEventListener('click', () => void this.backup());
    el.restore.addEventListener('change', () => {
      const file = el.restore.files?.[0];
      el.restore.value = ''; // so choosing the same file again still fires
      if (file) void this.restore(file);
    });
  }

  async load(store: SwingStore | null): Promise<void> {
    this.store = store;
    this.el.section.hidden = !store;
    if (!store) return;
    await this.describeStorage();
    await this.refresh();
  }

  /** Re-read hitters and swings and redraw. */
  async refresh(): Promise<void> {
    if (!this.store) return;
    this.players = await this.store.listPlayers();
    const chosen = this.el.filter.value;
    this.fillFilter(this.players.some((p) => p.id === chosen) ? chosen : '');
    this.swings = await this.store.listSwings(this.el.filter.value || undefined);
    this.render();
  }

  /**
   * Ask the browser to keep this site's data (not evicted under storage
   * pressure or, on Safari, after 7 days without a visit). Called on the
   * first save; the browser may decide without asking the user.
   */
  async requestPersistence(): Promise<void> {
    try {
      if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
        await navigator.storage.persist();
      }
    } catch {
      // Not supported: the note already recommends backups.
    }
    await this.describeStorage();
  }

  private async describeStorage(): Promise<void> {
    const persisted = await Promise.resolve(navigator.storage?.persisted?.()).catch(() => false);
    this.el.storageNote.textContent = persisted
      ? 'Saved in this browser on this device only — videos are never saved. The browser has agreed to keep this data, but back up now and then.'
      : 'Saved in this browser on this device only — videos are never saved. Browsers can clear site data (Safari after 7 days without a visit, unless the site is added to the Home Screen), so back up regularly.';
  }

  private fillFilter(value: string): void {
    const opt = (v: string, text: string) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = text;
      return o;
    };
    this.el.filter.replaceChildren(
      opt('', 'All hitters'),
      ...this.players.map((p) => opt(p.id, p.name)),
    );
    this.el.filter.value = value;
  }

  private render(): void {
    const names = new Map(this.players.map((p) => [p.id, p.name]));
    const all = !this.el.filter.value;
    const n = this.swings.length;
    this.el.count.textContent = `${n} ${n === 1 ? 'swing' : 'swings'}`;
    this.el.empty.hidden = n > 0;
    this.el.exportCsv.disabled = n === 0;
    this.el.list.replaceChildren(
      ...this.swings.map((s) => {
        const li = document.createElement('li');
        li.className = 'history-item';

        const head = document.createElement('div');
        head.className = 'history-head';
        const when = document.createElement('span');
        when.className = 'history-when';
        when.textContent =
          formatWhen(s.createdAt) + (all ? ` · ${names.get(s.playerId) ?? 'Unknown hitter'}` : '');
        const quality = document.createElement('span');
        quality.className = `history-quality ${s.quality.overall}`;
        quality.textContent = QUALITY_TEXT[s.quality.overall];
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn-outline small';
        del.textContent = 'Delete';
        del.setAttribute('aria-label', `Delete swing from ${formatWhen(s.createdAt)}`);
        del.addEventListener('click', () => void this.delete(s));
        head.append(when, del);

        const tags = document.createElement('p');
        tags.className = 'history-tags';
        const side = s.video.batterHandedness === 'R' ? 'Bats right' : 'Bats left';
        tags.append(quality, [side, tagSummary(s) || 'No tags'].join(' · '));

        const metrics = document.createElement('dl');
        metrics.className = 'history-metrics';
        const contactMs = s.phases.events.contact?.timeMs ?? null;
        for (const spec of HEADLINE) {
          const shown = showMetric(spec, s.mechanics, contactMs);
          const wrap = document.createElement('div');
          const dt = document.createElement('dt');
          dt.textContent = spec.short;
          const dd = document.createElement('dd');
          dd.textContent = shown.text;
          if (shown.confidence === 'low') {
            dd.classList.add('low');
            dd.title = shown.note ?? 'Low confidence';
          }
          wrap.append(dt, dd);
          metrics.append(wrap);
        }
        li.append(head, tags, metrics);
        return li;
      }),
    );
  }

  private setStatus(text: string, isError = false): void {
    this.el.status.textContent = text;
    this.el.status.classList.toggle('warn', isError);
  }

  private async delete(s: SwingRecord): Promise<void> {
    if (!this.store) return;
    if (!confirm(`Delete the swing from ${formatWhen(s.createdAt)}? This can’t be undone.`)) return;
    await this.store.deleteSwing(s.id);
    this.setStatus('Swing deleted.');
    await this.refresh();
    this.onChanged();
  }

  private exportCsv(): void {
    const filtered = this.players.find((p) => p.id === this.el.filter.value);
    const suffix = filtered ? `-${filtered.name.replace(/[^\w-]+/g, '_')}` : '';
    download(
      swingsToCsv(this.swings, this.players),
      `swingframe-swings${suffix}-${today()}.csv`,
      'text/csv',
    );
    this.setStatus(`Exported ${this.swings.length} swings as CSV.`);
  }

  private async backup(): Promise<void> {
    if (!this.store) return;
    const contents = await this.store.exportAll();
    download(
      JSON.stringify(makeBackup(contents, APP_VERSION)),
      `swingframe-backup-${today()}.json`,
      'application/json',
    );
    this.setStatus(
      `Backed up ${contents.players.length} hitters and ${contents.swings.length} swings. Keep the file somewhere safe — it contains the hitters’ names.`,
    );
  }

  private async restore(file: File): Promise<void> {
    if (!this.store) return;
    let parsed;
    try {
      parsed = parseBackup(
        await file.text(),
        this.players.map((p) => p.id),
      );
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : String(err), true);
      return;
    }
    const { players, swings, skipped } = parsed;
    if (players.length + swings.length === 0) {
      this.setStatus('Nothing to restore in that file.', true);
      return;
    }
    if (
      !confirm(
        `Restore ${players.length} hitters and ${swings.length} swings from this backup? ` +
          'Hitters and swings already here are kept; any that are also in the backup are replaced by the backup’s copy.',
      )
    ) {
      return;
    }
    try {
      const r = await this.store.importAll(parsed);
      const replaced = r.replacedSwings ? ` (${r.replacedSwings} replaced)` : '';
      const skip = skipped.length
        ? ` Skipped ${skipped.length} damaged ${skipped.length === 1 ? 'item' : 'items'}: ${skipped.slice(0, 3).join('; ')}${skipped.length > 3 ? '…' : ''}`
        : '';
      if (skipped.length) console.warn('Backup items skipped:', skipped);
      this.setStatus(`Restored ${r.players} hitters and ${r.swings} swings${replaced}.${skip}`);
    } catch (err) {
      this.setStatus(
        `Restore failed, nothing was changed: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
      return;
    }
    await this.refresh();
    this.onRestored();
    this.onChanged();
  }
}
