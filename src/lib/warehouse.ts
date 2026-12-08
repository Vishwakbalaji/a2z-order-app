/**
 * The warehouse's copy of an order (owner request 2026-12-08): read it (PDF text, or OCR for photos / scanned PDFs),
 * then compare it with the order: every ordered product found? same cases? same price? anything extra?
 * Pure functions (except reading files) so the comparison is easy to test.
 */
import type { Order, WarehouseLine } from '../types';
import { lineMoney } from './discount';

/* ------------------------------ reading the copy ------------------------------ */

const OCR_PATHS = { workerPath: './ocr/worker.min.js', corePath: './ocr/core', langPath: './ocr/lang' };

async function ocr(images: (Blob | HTMLCanvasElement)[], onProgress?: (msg: string) => void): Promise<string[]> {
  const { createWorker } = await import('tesseract.js');
  onProgress?.('Reading the photo…');
  const worker = await createWorker('eng', 1, { ...OCR_PATHS, gzip: true });
  try {
    const out: string[] = [];
    for (let i = 0; i < images.length; i++) {
      if (images.length > 1) onProgress?.(`Reading page ${i + 1} of ${images.length}…`);
      const r = await worker.recognize(images[i] as never);
      out.push(...r.data.text.split(/\r?\n/));
    }
    return out;
  } finally {
    await worker.terminate();
  }
}

/** Text lines of the uploaded copy. PDFs with text are read directly; photos and scanned PDFs are read with OCR. */
export async function readWarehouseCopy(file: File, onProgress?: (msg: string) => void): Promise<{ lines: string[]; method: 'pdf-text' | 'pdf-ocr' | 'photo-ocr' }> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) return { lines: await ocr([file], onProgress), method: 'photo-ocr' };
  onProgress?.('Reading the PDF…');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const { extractPages, groupLines, joinItems, looksScanned } = await import('./pdf/textItems');
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const pages = await extractPages(doc as never);
    if (!looksScanned(pages)) return { lines: pages.flatMap((p) => groupLines(p.items).map((l) => joinItems(l))), method: 'pdf-text' };
    // scanned PDF: draw each page and read it with OCR
    const canvases: HTMLCanvasElement[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, 6); n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 2 });
      const c = document.createElement('canvas');
      c.width = vp.width;
      c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d')!, viewport: vp, canvas: c } as never).promise;
      canvases.push(c);
    }
    return { lines: await ocr(canvases, onProgress), method: 'pdf-ocr' };
  } finally {
    task.destroy();
  }
}

/* ------------------------------ understanding the lines ------------------------------ */

const UNIT = /^(OZ|FLOZ|ML|L|LT|LTR|CT|PK|PACK|CS|G|GR|GM|LB|CANS?|BTL|BOTTLES?)$/;

