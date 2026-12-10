import { beforeEach, describe, expect, it } from 'vitest';
import { prefsRepository } from '@/db/prefsRepository';
import { db, type Product } from '@/db/schema';
import { CART_DRAFT_CAP, useCartDraftsStore } from '@/stores/cartDraftsStore';
import { useCartStore } from '@/stores/cartStore';

function row(partial: Partial<Product> & { id: string; name: string; price: number }): Product {
  return {
    barcode: null,
    sku: null,
    cost_price: null,
    stock_quantity: 1,
    category_id: null,
    is_temporary: 0,
    auto_convert_json: null,
    synced_at: null,
    updated_at: 'now',
    ...partial,
  };
}

describe('cartDraftsStore', () => {
  beforeEach(async () => {
    useCartStore.getState().clear();
    useCartDraftsStore.setState({ drafts: [], hydrated: false });
    await db.delete();
    await db.open();
  });

  it('holds the active cart, clears it, and persists the draft', async () => {
    const item = row({ id: 'a', name: 'Rice', price: 4 });
    useCartStore.getState().addProduct(item);
    useCartStore.getState().addProduct(item);

    const result = await useCartDraftsStore.getState().holdActiveCart();
    expect(result.ok).toBe(true);
    expect(useCartStore.getState().lines).toEqual([]);
    expect(useCartDraftsStore.getState().drafts).toHaveLength(1);
    expect(useCartDraftsStore.getState().drafts[0].lines[0].quantity).toBe(2);

    const stored = await prefsRepository.get(prefsRepository.keys.cartDrafts);
    expect(Array.isArray(stored)).toBe(true);
    expect((stored as unknown[]).length).toBe(1);
  });

  it('refuses hold when the cart is empty or at cap', async () => {
    expect(await useCartDraftsStore.getState().holdActiveCart()).toEqual({ ok: false, reason: 'empty' });

    for (let i = 0; i < CART_DRAFT_CAP; i += 1) {
      useCartStore.getState().addProduct(row({ id: `p${i}`, name: `Item ${i}`, price: 1 }));
      const held = await useCartDraftsStore.getState().holdActiveCart();
      expect(held.ok).toBe(true);
    }

    useCartStore.getState().addProduct(row({ id: 'extra', name: 'Extra', price: 2 }));
    expect(await useCartDraftsStore.getState().holdActiveCart()).toEqual({ ok: false, reason: 'at_cap' });
    expect(useCartStore.getState().lines).toHaveLength(1);
  });

  it('restores a draft into an empty cart', async () => {
    useCartStore.getState().addProduct(row({ id: 'a', name: 'Rice', price: 4 }));
    const held = await useCartDraftsStore.getState().holdActiveCart();
    if (!held.ok) throw new Error('expected hold');

    await db.products.put(row({ id: 'a', name: 'Rice fresh', price: 5, stock_quantity: 9 }));
    const restored = await useCartDraftsStore.getState().restoreDraft(held.draft.id);
    expect(restored).toEqual({ ok: true, swapped: false });
    expect(useCartDraftsStore.getState().drafts).toHaveLength(0);
    expect(useCartStore.getState().lines).toHaveLength(1);
    expect(useCartStore.getState().lines[0].product.name).toBe('Rice fresh');
    expect(useCartStore.getState().lines[0].product.price).toBe(5);
  });

  it('swaps when restoring while the active cart has items', async () => {
    useCartStore.getState().addProduct(row({ id: 'a', name: 'Held', price: 4 }));
    const held = await useCartDraftsStore.getState().holdActiveCart();
    if (!held.ok) throw new Error('expected hold');

    useCartStore.getState().addProduct(row({ id: 'b', name: 'Active', price: 7 }));
    await db.products.put(row({ id: 'a', name: 'Held', price: 4 }));
    await db.products.put(row({ id: 'b', name: 'Active', price: 7 }));

    const restored = await useCartDraftsStore.getState().restoreDraft(held.draft.id);
    expect(restored).toEqual({ ok: true, swapped: true });
    expect(useCartStore.getState().lines[0].product.id).toBe('a');
    expect(useCartDraftsStore.getState().drafts).toHaveLength(1);
    expect(useCartDraftsStore.getState().drafts[0].lines[0].product.id).toBe('b');
  });

  it('discards a draft and hydrates from prefs', async () => {
    useCartStore.getState().addProduct(row({ id: 'a', name: 'Rice', price: 4 }));
    const held = await useCartDraftsStore.getState().holdActiveCart();
    if (!held.ok) throw new Error('expected hold');

    await useCartDraftsStore.getState().discardDraft(held.draft.id);
    expect(useCartDraftsStore.getState().drafts).toHaveLength(0);

    useCartStore.getState().addProduct(row({ id: 'b', name: 'Oil', price: 8 }));
    await useCartDraftsStore.getState().holdActiveCart();
    useCartDraftsStore.setState({ drafts: [], hydrated: false });
    await useCartDraftsStore.getState().hydrate();
    expect(useCartDraftsStore.getState().drafts).toHaveLength(1);
    expect(useCartDraftsStore.getState().drafts[0].lines[0].product.id).toBe('b');
  });
});
