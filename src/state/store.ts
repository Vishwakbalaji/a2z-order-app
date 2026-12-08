/**
 * Single in-memory app state backed by IndexedDB.
 * UI reads via useApp(selector); every change is written to IndexedDB immediately
 * (draft writes are queued and coalesced so rapid +/- taps can never be lost or reordered).
 */
import { useSyncExternalStore } from 'react';
import { db, uid } from '../db/db';
import * as importer from '../db/importer';
import { exportBackup, restoreBackup, restoreSnapshot, type BackupFile } from '../db/backup';
import type { Draft, DraftLine, Order, OrderAdjustment, PriceItem, Product, Settings, Store, OrderDoc } from '../types';
import type { WarehouseReport } from '../lib/warehouse';
import { ensureWeeklyReports } from '../db/reports';
import { buildIndex, type IndexEntry } from '../lib/search';
import { buildCategories } from '../lib/categories';
import { BUNDLED_VERSION } from '../data/bundledVersion';
import { hasDiscount, lineMoney, parseDiscountNote, type LineDiscount } from '../lib/discount';
import { latestVersions } from '../lib/reports';
import { computeTotals, displayName, priceInfo, supersededPriceItemIds, type PriceInfo } from '../lib/products';

export interface AppState {
  ready: boolean;
  error: string | null;
  products: Product[];
  productById: Map<string, Product>;
  priceItems: PriceItem[];
  priceItemById: Map<string, PriceItem>;
  stores: Store[];
  drafts: Map<string, DraftLine[]>; // storeId -> lines (qty > 0), in the order they were added
  editing: Map<string, string>; // storeId -> id of the finalized order this draft is editing
  settings: Settings;
  index: Map<string, IndexEntry>;
  browseIds: string[]; // active, visible products in catalog order
  departments: string[];
  subOf: Map<string, string>; // productId → price-sheet brand heading ("Coke / Fanta / Sprite & Flavors")
  subsByDept: Map<string, string[]>; // department → headings, price-sheet order
  priceInfoById: Map<string, PriceInfo>; // computed once per data change (rows stay memoized)
  reviewCount: number;
  priceToCheck: number; // products needing the owner: choose a price / review (status 'review')
  warehouseIssues: number; // orders whose uploaded warehouse copy does not match (badge on Orders)
  reportsVersion: number;
}

const emptySettings: Settings = {
  id: 'app',
  companyName: '',
  companyAddress: '',
  companyPhone: '',
  repName: 'Vishwak',
  repPhone: '',
  logoDataUrl: null,
  selectedStoreId: null,
  orderSeq: 0,
  seededAt: 0,
};

let state: AppState = {
  ready: false,
  error: null,
  products: [],
  productById: new Map(),
  priceItems: [],
  priceItemById: new Map(),
  stores: [],
  drafts: new Map(),
  editing: new Map(),
  settings: emptySettings,
  index: new Map(),
  browseIds: [],
  departments: [],
  subOf: new Map(),
  subsByDept: new Map(),
  priceInfoById: new Map(),
  reviewCount: 0,
  priceToCheck: 0,
  warehouseIssues: 0,
  reportsVersion: 0,
};

const listeners = new Set<() => void>();
function set(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function getState() {
  return state;
}
export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
}

