/**
 * Discounts on an order line (owner request 2026-12-08). All money in integer cents.
 *  - perCaseCents: $ off every PAID case ("30 cent discount" = 30¢ off per case — the owner's rule)
 *  - freeCases:    cases given free ("give 1 case", "1 free")
 *  - priceCents:   a special case price for this order ("change price from 38.50 to 36.00")
 * The line still shows the catalog price per case; Discount = what comes off; Line Total = what the store pays.
 */
export interface LineDiscount {
  perCaseCents?: number;
  freeCases?: number;
  priceCents?: number;
  fromNote?: boolean; // filled in automatically from the line's note
}

export interface LineMoney {
  gross: number | null; // price × cases (before discount); null = no price at all
  net: number | null; // what the store pays for the line; null = no price
  discount: number; // gross − net (≥ 0)
}

export function hasDiscount(d?: LineDiscount | null): d is LineDiscount {
  return !!d && ((d.perCaseCents ?? 0) > 0 || (d.freeCases ?? 0) > 0 || d.priceCents != null);
}

/** Line money: the special price (if any) replaces the case price; free cases are not charged; the per-case discount comes off each paid case. */
export function lineMoney(priceCents: number | null, qty: number, d?: LineDiscount | null): LineMoney {
  const base = priceCents ?? d?.priceCents ?? null;
  if (base == null || !(qty > 0)) return { gross: base == null ? null : 0, net: base == null ? null : 0, discount: 0 };
  const gross = base * qty;
  if (!hasDiscount(d)) return { gross, net: gross, discount: 0 };
  const eff = d.priceCents ?? base;
  const paid = Math.max(0, qty - Math.max(0, Math.floor(d.freeCases ?? 0)));
  const net = Math.max(0, eff - Math.max(0, d.perCaseCents ?? 0)) * paid;
  return { gross, net, discount: Math.max(0, gross - net) };
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

/** Short words for the Discount column, e.g. "$0.30/case off · 1 free". */
export function discountLabel(d?: LineDiscount | null): string {
  if (!hasDiscount(d)) return '';
  const parts: string[] = [];
  if (d.priceCents != null) parts.push(`price ${money(d.priceCents)}`);
  if ((d.perCaseCents ?? 0) > 0) parts.push(`${money(d.perCaseCents!)}/case off`);
  if ((d.freeCases ?? 0) > 0) parts.push(`${d.freeCases} free`);
  return parts.join(' · ');
}

const toCents = (s: string) => Math.round(parseFloat(s) * 100);

/**
 * Reads a discount from a note written in plain words. Returns null when the note has nothing about money.
 * Examples: "30 cent discount", "30c off", "$0.30 off", ".50 discount", "give 1 case", "2 cases free",
 * "buy 10 get 1 free", "change price from 38.50 to 36.00", "price 36", "sell at $36.00".
 */
export function parseDiscountNote(note: string): LineDiscount | null {
  const t = ` ${note.toLowerCase().replace(/[,]/g, ' ').replace(/\s+/g, ' ')} `;
  const d: LineDiscount = {};
  // special price
  const from = /from\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*to\s*\$?\s*(\d+(?:\.\d{1,2})?)/.exec(t);
  const price =
    from?.[2] ??
    /\bprice\s*(?:is|=|:|to|at|of|@)?\s*\$?\s*(\d+(?:\.\d{1,2})?)/.exec(t)?.[1] ??
    /\b(?:sell|charge|bill|give)\s*(?:it\s*)?(?:at|for)\s*\$?\s*(\d+(?:\.\d{1,2})?)/.exec(t)?.[1] ??
    /@\s*\$?\s*(\d+(?:\.\d{1,2})?)/.exec(t)?.[1];
  if (price != null && parseFloat(price) > 0) d.priceCents = toCents(price);
  // per-case discount
  const cents =
    /(\d{1,2})\s*-?\s*(?:cents?|¢|c)\b[^$]{0,12}?\b(?:off|discount|disc|less)/.exec(t)?.[1] ??
    /\b(?:discount|disc|off|less)\s*(?:of\s*)?(\d{1,2})\s*-?\s*(?:cents?|¢|c)\b/.exec(t)?.[1];
  const dollars =
    /\$\s*(\d+(?:\.\d{1,2})?)\s*(?:\/\s*(?:case|cs)\s*)?(?:per\s*(?:case|cs)\s*)?(?:off|discount|disc|less)/.exec(t)?.[1] ??
    /\b(?:discount|disc|off|less)\s*(?:of\s*)?\$\s*(\d+(?:\.\d{1,2})?)/.exec(t)?.[1] ??
    /(?:^|\s)(\d*\.\d{1,2})\s*(?:\/\s*(?:case|cs)\s*)?(?:per\s*(?:case|cs)\s*)?(?:off|discount|disc|less)\b/.exec(t)?.[1] ??
    /\b(?:discount|disc)\s*(?:of\s*)?(\d*\.\d{1,2})\b/.exec(t)?.[1];
  if (cents != null) d.perCaseCents = parseInt(cents, 10);
  else if (dollars != null && parseFloat(dollars) > 0) d.perCaseCents = toCents(dollars);
  // free cases
  const free =
    /\bbuy\s*\d+\s*(?:cases?|cs)?\s*get\s*(\d+)/.exec(t)?.[1] ??
    /\b(\d+)\s*(?:cases?|cs)?\s*(?:for\s*)?free\b/.exec(t)?.[1] ??
    /\bfree\s*(\d+)\b/.exec(t)?.[1] ??
    /\bgive\s*(?:them\s*)?(\d+)\s*(?:cases?|cs)\b(?!\s*(?:at|for)\s*\$?\d)/.exec(t)?.[1];
  if (free != null && parseInt(free, 10) > 0) d.freeCases = parseInt(free, 10);
  return hasDiscount(d) ? { ...d, fromNote: true } : null;
}
