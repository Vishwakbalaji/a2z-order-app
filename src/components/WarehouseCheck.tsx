import { useEffect, useRef, useState } from 'react';
import { Card, Icon, btnSecondary, confirmDialog, toast } from './ui';
import { deleteWarehouseCopy, getWarehouseDoc, saveWarehouseCopy } from '../state/store';
import { compareWithOrder, type WarehouseReport } from '../lib/warehouse';
import { formatCents } from '../lib/money';
import type { Order, OrderDoc } from '../types';

const fmt = (t: number) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const STATUS: Record<string, { text: string; cls: string }> = {
  ok: { text: '✓ OK', cls: 'text-green-700' },
  qty: { text: 'Cases differ', cls: 'text-red-700' },
  price: { text: 'Price differs', cls: 'text-red-700' },
  missing: { text: 'Not on their copy', cls: 'text-red-700' },
};

/**
 * Warehouse copy of the order: upload (PDF or photo), see the comparison, replace it when they send a corrected copy.
 * Compared with this order version (the latest one when opened from Order History).
 */
export function WarehouseCheck({ order }: { order: Order }) {
  const [doc, setDoc] = useState<OrderDoc | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    getWarehouseDoc(order.id).then((d) => setDoc(d ?? null));
  }, [order.id]);
  const report: WarehouseReport | null = doc ? compareWithOrder(order, doc.lines) : null;

  const upload = async (file: File) => {
    if (doc && !(await confirmDialog('Replace the warehouse copy?', 'The old copy is deleted and the new one is checked against your order.', 'Replace'))) return;
    setBusy('Reading…');
    try {
      const d = await saveWarehouseCopy(order, file, setBusy);
      setDoc(d);
      const r = compareWithOrder(order, d.lines);
      toast(!r.readable ? 'Saved, but no product lines could be read' : r.issues ? `${r.issues} difference(s) found` : 'Everything matches');
    } catch (e) {
      toast((e as Error).message || 'Could not read that file', 'err');
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <Card className="p-3 text-sm space-y-2" data-testid="warehouse-card">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold text-[15px]">Warehouse copy</div>
        {report && (
          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${!report.readable || report.issues ? 'bg-red-100 text-red-800' : 'bg-green-100 text-green-800'}`} data-testid="warehouse-status">
            {!report.readable ? 'Could not read' : report.issues ? `${report.issues} difference${report.issues === 1 ? '' : 's'}` : 'All match ✓'}
          </span>
        )}
      </div>
      {doc === null && <p className="text-gray-600">When the warehouse sends their copy of this order (PDF or photo), upload it here. The app checks every product, case count and price against your order.</p>}
      {doc && (
        <div className="text-xs text-gray-500">
          {doc.fileName} · uploaded {fmt(doc.uploadedAt)} · {doc.method === 'pdf-text' ? 'PDF' : 'read from image'}
        </div>
      )}
      {report && !report.readable && <p className="text-red-800">No product lines could be read from this copy. Try a clearer photo (flat, bright, whole page) or the PDF.</p>}
      {report && report.readable && (
        <ul className="divide-y divide-gray-100" data-testid="warehouse-items">
          {report.items.map((it) => (
            <li key={it.lineIndex} className="py-1.5">
              <div className="flex justify-between gap-2">
                <span className="break-words">{it.name}</span>
                <span className={`shrink-0 font-semibold ${STATUS[it.status].cls}`}>{STATUS[it.status].text}</span>
              </div>
              {it.status === 'qty' && (
                <div className="text-xs text-red-700">
                  You ordered {it.orderedQty} · they show {it.sentQty}
                </div>
              )}
              {it.status === 'price' && (
                <div className="text-xs text-red-700">
                  Your price {it.ourPriceCents == null ? '—' : formatCents(it.ourPriceCents)} · theirs {it.theirPriceCents == null ? '—' : formatCents(it.theirPriceCents)}
                </div>
              )}
            </li>
          ))}
          {report.extras.map((x, i) => (
            <li key={'x' + i} className="py-1.5 flex justify-between gap-2">
              <span className="break-words text-gray-700">{x.text}</span>
              <span className="shrink-0 font-semibold text-red-700">Extra on their copy</span>
            </li>
          ))}
        </ul>
      )}
      {busy && <p className="text-brand font-semibold" role="status">{busy}</p>}
      <input ref={input} type="file" accept="application/pdf,image/*" className="hidden" data-testid="warehouse-file" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!!busy} className={`${btnSecondary} flex-1 min-w-[10rem]`} onClick={() => input.current?.click()}>
          <Icon name="upload" /> {doc ? 'Upload corrected copy' : 'Upload warehouse copy'}
        </button>
        {doc && (
          <>
            <button type="button" className="h-11 px-3 rounded-xl border border-gray-300 font-semibold" onClick={() => window.open(URL.createObjectURL(doc.blob), '_blank')}>
              View
            </button>
            <button
              type="button"
              className="h-11 px-3 rounded-xl text-red-600 font-semibold"
              onClick={async () => {
                if (!(await confirmDialog('Delete the warehouse copy?', 'Only the uploaded copy is deleted; the order stays.', 'Delete', true))) return;
                await deleteWarehouseCopy(order.id);
                setDoc(null);
              }}
            >
              Delete
            </button>
          </>
        )}
      </div>
    </Card>
  );
}