function deriveCatalog(products: Product[], priceItems: PriceItem[]): Partial<AppState> {
  const priceItemById = new Map(priceItems.map((i) => [i.id, i]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const sup = supersededPriceItemIds(products);
  // not in the owner's latest catalog → hidden from the list (kept for carts/orders; can be shown again in Manage products)
  const visible = products.filter((p) => p.active && !p.missingFromCatalog && !(p.origin === 'pricesheet' && p.priceItemId && sup.has(p.priceItemId)));
  const deptOrder = new Map<string, number>();
  [...products].sort((a, b) => a.order - b.order).forEach((p) => {
    const d = p.department || 'Other';
    if (!deptOrder.has(d)) deptOrder.set(d, deptOrder.size);
  });
  // within a department: by price-sheet brand heading (price-sheet order), then brand, catalog products first,
  // then catalog / sheet order
  const cats = buildCategories(visible, priceItemById);
  const subRank = new Map<string, number>();
  for (const list of cats.subsByDept.values()) list.forEach((l, i) => subRank.set(l, i));
  const groupKey = (p: Product) => (p.category || p.brand || '').toUpperCase().split(/[\s/]+/)[0] || '~';
  const keys = new Map(visible.map((p) => [p.id, groupKey(p)]));
  visible.sort(
    (a, b) =>
      deptOrder.get(a.department || 'Other')! - deptOrder.get(b.department || 'Other')! ||
      subRank.get(cats.sub.get(a.id)!)! - subRank.get(cats.sub.get(b.id)!)! ||
      keys.get(a.id)!.localeCompare(keys.get(b.id)!) ||
      Number(a.origin === 'pricesheet') - Number(b.origin === 'pricesheet') ||
      a.order - b.order,
  );
  const departments = [...new Set(visible.map((p) => p.department || 'Other'))];
  const priceInfoById = new Map(products.map((p) => [p.id, priceInfo(p, priceItemById)]));
  return {
    products,
    productById,
    priceItems,
    priceItemById,
    index: buildIndex(visible),
    browseIds: visible.map((p) => p.id),
    departments,
    subOf: cats.sub,
    subsByDept: cats.subsByDept,
    priceInfoById,
    priceToCheck: visible.filter((p) => p.origin !== 'pricesheet' && priceInfoById.get(p.id)!.status === 'review').length,
    reviewCount: products.filter((p) => p.active && p.origin !== 'pricesheet' && p.matchStatus === 'review').length,
  };
}

export async function init() {
  try {
    const have = (await db.settings.get('app'))?.bundledVersion ?? 0;
    if (have < BUNDLED_VERSION) await importer.syncBundledData();
    await reload();
    void refreshWarehouse();
    await refreshReports(); // finalize any reporting week that ended while the app was closed
    // ask the browser not to evict our data under storage pressure
    try {
      await navigator.storage?.persist?.();
    } catch {
      /* not supported */
    }
  } catch (e) {
    set({ error: (e as Error).message || String(e), ready: true });
  }
}

/** After cloud data arrives: reload everything and refresh report screens. */
export async function reloadFromCloud() {
  await reload();
  set({ reportsVersion: state.reportsVersion + 1 });
}

export async function reload() {
  const [products, priceItems, stores, drafts, settings] = await Promise.all([
    db.products.toArray(),
    db.priceItems.toArray(),
    db.stores.toArray(),
    db.drafts.toArray(),
    db.settings.get('app'),
  ]);
  stores.sort((a, b) => a.name.localeCompare(b.name));
  // replay cart changes that did not reach IndexedDB before the page was closed
  const storeIds = new Set(stores.map((s) => s.id));
  for (const w of walEntries()) {
    const cur = drafts.find((d) => d.storeId === w.storeId);
    if (storeIds.has(w.storeId) && (!cur || w.updatedAt > cur.updatedAt)) {
      await db.drafts.put(w);
      if (cur) Object.assign(cur, w);
      else drafts.push(w);
    }
    walClear(w);
  }
  lastStamp = Math.max(lastStamp, ...drafts.map((d) => d.updatedAt || 0));
  const draftMap = new Map<string, DraftLine[]>();
  const editing = new Map<string, string>();
  for (const d of drafts) {
    draftMap.set(d.storeId, d.lines.filter((l) => l.qty > 0));
    if (d.editingOrderId) editing.set(d.storeId, d.editingOrderId);
  }
  set({ ...deriveCatalog(products, priceItems), stores, drafts: draftMap, editing, settings: settings || emptySettings, ready: true, error: null });
}

/* ------------------------- prices & totals ------------------------- */

export function priceOf(productId: string, s: AppState = state): number | null {
  return priceInfoOf(productId, s).cents;
}
const NOT_FOUND: PriceInfo = { cents: null, status: 'none', source: 'Product not found' };
export function priceInfoOf(productId: string, s: AppState = state): PriceInfo {
  const known = s.priceInfoById.get(productId);
  if (known) return known;
  const p = s.productById.get(productId);
  return p ? priceInfo(p, s.priceItemById) : NOT_FOUND;
}
export function cartTotals(lines: DraftLine[], s: AppState = state) {
  return computeTotals(lines, (id) => priceOf(id, s), (id) => priceInfoOf(id, s).status === 'approximate');
}

/** Confirm an approximate price, or choose one of several possible prices: it becomes a confirmed (green) price. */
export async function confirmPrice(productId: string, cents: number) {
  const p = await db.products.get(productId);
  if (!p) throw new Error('Product not found');
  await db.products.put({ ...p, priceOverrideCents: cents, priceConfirmedAt: Date.now(), updatedAt: Date.now() });
  await reload();
}
/** Undo a confirmation: back to the price list's status (approximate / needs selection). */
export async function undoPriceConfirmation(productId: string) {
  const p = await db.products.get(productId);
  if (!p) return;
  await db.products.put({ ...p, priceOverrideCents: null, priceConfirmedAt: null, updatedAt: Date.now() });
  await reload();
}

/* ------------------------- drafts (carts) ------------------------- */

/*
 * Cart writes: IndexedDB is asynchronous, so a tap followed immediately by closing
 * Chrome could lose the last change. Every change is therefore ALSO written
 * synchronously to a small localStorage journal ("write-ahead log"), which is
 * replayed on the next start if it is newer than what IndexedDB holds.
 */
const WAL_PREFIX = 'a2z-wal-draft:';
let lastStamp = 0;
function stamp() {
  lastStamp = Math.max(Date.now(), lastStamp + 1); // strictly increasing
  return lastStamp;
}
function walWrite(d: Draft) {
  try {
    localStorage.setItem(WAL_PREFIX + d.storeId, JSON.stringify(d));
  } catch {
    /* storage unavailable: IndexedDB write still happens */
  }
}
function walClear(d: Draft) {
  try {
    const raw = localStorage.getItem(WAL_PREFIX + d.storeId);
    if (raw && (JSON.parse(raw) as Draft).updatedAt <= d.updatedAt) localStorage.removeItem(WAL_PREFIX + d.storeId);
  } catch {
    /* ignore */
  }
}
function walEntries(): Draft[] {
  const out: Draft[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(WAL_PREFIX)) continue;
      try {
        const d = JSON.parse(localStorage.getItem(k) || '') as Draft;
        if (d && typeof d.storeId === 'string' && Array.isArray(d.lines) && typeof d.updatedAt === 'number') out.push(d);
      } catch {
        /* corrupt entry */
      }
    }
  } catch {
    /* no localStorage */
  }
  return out;
}
function walClearAll() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(WAL_PREFIX)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}

