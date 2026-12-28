import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { manageSale, saleError } from '../../services/salesService';
import { ORDER_STATUS_LABELS } from '../../utils/constants';
import { formatCRC } from '../../utils/formatters';
import { manualNumber, manualStatus } from '../../utils/manualOrders';
import { saleChannels, salePayments } from '../../utils/saleOptions';
import { costaRicaDate } from '../../utils/sales';
import StatusBadge from '../ui/StatusBadge';

const delivery = ['por_preparar', 'preparando', 'enviado', 'entregado'];
const stages = {
  pending: ['pendiente_pago', 'revision_manual', ...delivery],
  completed: ['pagado', ...delivery],
};
const field = 'min-w-0 rounded-xl border border-slate-200 bg-white px-3 min-h-11 font-semibold text-sm disabled:opacity-60';
const button = 'rounded-xl px-3 min-h-11 text-sm font-bold disabled:opacity-60';
const day = value => value?.split('-').reverse().join('/') || '—';

export default function ManualOrderCard({ sale }) {
  const [expanded, setExpanded] = useState(false);
  const [operation, setOperation] = useState('');
  const [date, setDate] = useState('');
  const [paymentMethod, setMethod] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const number = manualNumber(sale);
  const status = manualStatus(sale);
  const pending = sale.status === 'pending';
  const paid = sale.status === 'completed';
  const orderDate = sale.orderDate || sale.date;
  const items = sale.items || [];
  const quantity = items.reduce((n, item) => n + item.quantity, 0);
  const firstItem = [items[0]?.productName, items[0]?.variantName].filter(Boolean).join(' · ');
  const total = formatCRC(sale.total);
  const today = costaRicaDate();
  const options = stages[sale.status];
  const canChange = (paid || pending) && !sale.archivedAsTest;

  // Una actualización en otro dispositivo invalida la confirmación anterior.
  const action = canChange && (pending ? ['cancel', 'collect'].includes(operation) : operation === 'void') ? operation : '';
  const collecting = action === 'collect';

  function start(next) {
    if (inFlight.current) return;
    setError('');
    setOperation(next);
    if (next === 'collect') {
      setMethod(sale.paymentMethod || '');
      setDate(today);
    }
  }

  async function save(change) {
    if (!canChange || inFlight.current) return;
    if (change.action === 'stage') {
      if (action || status === change.orderStatus || !options.includes(change.orderStatus)) return;
    } else if (!action || change.action !== action) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await manageSale({ saleId: sale.id, ...change });
      setOperation('');
    } catch (err) {
      setError(saleError(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function confirm(event) {
    event.preventDefault();
    if (collecting && (!date || date < orderDate || date > today || !Object.hasOwn(salePayments, paymentMethod))) {
      setError('Revisá la fecha y la forma de pago.');
      return;
    }
    return save(collecting ? { action, paymentMethod, date } : { action });
  }

  return <article className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
    <div className="flex flex-wrap items-center gap-3 p-4 sm:px-5">
      <button type="button" aria-expanded={expanded} data-testid={'manual-order-summary-' + sale.id}
        className="flex flex-1 basis-80 items-center gap-3 min-w-0 min-h-11 text-left rounded-lg hover:bg-slate-50"
        onClick={() => setExpanded(!expanded)}>
        <ChevronDown size={16} className={'shrink-0 text-slate-500 transition-transform ' + (expanded ? 'rotate-180' : '')}/>
        <span className="flex-1 min-w-0">
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
            <span className="font-mono font-bold text-indigo-600">{number}</span>
            <time dateTime={orderDate}>{day(orderDate)}</time>
          </span>
          <span className="block truncate text-sm font-bold text-slate-900">{sale.customerName || firstItem || 'Sin cliente'}</span>
          <span className="block text-xs text-slate-600">{saleChannels[sale.channel] || 'Otro canal'} · {quantity} {quantity === 1 ? 'unidad' : 'unidades'}</span>
        </span>
        <span className="shrink-0 text-right">
          <strong className={'block tabular-nums ' + (paid || pending ? 'text-slate-900' : 'text-slate-500 line-through')}>{total}</strong>
          <span className={'block text-xs font-semibold ' + (pending ? 'text-amber-800' : paid ? 'text-emerald-700' : 'text-slate-600')}>
            {pending ? 'Pago pendiente' : paid ? 'Pago recibido' : sale.status === 'voided' ? 'Venta anulada' : 'Sin cobro'}
          </span>
        </span>
      </button>
      {canChange ? <div className="flex flex-wrap gap-2 items-center max-w-full">
        <select aria-label={'Estado del pedido ' + number} value={status} disabled={busy || !!action}
          className={field + ' flex-1 max-w-full'}
          onChange={e => save({ action: 'stage', expectedOrderStatus: status, orderStatus: e.target.value })}>
          {options.map(stage => <option key={stage} value={stage}>{ORDER_STATUS_LABELS[stage]}</option>)}
        </select>
        {pending && !action && <button type="button" disabled={busy} className={button + ' bg-rose-600 text-white hover:bg-rose-700'}
          onClick={() => start('collect')}>Registrar pago</button>}
      </div> : <StatusBadge status={status}/>}
    </div>

    {expanded && <div className="border-t border-slate-100 bg-slate-50 p-4 sm:px-5 space-y-3 text-sm">
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-3">
        {items.map((item, i) => <li key={i} className="flex items-center gap-2 py-3">
          <div className="flex-1 min-w-0 break-words">
            <p className="font-bold text-slate-900">{item.productName || item.sku || 'Producto'}</p>
            <p className="text-xs text-slate-600">{[item.variantName, item.sku].filter(Boolean).join(' · ')}</p>
            <p className="text-xs text-slate-600">{item.quantity} × {formatCRC(item.price)}</p>
          </div>
          <strong className="tabular-nums">{formatCRC(item.lineTotal ?? item.quantity * item.price)}</strong>
        </li>)}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>{pending ? 'Pago previsto' : paid ? 'Cobrado el ' + day(sale.date) : 'Método de pago'} · {salePayments[sale.paymentMethod] || 'Sin indicar'}</p>
        {sale.contactId && <Link to="/admin/crm" state={{ contactId: sale.contactId }} className="font-semibold text-rose-700 hover:underline">Ver cliente en CRM →</Link>}
      </div>
      {(sale.customerPhone || sale.customerEmail) && <p className="break-words text-slate-600">{[sale.customerPhone, sale.customerEmail].filter(Boolean).join(' · ')}</p>}
      {sale.notes && <p className="whitespace-pre-wrap break-words text-slate-700">{sale.notes}</p>}
      {pending && <p className="text-xs text-amber-900">El pedido tiene unidades reservadas. Aunque lo marques como entregado, el pago queda pendiente hasta que lo registrés.</p>}
      {canChange && !action && <button type="button" disabled={busy} className={button + ' text-red-700 hover:bg-red-50'}
        onClick={() => start(pending ? 'cancel' : 'void')}>{pending ? 'Cancelar pedido' : 'Anular venta'}</button>}
    </div>}

    {action && <form onSubmit={confirm} className="border-t border-slate-100 bg-slate-50 p-4 sm:px-5 space-y-3 text-sm">
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {collecting ? <>
          <p className="font-bold">¿Recibiste el pago completo de {total}?</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold">Medio de pago
              <select required className={field + ' block w-full mt-1'} value={paymentMethod} onChange={e => setMethod(e.target.value)}>
                <option value="">Elegí un medio</option>
                {Object.entries(salePayments).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold">Fecha de pago
              <input type="date" required className={field + ' block w-full mt-1'} min={orderDate} max={today} value={date} onChange={e => setDate(e.target.value)}/>
            </label>
          </div>
          <p className="text-slate-600">Se registrará la venta y se descontarán las unidades reservadas del inventario.</p>
        </> : <p className="text-red-900">{action === 'cancel'
          ? '¿Cancelar el pedido ' + number + '? Las unidades reservadas quedarán libres y no se registrará ningún cobro.'
          : '¿Anular la venta ' + number + ' por ' + total + '? Las unidades volverán al inventario y se corregirán los totales de ventas y del cliente. El dinero no se devuelve automáticamente.'}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} onClick={() => start('')}>Volver</button>
          <button type="submit" className={button + (collecting ? ' bg-rose-600' : ' bg-red-700') + ' text-white'}>
            {collecting ? 'Confirmar pago recibido' : action === 'cancel' ? 'Confirmar cancelación' : 'Confirmar anulación'}
          </button>
        </div>
      </fieldset>
    </form>}
    {busy && <p role="status" className="px-4 py-3 text-sm text-slate-600">Guardando…</p>}
    {error && <p role="alert" className="px-4 py-3 text-sm text-red-700">{error}</p>}
  </article>;
}