/** Upper case, tidy spaces, glue sizes to their unit ("20 OZ" → "20OZ"), "120Z" → "12OZ". */
export function normLine(s: string): string {
  return ` ${s.toUpperCase()} `
    .replace(/[|,;:_]+/g, ' ')
    .replace(/(\d)\s+(FL\.?\s*OZ|OZ|ML|LTR|LT|L|CT|PK|G|GR|LB)\b/g, '$1$2')
    .replace(/(\d)FL\.?\s*OZ\b/g, '$1OZ')
    .replace(/\b(\d+)0Z\b/g, '$1OZ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Numbers on a warehouse line: cases, price per case, line total (each may be missing). */
export function parseWarehouseLine(raw: string): WarehouseLine {
  const text = normLine(raw);
  const toks = text.split(' ');
  const money: number[] = [];
  const ints: number[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].replace(/^\$/, '');
    if (/^\d{1,5}\.\d{2}$/.test(t)) money.push(Math.round(parseFloat(t) * 100));
    else if (/^\d{1,4}$/.test(t) && !UNIT.test(toks[i + 1] || '')) ints.push(parseInt(t, 10)); // a count, not a size ("20 OZ" is glued to "20OZ")
  }
  let qty: number | null = null;
  let unit: number | null = null;
  let ext: number | null = null;
  if (money.length >= 2) {
    // price per case × cases = line total: find the pair that fits
    for (let a = 0; a < money.length && qty == null; a++)
      for (let b = 0; b < money.length && qty == null; b++) {
        if (a === b || money[b] < money[a]) continue;
        const q = ints.find((n) => n > 0 && Math.abs(n * money[a] - money[b]) <= 2);
        if (q) [qty, unit, ext] = [q, money[a], money[b]];
        else if (money[a] > 0 && money[b] % money[a] === 0 && money[b] / money[a] <= 999) [qty, unit, ext] = [money[b] / money[a], money[a], money[b]];
      }
    if (unit == null) [unit, ext] = [money[money.length - 2], money[money.length - 1]];
  } else if (money.length === 1) unit = money[0];
  if (qty == null) qty = ints.find((n) => n > 0 && n <= 999) ?? null;
  return { text, qty, unitCents: unit, extCents: ext };
}

/** Lines that look like products (some letters and at least one number). Headers, addresses and totals are skipped. */
export function productLines(lines: string[]): WarehouseLine[] {
  return lines
    .map((l) => l.trim())
    .filter((l) => /[A-Za-z]{3}/.test(l) && /(^|\s)\$?\d/.test(l) && !/\b(SUB\s*TOTAL|TOTAL|TAX|BALANCE|INVOICE\s*(NO|#|DATE)|PHONE|FAX|ADDRESS|PAGE\s+\d)/i.test(l))
    .map(parseWarehouseLine);
}

/* ------------------------------ comparing ------------------------------ */

const STOP = new Set(['THE', 'AND', 'OF', 'CASE', 'CASES', 'CS', 'CAN', 'CANS', 'BTL', 'PET', 'GL', 'ENERGY', 'DRINK', 'WATER']);
const tokens = (s: string) =>
  normLine(s)
    .replace(/[^A-Z0-9./ ]/g, ' ')
    .split(' ')
    .filter((t) => t && !STOP.has(t) && !/^\d+(\.\d+)?$/.test(t));
const isSize = (t: string) => /^\d+(\.\d+)?(OZ|ML|L|LT|LTR|G|GR)$/.test(t);

/** How well a warehouse line names an ordered product (0..1): words of the product found on the line, sizes must agree. */
export function nameScore(product: string, line: string): number {
  const p = tokens(product);
  const l = new Set(tokens(line));
  if (!p.length) return 0;
  const words = p.filter((t) => !isSize(t) && !/^\d+(CT|PK)$/.test(t) && !/\//.test(t));
  const sizes = p.filter(isSize);
  const lineSizes = [...l].filter(isSize);
  if (sizes.length && lineSizes.length && !sizes.some((s) => l.has(s))) return 0; // a different size is a different product
  const hit = words.filter((w) => l.has(w) || [...l].some((x) => x.length >= 4 && w.length >= 4 && (x.startsWith(w) || w.startsWith(x)))).length;
  if (!words.length || hit === 0) return 0;
  return (hit / words.length) * (sizes.length && !sizes.some((s) => l.has(s)) ? 0.85 : 1);
}

export type CheckStatus = 'ok' | 'qty' | 'price' | 'missing';
export interface CheckItem {
  lineIndex: number;
  name: string;
  orderedQty: number;
  sentQty: number | null;
  ourPriceCents: number | null; // per case after discount
  theirPriceCents: number | null;
  status: CheckStatus;
  matched: string | null; // the warehouse line text
}
export interface WarehouseReport {
  items: CheckItem[];
  extras: WarehouseLine[]; // on the warehouse copy but not in the order
  issues: number; // items not ok + extras
  readable: boolean; // false = nothing that looks like a product line could be read
}

/** Compares the warehouse copy with the order (its latest version). */
export function compareWithOrder(order: Order, wh: WarehouseLine[]): WarehouseReport {
  const used = new Set<number>();
  const items: CheckItem[] = order.lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.qty > 0)
    .map(({ l, i }) => {
      let best = -1;
      let bestScore = 0;
      wh.forEach((w, k) => {
        if (used.has(k)) return;
        const s = nameScore(l.name, w.text);
        if (s > bestScore) [best, bestScore] = [k, s];
      });
      const m = lineMoney(l.priceCents, l.qty, l.discount);
      const paid = Math.max(0, l.qty - (l.discount?.freeCases ?? 0));
      const ourPer = m.net != null && paid > 0 ? Math.round(m.net / paid) : l.priceCents;
      if (best < 0 || bestScore < 0.6) return { lineIndex: i, name: l.name, orderedQty: l.qty, sentQty: null, ourPriceCents: ourPer, theirPriceCents: null, status: 'missing' as const, matched: null };
      used.add(best);
      const w = wh[best];
      const theirPer = w.unitCents;
      const priceOk =
        theirPer == null
          ? w.extCents == null || w.extCents === m.net || w.extCents === m.gross
          : [ourPer, l.priceCents, l.discount?.priceCents].some((c) => c != null && Math.abs(c - theirPer) <= 1);
      const qtyOk = w.qty == null || w.qty === l.qty || w.qty === paid;
      return {
        lineIndex: i,
        name: l.name,
        orderedQty: l.qty,
        sentQty: w.qty,
        ourPriceCents: ourPer,
        theirPriceCents: theirPer,
        status: !qtyOk ? ('qty' as const) : !priceOk ? ('price' as const) : ('ok' as const),
        matched: w.text,
      };
    });
  // extra product lines on the copy (only lines with a case count or price, so stray text is not reported)
  const extras = wh.filter((w, k) => !used.has(k) && (w.unitCents != null || w.extCents != null) && /[A-Z]{3}/.test(w.text));
  return { items, extras, issues: items.filter((x) => x.status !== 'ok').length + extras.length, readable: wh.length > 0 };
}