const pending = new Map<string, Draft>();
let flushing: Promise<void> | null = null;
function persistDraft(storeId: string) {
  const editingOrderId = state.editing.get(storeId);
  const d: Draft = { storeId, lines: state.drafts.get(storeId) || [], updatedAt: stamp(), ...(editingOrderId ? { editingOrderId } : {}) };
  walWrite(d);
  pending.set(storeId, d);
  if (!flushing) flushing = flush();
}
async function flush() {
  try {
    while (pending.size) {
      const batch = [...pending.values()];
      pending.clear();
      await db.drafts.bulkPut(batch);
      batch.forEach(walClear);
    }
  } catch (e) {
    set({ error: 'Could not save the cart: ' + (e as Error).message });
  } finally {
    flushing = null;
  }
}
/** Resolves when all queued cart writes are stored (used by tests and before navigation-sensitive actions). */
export async function flushDrafts() {
  while (flushing) await flushing;
}

export function currentLines(s: AppState = state): DraftLine[] {
  const id = s.settings.selectedStoreId;
  return (id && s.drafts.get(id)) || [];
}

/** Set the case quantity for a product in the selected store's draft. Returns false if no store is selected. */
export function setQty(productId: string, qty: number, storeId = state.settings.selectedStoreId): boolean {
  if (!storeId) return false;
  const q = Math.max(0, Math.min(9999, Math.floor(Number.isFinite(qty) ? qty : 0)));
  const lines = state.drafts.get(storeId) || [];
  const i = lines.findIndex((l) => l.productId === productId);
  let next: DraftLine[];
  if (q === 0) next = i < 0 ? lines : lines.filter((_, k) => k !== i);
  else if (i < 0) next = [...lines, { productId, qty: q }];
  else next = lines.map((l, k) => (k === i ? { ...l, qty: q } : l));
  if (next === lines) return true;
  const drafts = new Map(state.drafts);
  drafts.set(storeId, next);
  set({ drafts });
  persistDraft(storeId);
  return true;
}
export function changeQty(productId: string, delta: number): boolean {
  const storeId = state.settings.selectedStoreId;
  if (!storeId) return false;
  const cur = (state.drafts.get(storeId) || []).find((l) => l.productId === productId)?.qty || 0;
  return setQty(productId, cur + delta, storeId);
}
/**
 * Saves a line note. If the note talks about money ("30 cent discount", "give 1 case", "price 36.00") the discount is
 * filled in from it — unless a discount was entered by hand. Returns the discount read from the note (or null).
 */
