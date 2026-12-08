import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { AppDB, useDb, db } from '../src/db/db';
import * as S from '../src/state/store';
import { computeWeeklyReport } from '../src/lib/reports';
import { weekOf } from '../src/lib/week';

let n = 0;
async function fresh() {
  useDb(new AppDB(`edit-${++n}`));
  await S.init();
  return S.getState();
}
const byName = (name: string) => S.getState().products.find((p) => p.listName === name)!;

describe('editing a finalized order updates the same order', () => {
  it('edit → add products → Update Order: one order in history, same number and date, earlier version kept', async () => {
    await fresh();
    const store = await S.saveStore({ name: 'Corner Mart', address: '5 Elm St', isNew: true });
    await S.selectStore(store.id);
    const coke = byName('COKE 20OZ 24CT');
    const monster = byName('MONSTER GREEN 16OZ 24CT');
    S.setQty(coke.id, 2);
    const first = await S.finalizeOrder(store.id);
    expect(first.newStoreFirstOrder).toBe(true);
    const seq = S.getState().settings.orderSeq;
    // later the store asks for more
    await S.editOrder(first);
    expect(S.getState().editing.get(store.id)).toBe(first.id);
    expect(S.currentLines().map((l) => [l.productId, l.qty])).toEqual([[coke.id, 2]]);
    S.setQty(monster.id, 3);
    S.setNote(monster.id, '30 cent discount');
    const second = await S.finalizeOrder(store.id);
    expect(second.orderNo).toBe(first.orderNo);
    expect(second.createdAt).toBe(first.createdAt);
    expect(second).toMatchObject({ rootId: first.id, revision: 1, prevId: first.id, newStoreFirstOrder: true });
    expect(S.getState().settings.orderSeq).toBe(seq); // no new order number used
    expect(S.getState().editing.has(store.id)).toBe(false);
    // the earlier version is unchanged
    expect((await S.getOrder(first.id))!.lines).toHaveLength(1);
    // history shows the order once (the latest version)
    const list = await S.listOrders();
    expect(list.map((o) => o.id)).toEqual([second.id]);
    expect((await S.listOrderVersions(first.id)).map((o) => o.revision ?? 0)).toEqual([0, 1]);
    // discount: 3 × (38.50 − 0.30) + 2 × 32.99
    expect(second.lines.find((l) => l.productId === monster.id)).toMatchObject({ discount: { perCaseCents: 30, fromNote: true }, lineTotalCents: 11460 });
    expect(second.totals).toMatchObject({ valueCents: 11460 + 6598, discountCents: 90, grossCents: 11550 + 6598 });
    // edit again from the old version → edits the latest
    await S.editOrder(first);
    expect(S.getState().editing.get(store.id)).toBe(second.id);
    S.setQty(coke.id, 0);
    const third = await S.finalizeOrder(store.id);
    expect(third).toMatchObject({ orderNo: first.orderNo, revision: 2, prevId: second.id, rootId: first.id });
    expect((await S.listOrders()).map((o) => o.id)).toEqual([third.id]);
    // weekly report: counted once, with the latest version's value
    const all = await db.orders.toArray();
    const r = computeWeeklyReport({ week: weekOf(first.createdAt), stores: S.getState().stores, orders: all, adjustments: [] });
    expect(r.ordersCount).toBe(1);
    expect(r.salesCents).toBe(11460);
  });

  it('stop editing keeps the order; a copy is a new order; a voided order cannot be edited', async () => {
    await fresh();
    const store = await S.saveStore({ name: 'Shop', address: '1 St' });
    await S.selectStore(store.id);
    const coke = byName('COKE 20OZ 24CT');
    S.setQty(coke.id, 1);
    const o = await S.finalizeOrder(store.id);
    await S.editOrder(o);
    S.cancelEdit(store.id);
    expect(S.currentLines()).toEqual([]);
    expect((await S.listOrders()).length).toBe(1);
    await S.copyOrderToDraft(o);
    expect(S.getState().editing.has(store.id)).toBe(false);
    const copy = await S.finalizeOrder(store.id);
    expect(copy.orderNo).not.toBe(o.orderNo);
    expect((await S.listOrders()).length).toBe(2);
    await S.voidOrder(copy.id, 'cancelled');
    await expect(S.editOrder(copy)).rejects.toThrow(/voided/);
  });
});
