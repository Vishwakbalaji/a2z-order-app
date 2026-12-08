import { memo, useCallback, useEffect, useState } from 'react';
import { TopBar } from '../components/TopBar';
import { Badge, Card, Icon, Stepper, btnDanger, btnSecondary, confirmDialog, fieldsDialog, promptDialog, toast } from '../components/ui';
import { PdfActions } from '../components/PdfActions';
import { pickStore } from '../components/StorePicker';
import { askQty } from './Products';
import { getOrder, useApp, changeQty, setQty, setNote, setDiscount, clearDraft, cancelEdit, finalizeOrder, cartTotals, getState, isFirstOrderPending } from '../state/store';
import { discountLabel, hasDiscount, lineMoney, type LineDiscount } from '../lib/discount';
import { parseMoneyToCents } from '../lib/money';
import { displayName, sizeLabel, titleName, type PriceInfo } from '../lib/products';
import { PriceLabel } from '../components/PriceLabel';
import { formatCents } from '../lib/money';
import type { DraftLine, Product } from '../types';
import type { PdfOrder } from '../lib/pdfExport';
import { go } from '../lib/router';

const NO_PRICE: PriceInfo = { cents: null, status: 'none', source: '' };

const dollars = (c?: number | null) => (c == null ? '' : (c / 100).toFixed(2));
/** Discount editor: $ off per case, free cases, special price per case. */
export async function askDiscount(name: string, current?: LineDiscount): Promise<LineDiscount | null | undefined> {
  const v = await fieldsDialog(
    'Discount',
    [
      { label: 'Discount per case ($)', value: dollars(current?.perCaseCents), inputMode: 'decimal', placeholder: 'e.g. 0.30' },
      { label: 'Free cases', value: current?.freeCases ? String(current.freeCases) : '', inputMode: 'numeric', placeholder: 'e.g. 1' },
      { label: 'Special price per case ($)', value: dollars(current?.priceCents), inputMode: 'decimal', placeholder: 'e.g. 36.00' },
    ],
    { message: name, okText: 'Save discount', extra: hasDiscount(current) ? { text: 'Remove', value: ['', '', ''] } : undefined },
  );
  if (!v) return undefined; // cancelled
  const per = v[0].trim() ? parseMoneyToCents(v[0]) : null;
  const free = v[1].trim() ? parseInt(v[1].replace(/\D/g, ''), 10) : null;
  const special = v[2].trim() ? parseMoneyToCents(v[2]) : null;
  const d: LineDiscount = { ...(per ? { perCaseCents: per } : {}), ...(free ? { freeCases: free } : {}), ...(special != null ? { priceCents: special } : {}) };
  return hasDiscount(d) ? d : null;
}