export function setNote(productId: string, note: string): LineDiscount | null {
  const storeId = state.settings.selectedStoreId;
  if (!storeId) return null;
  const parsed = parseDiscountNote(note);
  const lines = state.drafts.get(storeId) || [];
  const drafts = new Map(state.drafts);
  drafts.set(
    storeId,
    lines.map((l) => {
      if (l.productId !== productId) return l;
      const next: DraftLine = { ...l, note: note.slice(0, 200) };
      if (!l.discount || l.discount.fromNote) {
        if (parsed) next.discount = parsed;
        else delete next.discount;
      }
      return next;
    }),
  );
  set({ drafts });
  persistDraft(storeId);
  return parsed;
}
/** Sets (or removes, with null) the discount of a line by hand. */
export function setDiscount(productId: string, discount: LineDiscount | null) {
  const storeId = state.settings.selectedStoreId;
  if (!storeId) return;
  const lines = state.drafts.get(storeId) || [];
  const drafts = new Map(state.drafts);
  drafts.set(
    storeId,
    lines.map((l) => {
      if (l.productId !== productId) return l;
      const next: DraftLine = { ...l };
      if (hasDiscount(discount)) next.discount = { ...discount, fromNote: false };
      else delete next.discount;
      return next;
    }),
  );
  set({ drafts });
  persistDraft(storeId);
}
export function clearDraft(storeId: string) {
  const drafts = new Map(state.drafts);
  drafts.set(storeId, []);
  const editing = new Map(state.editing);
  editing.delete(storeId);
  set({ drafts, editing });
  persistDraft(storeId);
}

/* ------------------------- stores ------------------------- */

export async function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch, id: 'app' as const };
  set({ settings });
  await db.settings.put(settings);
}
export async function selectStore(id: string | null) {
  await updateSettings({ selectedStoreId: id });
}
/**
 * Create or update a store. "New Store" can only be SET when the store is created; editing can
 * only remove the mark, and only while its first order has not been finalized yet.
 */
