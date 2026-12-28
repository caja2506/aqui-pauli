import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, Search } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatCRC } from '../../utils/formatters';
import { normalize } from '../../utils/inventory';
import { saleChannels, salePayments } from '../../utils/saleOptions';
import { PAYMENT_METHOD_LABELS } from '../../utils/constants';
import { manageSale, saveSaleCosts, saleError } from '../../services/salesService';

const action = 'inline-flex justify-center items-center text-sm font-semibold rounded-xl px-3 py-2.5 min-h-10';
const field = 'h-11 min-w-0 w-full text-base sm:text-sm rounded-xl px-3 bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-rose-500';
const day = iso => iso.split('-').reverse().join('/');

function RecordActions({ row, savedCosts, onChange }) {
  const { user } = useAuth();
  const [mode, setMode] = useState('');
  const [values, setValues] = useState([]);
  const [previous, setPrevious] = useState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const costMode = mode === 'costs';
  const cancel = () => { setMode(''); setError(''); };
  async function confirm(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (costMode) {
        await saveSaleCosts(row, values.map(v => v === '' ? null : Number(v)), user.uid, previous);
      } else {
        await manageSale({ action: 'void', saleId: row.id, expectedPaymentRevision: row.paymentRevision });
      }
      cancel();
      onChange(costMode ? 'Costos actualizados.' : 'Venta anulada. Las unidades volvieron al inventario.');
    } catch (err) {
      setError(saleError(err));
    } finally { setBusy(false); }
  }

  if (!mode) return <div className="flex flex-wrap gap-2">
    {row.channel !== 'web' && <Link to="/admin/pedidos" state={{ orderNumber: row.label }}
      className={action + ' bg-white border border-slate-200 text-rose-700'}>Editar pago</Link>}
    {!!row.items.length && <button className={action + ' bg-white border border-slate-200 text-rose-700'} onClick={() => {
      setValues(row.items.map(l => String(l.unitCost ?? '')));
      setPrevious(savedCosts);
      setMode('costs');
    }}>{row.grossProfit == null ? 'Completar costos' : 'Editar costos'}</button>}
    {row.channel !== 'web' && <button className={action + ' text-red-700 hover:bg-red-50'} onClick={() => setMode('void')}>Anular venta</button>}
  </div>;
  return <form onSubmit={confirm} className="rounded-xl p-3 bg-white border border-slate-200 space-y-3">
    {costMode ? <>
      <p className="text-sm font-bold">Costo por unidad (₡)</p>
      {row.items.map((item, i) => <label key={i} className="flex items-center justify-between gap-2 text-sm">
        <span className="min-w-0 break-words">{[item.productName, item.variantName || item.sku].filter(Boolean).join(' · ')}</span>
        <input className={field + ' max-w-32'} type="number" min="0" max="1000000000" step="1" inputMode="numeric" value={values[i] ?? ''}
          placeholder="Pendiente" disabled={busy} onChange={e => setValues(values.map((v, j) => i === j ? e.target.value : v))}/>
      </label>)}
      <p className="text-xs text-slate-600">El costo se guarda solo para esta venta. Dejá en blanco lo que aún no sepás.</p>
    </> : <p className="text-sm text-red-900">¿Anular {row.label} por {formatCRC(row.total)}? Se devolverán las unidades al inventario y se corregirán los totales del cliente. Esto no devuelve dinero al comprador.</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <button disabled={busy} type="button" onClick={cancel} className={action}>Cancelar</button>
      <button disabled={busy} className={action + (costMode ? ' bg-rose-600' : ' bg-red-700') + ' text-white disabled:opacity-60'}>
        {busy ? 'Guardando…' : costMode ? 'Guardar costos' : 'Confirmar anulación'}
      </button>
    </div>
  </form>;
}

