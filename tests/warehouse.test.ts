import { describe, it, expect } from 'vitest';
import { compareWithOrder, nameScore, parseWarehouseLine, productLines } from '../src/lib/warehouse';
import type { Order } from '../src/types';

const order = (lines: [string, number, number | null, object?][]): Order => ({
  id: 'o1',
  orderNo: '20261208-0001',
  storeId: 's1',
  store: { name: 'Corner Mart', address: '', phone: '', manager: '' },
  rep: { name: 'Vishwak', phone: '' },
  company: { companyName: '', companyAddress: '', companyPhone: '' },
  lines: lines.map(([name, qty, priceCents, discount]) => ({ productId: name, name, unitsPerCase: null, priceCents, qty, note: '', lineTotalCents: null, ...(discount ? { discount } : {}) })),
  totals: { products: lines.length, cases: 0, valueCents: 0, unpricedLines: 0, unpricedCases: 0 },
  createdAt: 0,
});

describe('warehouse copy check', () => {
  it('reads cases, price per case and line total from a line', () => {
    expect(parseWarehouseLine('COKE 20OZ 24CT   2   32.99   65.98')).toEqual({ text: 'COKE 20OZ 24CT 2 32.99 65.98', qty: 2, unitCents: 3299, extCents: 6598 });
    expect(parseWarehouseLine('3 MONSTER GREEN 16 OZ 24CT $38.50 $115.50')).toMatchObject({ qty: 3, unitCents: 3850, extCents: 11550 });
    expect(parseWarehouseLine('SARATOGA STILL 28OZ 12CT GLASS 1 24.49')).toMatchObject({ qty: 1, unitCents: 2449, extCents: null });
    expect(parseWarehouseLine('PEPSI 2L 8CT  qty 4')).toMatchObject({ qty: 4, unitCents: null });
  });

  it('skips headers, addresses and totals', () => {
    const lines = productLines(['A2Z BEVERAGE DISTRIBUTORS', 'Invoice No: 55123', 'Phone: 954 899 5552', 'COKE 20OZ 24CT 2 32.99 65.98', 'Subtotal 65.98', 'TOTAL 65.98']);
    expect(lines.map((l) => l.text)).toEqual(['COKE 20OZ 24CT 2 32.99 65.98']);
  });

  it('names: same product written differently matches; a different size or product does not', () => {
    expect(nameScore('MONSTER GREEN 16OZ 24CT', 'MONSTER ENERGY GREEN 16 OZ 24/CS')).toBeGreaterThanOrEqual(0.6);
    expect(nameScore('COKE 20OZ 24CT', 'COKE 2L 8CT')).toBe(0);
    expect(nameScore('COKE 20OZ 24CT', 'PEPSI 20OZ 24CT')).toBe(0);
  });

  it('report: all good / cases changed / price changed / missing / extra item', () => {
    const o = order([
      ['COKE 20OZ 24CT', 2, 3299],
      ['MONSTER GREEN 16OZ 24CT', 3, 3850, { perCaseCents: 30 }],
      ['PEPSI 2L 8CT', 4, 2150],
      ['SARATOGA STILL 28OZ 12CT GLASS', 1, 2449],
    ]);
    const ok = compareWithOrder(o, productLines(['COKE 20OZ 24CT 2 32.99 65.98', 'MONSTER GREEN 16OZ 24CT 3 38.20 114.60', 'PEPSI 2L 8CT 4 21.50 86.00', 'SARATOGA STILL 28OZ 12CT GLASS 1 24.49 24.49']));
    expect(ok.issues).toBe(0);
    expect(ok.items.map((i) => i.status)).toEqual(['ok', 'ok', 'ok', 'ok']); // Monster at the discounted 38.20 is right
    const bad = compareWithOrder(o, productLines(['COKE 20OZ 24CT 1 32.99 32.99', 'MONSTER GREEN 16OZ 24CT 3 39.99 119.97', 'SARATOGA STILL 28OZ 12CT GLASS 1 24.49 24.49', 'RED BULL 8.4OZ 24CT 2 40.99 81.98']));
    expect(bad.items.map((i) => [i.name, i.status])).toEqual([
      ['COKE 20OZ 24CT', 'qty'],
      ['MONSTER GREEN 16OZ 24CT', 'price'],
      ['PEPSI 2L 8CT', 'missing'],
      ['SARATOGA STILL 28OZ 12CT GLASS', 'ok'],
    ]);
    expect(bad.items[0]).toMatchObject({ orderedQty: 2, sentQty: 1 });
    expect(bad.items[1]).toMatchObject({ ourPriceCents: 3820, theirPriceCents: 3999 });
    expect(bad.extras.map((e) => e.text)).toEqual(['RED BULL 8.4OZ 24CT 2 40.99 81.98']);
    expect(bad.issues).toBe(4);
  });
});