const CartRow = memo(function CartRow({ line, p, info }: { line: DraftLine; p: Product | undefined; info: PriceInfo }) {
  const price = info.cents;
  const money = lineMoney(price, line.qty, line.discount);
  const inc = useCallback(() => changeQty(line.productId, 1), [line.productId]);
  const dec = useCallback(() => changeQty(line.productId, -1), [line.productId]);
  if (!p) {
    return (
      <li className="px-3 py-3 border-b border-gray-100 flex items-center gap-2">
        <span className="flex-1 text-gray-500">Product no longer exists</span>
        <button type="button" className="text-red-600 font-semibold" onClick={() => setQty(line.productId, 0)}>
          Remove
        </button>
      </li>
    );
  }
  const size = sizeLabel(p);
  const name = `${titleName(p)} ${size}`.trim();
  return (
    <li className="px-3 py-3 border-b border-gray-100" data-testid="cart-row">
      <div className="flex items-start gap-2.5">
        <div className="flex-1 min-w-0">
          <div className="font-semibold leading-snug break-words">{titleName(p) || size}</div>
          {titleName(p) && size && <div className="text-sm text-gray-700 leading-snug break-words">{size}</div>}
          <div className="text-sm mt-0.5">
            <PriceLabel info={info} perCase="per case" />
          </div>
        </div>
        <button
          type="button"
          aria-label={`Remove ${name}`}
          onClick={async () => {
            if (await confirmDialog('Remove product?', name, 'Remove', true)) setQty(line.productId, 0);
          }}
          className="w-10 h-10 -mr-1 -mt-1 flex items-center justify-center text-gray-400"
        >
          <Icon name="trash" />
        </button>
      </div>
      <div className="flex items-center gap-2 mt-2">
        <Stepper qty={line.qty} onInc={inc} onDec={dec} onTapQty={() => askQty(p, line.qty)} label={name} />
        <span className="text-xs text-gray-500">case{line.qty === 1 ? '' : 's'}</span>
        <div className="flex-1 text-right">
          <div className="text-xs text-gray-500">Line total</div>
          {money.discount > 0 && money.gross != null && <div className="text-xs text-gray-400 line-through tabular-nums">{formatCents(money.gross)}</div>}
          <div className="font-bold tabular-nums" data-testid="line-total">
            {money.net != null ? (info.status === 'approximate' ? `≈ ${formatCents(money.net)}` : formatCents(money.net)) : '—'}
          </div>
        </div>
      </div>
      {hasDiscount(line.discount) && (
        <div className="mt-2 text-sm text-green-800 bg-green-50 rounded-lg px-2 py-1 flex justify-between gap-2" data-testid="line-discount">
          <span>
            Discount: {discountLabel(line.discount)}
            {line.discount.fromNote ? <span className="text-gray-500"> (from note)</span> : null}
          </span>
          <b className="tabular-nums">−{formatCents(money.discount)}</b>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <button
          type="button"
          onClick={async () => {
            const v = await promptDialog('Note for this product', line.note || '', { message: 'Shown under the product name in the PDF (e.g. flavors: 2 Coke, 1 Sprite). Money words like "30 cent discount", "give 1 case" or "price 36.00" fill in the discount.', okText: 'Save' });
            if (v == null) return;
            const d = setNote(line.productId, v.trim());
            if (d && (!line.discount || line.discount.fromNote)) toast(`Discount from note: ${discountLabel(d)}`);
          }}
          className="text-sm text-brand font-medium flex items-center gap-1 text-left"
        >
          <Icon name="note" className="w-4 h-4 shrink-0" />
          {line.note ? <span className="text-gray-700 font-normal break-words">Note: {line.note}</span> : 'Add note'}
        </button>
        <button
          type="button"
          onClick={async () => {
            const d = await askDiscount(name, line.discount);
            if (d !== undefined) setDiscount(line.productId, d);
          }}
          className="text-sm text-brand font-medium"
        >
          {hasDiscount(line.discount) ? 'Edit discount' : 'Add discount'}
        </button>
      </div>
    </li>
  );
});

export function CartScreen() {
  const storeId = useApp((s) => s.settings.selectedStoreId);
  const stores = useApp((s) => s.stores);
  const drafts = useApp((s) => s.drafts);
  const productById = useApp((s) => s.productById);
  const priceInfoById = useApp((s) => s.priceInfoById);
  const settings = useApp((s) => s.settings);
  const editingId = useApp((s) => (storeId ? s.editing.get(storeId) : undefined));
  const [editingNo, setEditingNo] = useState<string | null>(null);
  useEffect(() => {
    if (!editingId) return setEditingNo(null);
    getOrder(editingId).then((o) => setEditingNo(o?.orderNo ?? null));
  }, [editingId]);
  const store = stores.find((s) => s.id === storeId);
  const lines = (storeId && drafts.get(storeId)) || [];
  const totals = cartTotals(lines, getState());

  const buildPdfOrder = (): PdfOrder | null => {
    if (!store) return null;
    const s = getState();
    return {
      company: { companyName: s.settings.companyName, companyAddress: s.settings.companyAddress, companyPhone: s.settings.companyPhone },
      logoDataUrl: s.settings.logoDataUrl,
      store: { name: store.name, address: store.address, phone: store.phone, manager: store.manager },
      rep: { name: s.settings.repName, phone: s.settings.repPhone },
      date: new Date(),
      lines: lines.map((l) => {
        const p = s.productById.get(l.productId);
        const info = s.priceInfoById.get(l.productId) || null;
        return { name: p ? displayName(p) : '(deleted product)', qty: l.qty, priceCents: info?.cents ?? null, note: l.note, approx: info?.status === 'approximate', discount: l.discount };
      }),
      totals: cartTotals(lines, s),
      // shown (not used up) while this new store's first order is still a draft
      newStoreFirstOrder: isFirstOrderPending(store.id, s),
    };
  };

  return (
    <div className="min-h-full flex flex-col">
      <div className="sticky top-0 z-10 shadow-sm">
        <TopBar />
      </div>
      {!store ? (
        <div className="p-6 text-center">
          <p className="text-gray-600 mb-4">Select a store to see its cart. Each store has its own separate order.</p>
          <button type="button" className={`${btnSecondary} mx-auto`} onClick={() => pickStore()}>
            Select store
          </button>
        </div>
      ) : (
        <>
          <div className="px-3 py-2 text-sm text-gray-600 bg-gray-50 border-b border-gray-200">
            <div className="truncate">{store.address}</div>
            {(store.phone || store.manager) && <div className="truncate">{[store.manager, store.phone].filter(Boolean).join(' · ')}</div>}
          </div>
          {editingId && (
            <div className="mx-3 mt-3 p-3 rounded-xl bg-blue-50 border border-blue-300 text-blue-900 text-sm" data-testid="editing-banner">
              <b>Editing order #{editingNo ?? '…'}.</b> Change products, quantities, notes or discounts, then tap <b>Update Order</b>. The order keeps its number and shows as updated — it is not added as a new order.
              <button
                type="button"
                className="block mt-2 text-blue-800 font-semibold underline"
                onClick={async () => {
                  if (await confirmDialog('Stop editing?', 'The cart is emptied and the order stays exactly as it was.', 'Stop editing')) cancelEdit(store.id);
                }}
              >
                Stop editing (keep the order as it was)
              </button>
            </div>
          )}
          {!editingId && isFirstOrderPending(store.id) && (
            <div className="mx-3 mt-3 p-3 rounded-xl bg-red-50 border border-red-300 text-red-800 text-sm" data-testid="new-store-banner">
              <b>NEW STORE — FIRST ORDER.</b> The order PDF shows this label. It is used up when you finalize this order; later orders won't show it.
            </div>
          )}
          {totals.unpricedLines > 0 && (
            <div className="mx-3 mt-3 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-sm flex gap-2" role="alert">
              <Icon name="alert" className="w-5 h-5 shrink-0" />
              <span>
                <b>{totals.unpricedLines} product(s) have no price</b> ({totals.unpricedCases} case{totals.unpricedCases === 1 ? '' : 's'}). They are still ordered, but the Total Order Value below does not include them.
              </span>
            </div>
          )}
          {lines.length === 0 ? (
            <div className="text-center py-14 px-6 text-gray-500">
              <p className="font-semibold text-gray-700 text-lg mb-1">Cart is empty</p>
              <p className="mb-4">Use + on the Products screen to add cases.</p>
              <button type="button" className={`${btnSecondary} mx-auto`} onClick={() => go('products')}>
                Browse products
              </button>
            </div>
          ) : (
            <ul className="bg-white mt-3 border-y border-gray-200">
              {lines.map((l) => {
                const p = productById.get(l.productId);
                return <CartRow key={l.productId} line={l} p={p} info={priceInfoById.get(l.productId) || NO_PRICE} />;
              })}
            </ul>
          )}

          {lines.length > 0 && (
            <div className="p-3 space-y-3">
              <Card className="p-4" >
                <div className="grid grid-cols-3 gap-2 text-center" data-testid="cart-summary">
                  <div>
                    <div className="text-xs text-gray-500">Total Products</div>
                    <div className="text-2xl font-bold tabular-nums" data-testid="total-products">{totals.products}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">Total Cases</div>
                    <div className="text-2xl font-bold tabular-nums" data-testid="total-cases">{totals.cases}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">Order Value</div>
                    <div className="text-xl font-bold tabular-nums text-brand" data-testid="total-value">{formatCents(totals.valueCents)}</div>
                  </div>
                </div>
                {(totals.discountCents ?? 0) > 0 && (
                  <div className="mt-3 pt-2 border-t border-gray-100 text-sm space-y-0.5" data-testid="discount-summary">
                    <div className="flex justify-between"><span className="text-gray-600">Subtotal</span><span className="tabular-nums">{formatCents(totals.grossCents ?? 0)}</span></div>
                    <div className="flex justify-between text-green-800"><span>Discounts</span><span className="tabular-nums">−{formatCents(totals.discountCents ?? 0)}</span></div>
                    <div className="flex justify-between font-bold"><span>Total Order Value</span><span className="tabular-nums">{formatCents(totals.valueCents)}</span></div>
                  </div>
                )}
                {totals.unpricedLines > 0 && <p className="text-xs text-amber-800 mt-2 text-center">Excludes {totals.unpricedLines} unpriced product(s) — total is incomplete.</p>}
                {(totals.approxLines ?? 0) > 0 && (
                  <p className="text-xs text-orange-700 mt-1 text-center" data-testid="approx-note">
                    Includes {totals.approxLines} approximate price{totals.approxLines === 1 ? '' : 's'} (orange).
                  </p>
                )}
              </Card>
              {!settings.repPhone && (
                <p className="text-sm text-gray-600 px-1">
                  Tip: add your phone number in <a href="#/settings" className="text-brand font-semibold underline">Settings</a> so it appears on the PDF.
                </p>
              )}
              <PdfActions getOrder={buildPdfOrder} />
              <button
                type="button"
                className={`${btnSecondary} w-full border-brand text-brand`}
                onClick={async () => {
                  const ok = await confirmDialog(
                    editingId ? `Update order #${editingNo ?? ''}?` : 'Finalize this order?',
                    <>
                      {editingId
                        ? `Saves the changes as the updated version of order #${editingNo ?? ''} (${totals.products} products, ${totals.cases} cases). Order History shows it once, marked Updated; the earlier version is kept inside the order.`
                        : `Saves a permanent copy in Order History (${totals.products} products, ${totals.cases} cases) and empties this store's cart. You can still download the PDFs from Order History.`}
                      {totals.unpricedLines > 0 && <b className="block mt-2 text-amber-800">{totals.unpricedLines} product(s) have no price.</b>}
                    </>,
                    editingId ? 'Update Order' : 'Finalize',
                  );
                  if (!ok) return;
                  try {
                    const o = await finalizeOrder(store.id);
                    toast(o.revision ? `Order ${o.orderNo} updated` : `Order ${o.orderNo} saved`);
                    go('orders/' + o.id);
                  } catch (e) {
                    toast((e as Error).message, 'err');
                  }
                }}
              >
                <Icon name="check" /> {editingId ? 'Update Order' : 'Finalize Order'}
              </button>
              <button
                type="button"
                className={`${btnDanger} w-full`}
                onClick={async () => {
                  if (await confirmDialog('Clear this cart?', `Remove all ${totals.products} products from ${store.name}'s draft order?`, 'Clear cart', true)) clearDraft(store.id);
                }}
              >
                Clear cart
              </button>
              <div className="h-2" />
            </div>
          )}
        </>
      )}
      {lines.length > 0 && store && (
        <div className="sticky bottom-0 z-10 bg-brand text-white px-4 py-2 flex items-center justify-between text-sm font-semibold shadow-lg">
          <span>
            {totals.products} products · {totals.cases} cases
          </span>
          <span className="tabular-nums text-base">
            {formatCents(totals.valueCents)}
            {totals.unpricedLines > 0 && <Badge tone="amber">+{totals.unpricedLines} unpriced</Badge>}
          </span>
        </div>
      )}
    </div>
  );
}
