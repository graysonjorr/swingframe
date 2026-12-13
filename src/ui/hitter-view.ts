/**
 * Hitter picker: choose a saved hitter, add one, or edit one. Hitters are
 * stored in IndexedDB on this device; the last one chosen is remembered.
 */
import { BATS_LABELS } from '../analysis/context';
import { newPlayer } from '../model/defaults';
import type { Bats, Player } from '../model/types';
import type { SwingStore } from '../storage/db';

const LAST_PLAYER_KEY = 'swingframe.lastPlayerId';
const NEW = '__new';
export const MAX_NAME_LENGTH = 40;

export interface HitterElements {
  select: HTMLSelectElement;
  edit: HTMLButtonElement;
  hint: HTMLElement;
  form: HTMLFormElement;
  formTitle: HTMLElement;
  name: HTMLInputElement;
  batsButtons: HTMLButtonElement[];
  cancel: HTMLButtonElement;
  remove: HTMLButtonElement;
  error: HTMLElement;
}

const remember = (id: string | null) => {
  try {
    if (id) localStorage.setItem(LAST_PLAYER_KEY, id);
    else localStorage.removeItem(LAST_PLAYER_KEY);
  } catch {
    // Storage can be blocked (private browsing); remembering is optional.
  }
};
const recall = (): string | null => {
  try {
    return localStorage.getItem(LAST_PLAYER_KEY);
  } catch {
    return null;
  }
};

export class HitterView {
  private readonly el: HitterElements;
  private store: SwingStore | null = null;
  private readonly onChange: (player: Player | null) => void;
  /** Called after a hitter is added, edited or deleted. */
  onListChanged: () => void = () => undefined;
  private players: Player[] = [];
  private current: Player | null = null;
  /** The player being edited; null while adding a new one. */
  private editing: Player | null = null;
  private formBats: Bats = 'R';

  constructor(el: HitterElements, onChange: (player: Player | null) => void) {
    this.el = el;
    this.onChange = onChange;
    el.select.disabled = true; // until load()

    el.select.addEventListener('change', () => {
      if (el.select.value === NEW) {
        this.fillSelect(); // put the selection back until the new hitter is saved
        this.openForm(null);
        return;
      }
      this.choose(this.players.find((p) => p.id === el.select.value) ?? null);
    });
    el.edit.addEventListener('click', () => {
      if (this.current) this.openForm(this.current);
    });
    for (const b of el.batsButtons) {
      b.addEventListener('click', () => this.setFormBats(b.dataset.bats as Bats));
    }
    el.name.addEventListener('input', () => (el.error.textContent = ''));
    el.cancel.addEventListener('click', () => this.closeForm());
    el.remove.addEventListener('click', () => void this.remove());
    el.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.save();
    });
  }

  get player(): Player | null {
    return this.current;
  }

  /** Load saved hitters (null store: storage unavailable) and restore the last one chosen. */
  async load(store: SwingStore | null): Promise<void> {
    this.store = store;
    if (!store) {
      this.el.select.disabled = true;
      this.el.edit.hidden = true;
      this.el.hint.textContent =
        'This browser isn’t letting the site save data (private browsing?), so hitters can’t be saved.';
      this.el.hint.classList.add('warn');
      return;
    }
    this.players = await store.listPlayers();
    this.el.select.disabled = false;
    const last = recall();
    this.choose(this.players.find((p) => p.id === last) ?? null);
  }

  /** Re-read hitters (after a restore), keeping the current choice if it still exists. */
  async reload(): Promise<void> {
    if (!this.store) return;
    this.players = await this.store.listPlayers();
    this.choose(this.players.find((p) => p.id === this.current?.id) ?? null);
  }

  setDisabled(disabled: boolean): void {
    this.el.select.disabled = disabled || !this.store;
    this.el.edit.disabled = disabled;
  }

  private choose(player: Player | null): void {
    this.current = player;
    remember(player?.id ?? null);
    this.fillSelect();
    this.el.edit.hidden = !player;
    this.el.hint.textContent = player
      ? `Bats ${BATS_LABELS[player.bats].toLowerCase()} · saved on this device only.`
      : 'Optional for now; needed to save swings. A first name or initials is enough.';
    this.onChange(player);
  }

  private fillSelect(): void {
    const opt = (value: string, text: string) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = text;
      return o;
    };
    this.el.select.replaceChildren(
      opt('', this.players.length ? 'Choose a hitter' : 'No hitters yet'),
      ...this.players.map((p) => opt(p.id, `${p.name} (${p.bats})`)),
      opt(NEW, '+ New hitter…'),
    );
    this.el.select.value = this.current?.id ?? '';
  }

  private setFormBats(bats: Bats): void {
    this.formBats = bats;
    for (const b of this.el.batsButtons) {
      const on = b.dataset.bats === bats;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }

  private openForm(player: Player | null): void {
    this.editing = player;
    this.el.formTitle.textContent = player ? 'Edit hitter' : 'New hitter';
    this.el.name.value = player?.name ?? '';
    this.el.error.textContent = '';
    this.setFormBats(player?.bats ?? 'R');
    this.el.remove.hidden = !player;
    this.el.form.hidden = false;
    this.el.name.focus();
  }

  private closeForm(): void {
    this.el.form.hidden = true;
    this.editing = null;
  }

  private async save(): Promise<void> {
    if (!this.store) return;
    const name = this.el.name.value.trim();
    if (!name) {
      this.el.error.textContent = 'Enter a name.';
      return;
    }
    const player: Player = this.editing
      ? { ...this.editing, name, bats: this.formBats }
      : newPlayer(name, this.formBats);
    try {
      await this.store.savePlayer(player);
    } catch (err) {
      this.el.error.textContent = `Couldn’t save: ${err instanceof Error ? err.message : String(err)}`;
      return;
    }
    this.players = await this.store.listPlayers();
    this.closeForm();
    this.choose(player);
    this.onListChanged();
  }

  private async remove(): Promise<void> {
    const player = this.editing;
    if (!this.store || !player) return;
    const n = (await this.store.listSwings(player.id)).length;
    const swings = n === 0 ? '' : ` and their ${n} saved ${n === 1 ? 'swing' : 'swings'}`;
    if (!confirm(`Delete ${player.name}${swings}? This can’t be undone.`)) return;
    await this.store.deletePlayer(player.id);
    this.players = await this.store.listPlayers();
    this.closeForm();
    this.choose(this.current?.id === player.id ? null : this.current);
    this.onListChanged();
  }
}