export async function saveStore(input: Partial<Store> & { name: string; address: string }): Promise<Store> {
  const now = Date.now();
  const old = input.id ? state.stores.find((s) => s.id === input.id) : undefined;
  const archived = input.archived ?? old?.archived ?? false;
  const isNew = old ? !!old.isNew && !(input.isNew === false && !old.firstOrderId) : !!input.isNew;
  const store: Store = {
    id: old?.id || uid('s_'),
    name: input.name.trim(),
    address: input.address.trim(),
    phone: (input.phone || '').trim(),
    manager: (input.manager || '').trim(),
    archived,
    archivedAt: archived ? (old?.archived ? old.archivedAt ?? old.updatedAt : now) : null,
    createdAt: old?.createdAt || now,
    updatedAt: now,
    isNew,
    firstOrderId: old?.firstOrderId ?? null,
    firstOrderAt: old?.firstOrderAt ?? null,
  };
  await db.stores.put(store);
  const stores = [...state.stores.filter((s) => s.id !== store.id), store].sort((a, b) => a.name.localeCompare(b.name));
  set({ stores });
  return store;
}
export async function archiveStore(id: string, archived: boolean) {
  const s = state.stores.find((x) => x.id === id);
  if (!s) return;
  await saveStore({ ...s, archived });
  if (archived && state.settings.selectedStoreId === id) await selectStore(null);
}
/** Deletes the store and its draft cart. Completed orders are kept (they contain a copy of the store details). */
export async function deleteStore(id: string) {
  await db.transaction('rw', db.stores, db.drafts, async () => {
    await db.stores.delete(id);
    await db.drafts.delete(id);
  });
  const drafts = new Map(state.drafts);
  drafts.delete(id);
  set({ stores: state.stores.filter((s) => s.id !== id), drafts });
  if (state.settings.selectedStoreId === id) await selectStore(null);
}

/* ------------------------- orders ------------------------- */

export async function finalizeOrder(storeId: string): Promise<Order> {
  await flushDrafts();
  const store = state.stores.find((s) => s.id === storeId);
  if (!store) throw new Error('Store not found');
  const lines = (state.drafts.get(storeId) || []).filter((l) => l.qty > 0);
  if (!lines.length) throw new Error('The cart is empty');
  // editing a finalized order → a new version of the same order (same order no. and date), never a new order
  const editId = state.editing.get(storeId);
  const prev = editId ? await latestVersionOf(editId) : undefined;
  if (prev && (await isVoided(prev.id))) throw new Error('This order was voided — it cannot be edited.');
  const seq = prev ? state.settings.orderSeq : state.settings.orderSeq + 1;
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const order: Order = {
    id: uid('o_'),
    orderNo: prev ? prev.orderNo : `${ymd}-${String(seq).padStart(4, '0')}`,
    storeId,
    store: { name: store.name, address: store.address, phone: store.phone, manager: store.manager },
    rep: { name: state.settings.repName, phone: state.settings.repPhone },
    company: { companyName: state.settings.companyName, companyAddress: state.settings.companyAddress, companyPhone: state.settings.companyPhone },
    lines: lines.map((l) => {
      const p = state.productById.get(l.productId);
      const info = priceInfoOf(l.productId);
      const price = info.cents;
      return {
        productId: l.productId,
        name: p ? displayName(p) : '(deleted product)',
        unitsPerCase: p?.unitsPerCase ?? null,
        priceCents: price,
        ...(info.status === 'approximate' && price != null ? { priceStatus: 'approximate' as const } : {}),
        qty: l.qty,
        note: l.note || '',
        ...(hasDiscount(l.discount) ? { discount: l.discount } : {}),
        lineTotalCents: lineMoney(price, l.qty, l.discount).net,
      };
    }),
    totals: cartTotals(lines),
    createdAt: prev ? prev.createdAt : now.getTime(),
    ...(prev
      ? { rootId: prev.rootId ?? prev.id, revision: (prev.revision ?? 0) + 1, prevId: prev.id, editedAt: now.getTime(), ...(prev.newStoreFirstOrder ? { newStoreFirstOrder: true } : {}) }
      : {}),
  };
  let updatedStore: Store | null = null;
  await db.transaction('rw', db.orders, db.drafts, db.settings, db.stores, async () => {
    // "NEW STORE — FIRST ORDER": decided from the database inside the same transaction, so it can
    // be used exactly once per store, and is recorded in the order snapshot for re-downloads.
    // (An edited order keeps the label of the version it replaces.)
    const fresh = await db.stores.get(storeId);
    if (!prev && fresh?.isNew && !fresh.firstOrderId) {
      order.newStoreFirstOrder = true;
      updatedStore = { ...fresh, firstOrderId: order.id, firstOrderAt: order.createdAt };
      await db.stores.put(updatedStore);
    }
    await db.orders.add(order);
    await db.drafts.put({ storeId, lines: [], updatedAt: stamp() });
    await db.settings.put({ ...state.settings, orderSeq: seq });
  });
  const drafts = new Map(state.drafts);
  drafts.set(storeId, []);
  const editing = new Map(state.editing);
  editing.delete(storeId);
  const us = updatedStore as Store | null;
  set({ drafts, editing, settings: { ...state.settings, orderSeq: seq }, ...(us ? { stores: state.stores.map((s) => (s.id === us.id ? us : s)) } : {}) });
  void refreshReports();
  void refreshWarehouse(); // an edited order is compared again with its warehouse copy
  return order;
}