function SaleRow({ row, savedCosts, onChange }) {
  const [open, setOpen] = useState(false);
  const voided = row.status === 'voided';
  const customer = row.customerName || 'Sin cliente';
  const name = row.items[0]?.productName || row.label;
  return <div>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
      className="w-full flex text-left gap-3 px-4 py-3 sm:px-5 items-center hover:bg-slate-50">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-slate-900">{name}{row.items.length > 1 && ' +' + (row.items.length - 1)}</p>
        <p className="text-xs text-slate-600 mt-1 break-words">
          {day(row.date)} · {saleChannels[row.channel]}<span className="hidden sm:inline"> · </span>
          <span className="block sm:inline mt-0.5 font-medium">{customer}</span>
        </p>
      </div>
      <div className="text-right text-sm">
        <b className={voided ? 'line-through text-slate-500' : ''}>{formatCRC(row.total)}</b>
        <p className={'text-xs mt-1 ' + (voided ? 'text-red-700' : row.grossProfit == null ? 'text-amber-800' : 'text-slate-600')}>
          {voided ? 'Anulada' : row.grossProfit == null ? 'Costo pendiente' : 'Ganancia ' + formatCRC(row.grossProfit)}
        </p>
      </div>
      <ChevronDown className={'size-4 shrink-0 text-slate-500 ' + (open ? 'rotate-180' : '')}/>
    </button>
    {open && <div className="bg-slate-50 px-4 sm:px-5 py-4 space-y-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <span><Link className="text-rose-700 font-semibold hover:underline" to="/admin/pedidos" state={{ orderNumber: row.label }}>{row.label} →</Link> · {salePayments[row.paymentMethod] || PAYMENT_METHOD_LABELS[row.paymentMethod] || row.paymentMethod || 'Pago registrado'}</span>
        {row.contactId && <Link to="/admin/crm" state={{ contactId: row.contactId }} className="text-rose-700 font-semibold inline-flex items-center gap-1">{customer} · CRM <ArrowUpRight size={14}/></Link>}
      </div>
      {row.items.map((item, i) => <div key={i} className="flex gap-3 justify-between border-t border-slate-200 pt-2">
        <div className="min-w-0">
          <div className="font-semibold break-words">{[item.productName, item.variantName || item.sku].filter(Boolean).join(' · ')}</div>
          <div className="text-xs text-slate-600 mt-1">{item.quantity} × {formatCRC(item.price)}
            {Math.round(100 * item.price * item.quantity) > Math.round(100 * item.lineTotal) && ' · Descuento ' + formatCRC(item.price * item.quantity - item.lineTotal)}
            {' · '}Costo unitario {item.unitCost === null ? 'pendiente' : formatCRC(item.unitCost)}</div>
        </div>
        <b>{formatCRC(item.lineTotal)}</b>
      </div>)}
      {!row.items.length && <p className="text-amber-800">Revisá el detalle del pedido. No se incluyó en las unidades ni en la ganancia.</p>}
      {row.notes && <p className="text-slate-600 break-words whitespace-pre-wrap">{row.notes}</p>}
      {!voided && <RecordActions key={row.paymentRevision} row={row} savedCosts={savedCosts} onChange={onChange}/>}
    </div>}
  </div>;
}

export default function SaleHistory({ rows, costs, onChange }) {
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const terms = normalize(query).split(/\s+/);
  const filtered = rows.filter(row => {
    if (pending && (row.grossProfit !== null || row.status !== 'completed')) return false;
    const text = normalize([row.label, row.customerName, ...row.items.flatMap(i => [i.productName, i.variantName, i.sku])].join(' '));
    return terms.every(t => text.includes(t));
  });
  const byKey = new Map(costs.map(c => [c.id, c]));
  return <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
      <h2 className="font-bold">Historial</h2>
      <div className="relative min-w-0 sm:max-w-sm flex-1 basis-full sm:basis-48 max-sm:order-last">
        <Search size={16} className="absolute left-3 top-3.5 text-slate-400"/>
        <input type="search" aria-label="Buscar en el historial" value={query} onChange={e => setQuery(e.target.value)}
          placeholder="Cliente, producto o código" className={field + ' pl-9!'}/>
      </div>
      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={pending} onChange={e => setPending(e.target.checked)} className="size-4 accent-rose-600"/> Costos pendientes</label>
    </div>
    <div className="divide-y divide-slate-100 border-t border-slate-100">
      {filtered.map(row => <SaleRow key={row.key} row={row} savedCosts={byKey.get(row.key)} onChange={onChange}/>)}
      {!filtered.length && <p className="py-6 text-center text-sm text-slate-500">Sin resultados en el historial.</p>}
    </div>
  </section>;
}
