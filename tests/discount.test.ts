import { describe, it, expect } from 'vitest';
import { discountLabel, lineMoney, parseDiscountNote } from '../src/lib/discount';

describe('discounts from notes (per case)', () => {
  it.each([
    ['30 cent discount', { perCaseCents: 30 }],
    ['give 30-cent discount', { perCaseCents: 30 }],
    ['30c off', { perCaseCents: 30 }],
    ['discount 25 cents', { perCaseCents: 25 }],
    ['$0.30 off', { perCaseCents: 30 }],
    ['.50 discount', { perCaseCents: 50 }],
    ['$1 off per case', { perCaseCents: 100 }],
    ['discount $2.00', { perCaseCents: 200 }],
    ['give 1 case', { freeCases: 1 }],
    ['2 cases free', { freeCases: 2 }],
    ['1 free', { freeCases: 1 }],
    ['buy 10 get 1 free', { freeCases: 1 }],
    ['change price from 38.50 to 36.00', { priceCents: 3600 }],
    ['price 36', { priceCents: 3600 }],
    ['sell at $36.50', { priceCents: 3650 }],
    ['30 cent discount and give 1 case', { perCaseCents: 30, freeCases: 1 }],
  ])('%s', (note, want) => {
    expect(parseDiscountNote(note)).toEqual({ ...want, fromNote: true });
  });

  it.each(['2 Coke, 1 Sprite', 'deliver Monday', 'flavors: mango, peach', 'call manager 9am', ''])('no money in "%s"', (note) => {
    expect(parseDiscountNote(note)).toBeNull();
  });

  it('line money: price per case, discount, line total', () => {
    expect(lineMoney(3850, 10, null)).toEqual({ gross: 38500, net: 38500, discount: 0 });
    expect(lineMoney(3850, 10, { perCaseCents: 30 })).toEqual({ gross: 38500, net: 38200, discount: 300 }); // $0.30 × 10 cases
    expect(lineMoney(3850, 10, { freeCases: 1 })).toEqual({ gross: 38500, net: 34650, discount: 3850 });
    expect(lineMoney(3850, 10, { priceCents: 3600 })).toEqual({ gross: 38500, net: 36000, discount: 2500 });
    expect(lineMoney(3850, 10, { perCaseCents: 30, freeCases: 1 })).toEqual({ gross: 38500, net: 34380, discount: 4120 }); // 9 paid × 38.20
    expect(lineMoney(null, 3, { priceCents: 2000 })).toEqual({ gross: 6000, net: 6000, discount: 0 }); // special price fills a missing price
    expect(lineMoney(null, 3, null)).toEqual({ gross: null, net: null, discount: 0 });
    expect(discountLabel({ perCaseCents: 30, freeCases: 1 })).toBe('$0.30/case off · 1 free');
  });
});