/** True while a store marked "New Store" has not had its first order finalized (drafts/previews never use it up). */
export function isFirstOrderPending(storeId: string | null | undefined, s: AppState = state): boolean {
  const st = storeId ? s.stores.find((x) => x.id === storeId) : undefined;
  return !!(st?.isNew && !st.firstOrderId);
}

/* ------------------------- order adjustments (after finalizing) ------------------------- */

export async function listAdjustments(orderId?: string): Promise<OrderAdjustment[]> {
  const all = orderId ? await db.adjustments.where('orderId').equals(orderId).toArray() : await db.adjustments.toArray();
  return all.sort((a, b) => a.at - b.at);
}
/** Cancels a finalized order for reporting purposes. The order record itself is not changed. */
export async function voidOrder(orderId: string, reason: string) {
  if (!reason.trim()) throw new Error('Please give a reason.');
  const existing = await listAdjustments(orderId);
  if (existing.some((a) => a.kind === 'void')) throw new Error('This order is already voided.');
  await db.adjustments.add({ id: uid('adj_'), orderId, kind: 'void', reason: reason.trim(), at: Date.now() });
  void refreshReports();
}
/** Records the case price for a line that had no price when the order was finalized. */
export async function resolveOrderPrice(orderId: string, lineIndex: number, priceCents: number, reason = 'Missing price resolved') {
  const o = await db.orders.get(orderId);
  if (!o || !o.lines[lineIndex]) throw new Error('Order line not found');
  if (o.lines[lineIndex].priceCents != null) throw new Error('This line already has a price.');
  await db.adjustments.add({ id: uid('adj_'), orderId, kind: 'price', lineIndex, priceCents, reason, at: Date.now() });
  void refreshReports();
}

/* ------------------------- weekly reports ------------------------- */

/** Bumped whenever orders, stores or reports change, so the reports screen can refresh. */
let beforeReports: (() => Promise<void>) | null = null;
/** Cloud sync registers itself here so weekly reports include other phones' orders. */
export function setBeforeReports(fn: (() => Promise<void>) | null) {
  beforeReports = fn;
}
export async function refreshReports() {
  try {
    if (beforeReports) await beforeReports();
    await ensureWeeklyReports();
  } catch (e) {
    console.error(e);
  }
  set({ reportsVersion: state.reportsVersion + 1 });
}
/** Order history: one entry per order — the latest version of an edited order. */
export async function listOrders(): Promise<Order[]> {
  return latestVersions(await db.orders.toArray()).sort((a, b) => b.createdAt - a.createdAt);
}
/** Every version of an order, oldest first (the first version and each edit). */
export async function listOrderVersions(orderId: string): Promise<Order[]> {
  const o = await db.orders.get(orderId);
  if (!o) return [];
  const root = o.rootId ?? o.id;
  const all = await db.orders.toArray();
  return all.filter((x) => (x.rootId ?? x.id) === root).sort((a, b) => (a.revision ?? 0) - (b.revision ?? 0) || (a.editedAt ?? a.createdAt) - (b.editedAt ?? b.createdAt));
}
/** The latest version of the order that `orderId` belongs to. */
export async function latestVersionOf(orderId: string): Promise<Order | undefined> {
  const v = await listOrderVersions(orderId);
  return latestVersions(v)[0];
}
async function isVoided(orderId: string) {
  return (await db.adjustments.where('orderId').equals(orderId).toArray()).some((a) => a.kind === 'void');
}
/**
 * Edit a finalized order: its products, quantities, notes and discounts go into the store's cart, marked as editing
 * that order. Finalizing then saves a new version of the same order (the earlier version is kept, unchanged).
 */
