import { create } from 'zustand';
import { prefsRepository } from '@/db/prefsRepository';
import { normalizeQty } from '@/lib/quantity';
import { useCartStore, type CartLine } from '@/stores/cartStore';

export const CART_DRAFT_CAP = 8;

export type CartDraft = {
  id: string;
  createdAt: string;
  lines: CartLine[];
};

export type HoldResult =
  | { ok: true; draft: CartDraft }
  | { ok: false; reason: 'empty' | 'at_cap' };

export type RestoreResult =
  | { ok: true; swapped: boolean }
  | { ok: false; reason: 'missing' | 'at_cap' };

type State = {
  drafts: CartDraft[];
  hydrated: boolean;
  hydrate: () => Promise<void>;
  holdActiveCart: () => Promise<HoldResult>;
  restoreDraft: (id: string) => Promise<RestoreResult>;
  discardDraft: (id: string) => Promise<void>;
};

function snapshotLines(lines: CartLine[]): CartLine[] {
  return lines.map((line) => ({
    key: line.key,
    product: { ...line.product },
    quantity: normalizeQty(line.quantity),
  }));
}

function isCartLine(value: unknown): value is CartLine {
  if (!value || typeof value !== 'object') return false;
  const row = value as CartLine;
  return (
    typeof row.key === 'string' &&
    typeof row.quantity === 'number' &&
    row.product != null &&
    typeof row.product === 'object' &&
    typeof row.product.id === 'string' &&
    typeof row.product.name === 'string' &&
    typeof row.product.price === 'number'
  );
}

function isCartDraft(value: unknown): value is CartDraft {
  if (!value || typeof value !== 'object') return false;
  const row = value as CartDraft;
  return (
    typeof row.id === 'string' &&
    typeof row.createdAt === 'string' &&
    Array.isArray(row.lines) &&
    row.lines.every(isCartLine)
  );
}

function sanitizeDrafts(value: unknown): CartDraft[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isCartDraft).slice(0, CART_DRAFT_CAP);
}

async function persist(drafts: CartDraft[]): Promise<void> {
  await prefsRepository.set(prefsRepository.keys.cartDrafts, drafts);
}

export function draftSubtotal(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.product.price * normalizeQty(line.quantity), 0);
}

export function draftItemCount(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + normalizeQty(line.quantity), 0);
}

export function formatDraftTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatDraftChipLabel(draft: CartDraft): string {
  const items = draft.lines.length;
  const total = draftSubtotal(draft.lines);
  const time = formatDraftTime(draft.createdAt);
  const base = `${items} item${items === 1 ? '' : 's'} · GHS ${total.toFixed(2)}`;
  return time ? `${base} · ${time}` : base;
}

export const useCartDraftsStore = create<State>((set, get) => ({
  drafts: [],
  hydrated: false,

  hydrate: async () => {
    const stored = await prefsRepository.get<unknown>(prefsRepository.keys.cartDrafts);
    set({ drafts: sanitizeDrafts(stored), hydrated: true });
  },

  holdActiveCart: async () => {
    const lines = useCartStore.getState().lines;
    if (!lines.length) return { ok: false, reason: 'empty' };

    const drafts = get().drafts;
    if (drafts.length >= CART_DRAFT_CAP) return { ok: false, reason: 'at_cap' };

    const draft: CartDraft = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      lines: snapshotLines(lines),
    };
    const next = [draft, ...drafts];
    await persist(next);
    useCartStore.getState().clear();
    set({ drafts: next, hydrated: true });
    return { ok: true, draft };
  },

  restoreDraft: async (id) => {
    const drafts = get().drafts;
    const target = drafts.find((draft) => draft.id === id);
    if (!target) return { ok: false, reason: 'missing' };

    const active = useCartStore.getState().lines;
    let nextDrafts = drafts.filter((draft) => draft.id !== id);
    let swapped = false;

    if (active.length > 0) {
      if (nextDrafts.length >= CART_DRAFT_CAP) return { ok: false, reason: 'at_cap' };
      const parked: CartDraft = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        lines: snapshotLines(active),
      };
      nextDrafts = [parked, ...nextDrafts];
      swapped = true;
    }

    await persist(nextDrafts);
    set({ drafts: nextDrafts, hydrated: true });
    useCartStore.getState().replaceLines(snapshotLines(target.lines));
    await useCartStore.getState().rehydrateFromDb();
    return { ok: true, swapped };
  },

  discardDraft: async (id) => {
    const next = get().drafts.filter((draft) => draft.id !== id);
    await persist(next);
    set({ drafts: next, hydrated: true });
  },
}));