export async function editOrder(order: Order): Promise<{ skipped: string[] }> {
  const latest = (await latestVersionOf(order.id)) ?? order;
  if (await isVoided(latest.id)) throw new Error('This order was voided — it cannot be edited.');
  const storeId = latest.storeId;
  if (!state.stores.some((s) => s.id === storeId)) throw new Error('That store no longer exists. Re-create it first.');
  const skipped: string[] = [];
  const lines: DraftLine[] = [];
  for (const l of latest.lines) {
    const p = state.productById.get(l.productId);
    if (!p) {
      skipped.push(l.name);
      continue;
    }
    lines.push({ productId: l.productId, qty: l.qty, ...(l.note ? { note: l.note } : {}), ...(l.discount ? { discount: l.discount } : {}) });
  }
  const drafts = new Map(state.drafts);
  drafts.set(storeId, lines);
  const editing = new Map(state.editing);
  editing.set(storeId, latest.id);
  set({ drafts, editing });
  persistDraft(storeId);
  await flushDrafts();
  await selectStore(storeId);
  return { skipped };
}
/** Stop editing: the cart is emptied and the order stays as it was. */
export function cancelEdit(storeId: string) {
  clearDraft(storeId);
}
export async function getOrder(id: string) {
  return db.orders.get(id);
}
/** Copy a completed order into the store's draft as a NEW draft (the order itself never changes). */
export async function copyOrderToDraft(order: Order): Promise<{ skipped: string[] }> {
  const storeId = order.storeId;
  if (!state.stores.some((s) => s.id === storeId)) throw new Error('That store no longer exists. Re-create it first.');
  const skipped: string[] = [];
  const lines: DraftLine[] = [];
  for (const l of order.lines) {
    const p = state.productById.get(l.productId);
    if (!p || !p.active) {
      skipped.push(l.name);
      continue;
    }
    lines.push({ productId: l.productId, qty: l.qty, ...(l.note ? { note: l.note } : {}), ...(l.discount ? { discount: l.discount } : {}) });
  }
  const drafts = new Map(state.drafts);
  drafts.set(storeId, lines);
  const editing = new Map(state.editing);
  editing.delete(storeId); // a copy is a NEW order
  set({ drafts, editing });
  persistDraft(storeId);
  await flushDrafts();
  await selectStore(storeId);
  return { skipped };
}

/* ------------------------- catalog admin ------------------------- */

export async function saveProduct(p: Product) {
  await db.products.put({ ...p, updatedAt: Date.now() });
  await reload();
}
export async function addManualProduct(input: Omit<Product, 'id' | 'origin' | 'createdAt' | 'updatedAt' | 'order' | 'matchStatus' | 'matchMethod' | 'matchScore' | 'suggestedPriceItemId'>) {
  const now = Date.now();
  const p: Product = {
    ...input,
    id: uid('p_'),
    origin: 'manual',
    order: state.products.reduce((m, x) => Math.max(m, x.order), 0) + 10,
    matchStatus: input.priceItemId ? 'matched' : 'unmatched',
    matchMethod: input.priceItemId ? 'manual' : '',
    matchScore: input.priceItemId ? 1 : 0,
    suggestedPriceItemId: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.products.add(p);
  if (input.priceItemId) await importer.confirmMatch(p.id, input.priceItemId);
  await reload();
  return p;
}
export async function setPriceItemPrice(id: string, cents: number) {
  const it = await db.priceItems.get(id);
  if (!it || it.priceCents === cents) return;
  await db.priceItems.put({ ...it, prevPriceCents: it.priceCents, priceCents: cents });
  await reload();
}
export async function confirmMatch(productId: string, priceItemId: string) {
  await importer.confirmMatch(productId, priceItemId);
  await reload();
}
export async function leaveUnmatched(productId: string) {
  await importer.leaveUnmatched(productId);
  await reload();
}
export async function applyPriceSheet(rows: importer.PriceRowInput[], fileName: string) {
  const r = await importer.applyPriceSheet(rows, fileName);
  await reload();
  return r;
}
export async function applyCatalog(rows: importer.CatalogRowInput[], fileName: string, opts: { complete?: boolean } = {}) {
  const r = await importer.applyCatalog(rows, fileName, opts);
  await reload();
  return r;
}

/* ------------------------- backup ------------------------- */

export async function makeBackup(): Promise<BackupFile> {
  await flushDrafts();
  return exportBackup();
}
export async function restoreFromBackup(data: BackupFile) {
  await flushDrafts();
  walClearAll();
  await restoreBackup(data);
  await reload();
  await refreshReports();
}
export async function restoreFromSnapshot(id: string) {
  await flushDrafts();
  walClearAll();
  await restoreSnapshot(id);
  await reload();
  await refreshReports();
}

/* ------------------------- warehouse copies (uploaded per order) ------------------------- */

/** The warehouse copy uploaded for an order (any version of it). */
export async function getWarehouseDoc(orderId: string): Promise<OrderDoc | undefined> {
  const o = await db.orders.get(orderId);
  if (!o) return undefined;
  return db.orderDocs.where('orderRoot').equals(o.rootId ?? o.id).first();
}
/** Reads the uploaded copy (PDF or photo) and saves it with the order. A previous copy of that order is deleted. */
export async function saveWarehouseCopy(order: Order, file: File, onProgress?: (msg: string) => void): Promise<OrderDoc> {
  if (file.size > 25 * 1024 * 1024) throw new Error('That file is larger than 25 MB.');
  const { readWarehouseCopy, productLines } = await import('../lib/warehouse');
  const { lines, method } = await readWarehouseCopy(file, onProgress);
  const root = order.rootId ?? order.id;
  const doc: OrderDoc = { id: uid('wd_'), orderRoot: root, fileName: file.name || 'warehouse-copy', mime: file.type || 'application/octet-stream', size: file.size, blob: file, uploadedAt: Date.now(), method, lines: productLines(lines) };
  await db.transaction('rw', db.orderDocs, async () => {
    await db.orderDocs.where('orderRoot').equals(root).delete(); // the new copy replaces the old one
    await db.orderDocs.add(doc);
  });
  await refreshWarehouse();
  return doc;
}
export async function deleteWarehouseCopy(orderId: string) {
  const o = await db.orders.get(orderId);
  if (!o) return;
  await db.orderDocs.where('orderRoot').equals(o.rootId ?? o.id).delete();
  await refreshWarehouse();
}
/** Comparison report for every order that has a warehouse copy, keyed by the order's first version id. */
export async function warehouseReports(): Promise<Map<string, WarehouseReport>> {
  const [docs, orders] = await Promise.all([db.orderDocs.toArray(), db.orders.toArray()]);
  const out = new Map<string, WarehouseReport>();
  if (!docs.length) return out;
  const { compareWithOrder } = await import('../lib/warehouse');
  const latest = new Map(latestVersions(orders).map((o) => [o.rootId ?? o.id, o]));
  for (const d of docs) {
    const o = latest.get(d.orderRoot);
    if (o) out.set(d.orderRoot, compareWithOrder(o, d.lines));
  }
  return out;
}
export async function refreshWarehouse() {
  try {
    const r = await warehouseReports();
    set({ warehouseIssues: [...r.values()].filter((x) => x.issues > 0 || !x.readable).length });
  } catch {
    /* table not ready (older database) */
  }
}
