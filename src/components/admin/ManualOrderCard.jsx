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
const control = 'block w-full min-w-0 mt-1 rounded-xl border min-h-11 font-semibold text-sm disabled:opacity-60';
const field = control + ' border-slate-200 bg-white px-3';
const selector = control + ' px-2 cursor-pointer';
const button = 'rounded-xl px-3 min-h-11 text-sm font-bold disabled:opacity-60';
const day = value => value?.split('-').reverse().join('/') || '—';

export default function ManualOrderCard({ sale }) {
  const [expanded, setExpanded] = useState(false);
  const [operation, setOperation] = useState(null);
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

  // La misma tarjeta puede haber pasado por varios cobros y correcciones.
  // La confirmación solo sirve para la versión que vio la administradora.
  const revision = sale.paymentRevision ?? 0;
  const changed = operation && (operation.id !== sale.id || operation.revision !== revision
    || operation.status !== sale.status || operation.stage !== status);
  const action = canChange && !changed ? operation?.action : null;
  const collecting = action === 'collect';
  const reopening = action === 'reopen';
  const deducted = sale.stockDeducted === true;

  function start(next) {
    if (inFlight.current || !canChange) return;
    if (next && !(pending ? ['collect', 'cancel'] : ['reopen', 'void']).includes(next)) return;
    setError('');
    setOperation(next ? { action: next, id: sale.id, revision, status: sale.status, stage: status } : null);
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
      await manageSale({
        saleId: sale.id, ...change,
        ...(change.action !== 'stage' && { expectedPaymentRevision: operation.revision }),
      });
      setOperation(null);
    } catch (err) {
      setError(saleError(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function confirm(event) {
    event.preventDefault();
    if (!action) return;
    if (collecting && (!date || date < orderDate || date > today || !Object.hasOwn(salePayments, paymentMethod))) {
      setError('Revisá la fecha y la forma de pago.');
      return;
    }
    return save(collecting ? { action, paymentMethod, date } : { action });
  }

  const closing = action === 'cancel' || action === 'void';
  const details = expanded && <div className="border-t border-slate-100 bg-slate-50 p-4 sm:px-5 space-y-3 text-sm">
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
      {pending && <p className="text-xs text-amber-900">
        {deducted ? 'Las unidades ya se descontaron del inventario.' : 'El pedido tiene unidades reservadas.'}
        {' '}Cuando recibás el pago, elegí Pagado en el campo Pago.
      </p>}
      {canChange && !action && <button type="button" disabled={busy} className={button + ' text-red-700 hover:bg-red-50'}
        onClick={() => start(pending ? 'cancel' : 'void')}>{pending ? 'Cancelar pedido' : 'Anular venta'}</button>}
    </div>;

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
          {!canChange && <span className="block text-xs font-semibold text-slate-600">
            {sale.status === 'voided' ? 'Venta anulada' : 'Sin cobro'}
          </span>}
        </span>
      </button>
      {canChange ? <div className="flex flex-wrap flex-1 basis-88 gap-2 min-w-0 max-w-full">
        <label className="min-w-0 flex-[1.2_1_10.5rem] text-xs font-semibold text-slate-600">Pago
          <select aria-label={'Pago del pedido ' + number} value={sale.status} disabled={busy || !!action}
            className={selector + ' ' +
              (pending ? 'text-amber-900 border-amber-200 bg-amber-50' : 'text-emerald-800 border-emerald-200 bg-emerald-50')}
            onChange={e => {
              if (e.target.value === 'completed' && pending) start('collect');
              if (e.target.value === 'pending' && paid) start('reopen');
            }}>
            <option value="pending">Pendiente de pago</option>
            <option value="completed">Pagado</option>
          </select>
        </label>
        <label className="min-w-0 flex-[1_1_9.5rem] text-xs font-semibold text-slate-600">Entrega
          <select aria-label={'Estado del pedido ' + number} value={status} disabled={busy || !!action}
            className={selector + ' text-slate-900 border-slate-200 bg-white'}
            onChange={e => save({ action: 'stage', expectedOrderStatus: status, orderStatus: e.target.value })}>
            {options.map(stage => <option key={stage} value={stage}>
              {['pagado', 'pendiente_pago'].includes(stage) ? 'Sin definir' : ORDER_STATUS_LABELS[stage]}
            </option>)}
          </select>
        </label>
      </div> : <StatusBadge status={status}/>}
    </div>

    {closing && details}
    {action && <form onSubmit={confirm} className="border-t border-slate-100 bg-slate-50 p-4 sm:px-5 space-y-3 text-sm">
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {collecting ? <>
          <p className="font-bold">¿Recibiste el pago completo de {total}?</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold">Medio de pago
              <select required className={field} value={paymentMethod} onChange={e => setMethod(e.target.value)}>
                <option value="">Elegí un medio</option>
                {Object.entries(salePayments).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold">Fecha de pago
              <input type="date" required className={field} min={orderDate} max={today} value={date} onChange={e => setDate(e.target.value)}/>
            </label>
          </div>
          <p className="text-slate-600">{deducted
            ? 'La venta volverá al reporte del mes del pago. Las unidades ya se descontaron del inventario.'
            : 'Se registrará la venta y se descontarán las unidades reservadas del inventario.'}</p>
        </> : reopening ? <>
          <p className="font-bold">¿Marcar el pedido {number} como pendiente de pago?</p>
          <p>Se restarán {total} de las ventas cobradas y se actualizará el historial del cliente.
            El pedido y su entrega se mantienen. No se devuelve dinero ni se liberan unidades.</p>
        </> : <p className="text-red-900">{action === 'cancel'
          ? '¿Cancelar el pedido ' + number + '? ' + (deducted
            ? 'Las unidades volverán al inventario. Confirmá solo si recuperaste los productos.'
            : 'Las unidades reservadas quedarán libres y no se registrará ningún cobro.')
          : '¿Anular la venta ' + number + ' por ' + total + '? Las unidades volverán al inventario y se corregirán los totales de ventas y del cliente. El dinero no se devuelve automáticamente.'}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} onClick={() => start('')}>Volver</button>
          <button type="submit" className={button + (collecting || reopening ? ' bg-rose-600' : ' bg-red-700') + ' text-white'}>
            {collecting ? 'Confirmar pago recibido' : reopening ? 'Confirmar pago pendiente' : action === 'cancel' ? 'Confirmar cancelación' : 'Confirmar anulación'}
          </button>
        </div>
      </fieldset>
    </form>}
    {busy && <p role="status" className="px-4 py-3 text-sm text-slate-600">Guardando…</p>}
    {changed && !busy && !error && <p role="alert" className="px-4 py-3 text-sm text-amber-900">
      El pedido cambió. Revisá los datos antes de volver a confirmar.
    </p>}
    {error && <p role="alert" className="px-4 py-3 text-sm text-red-700">{error}</p>}
    {!closing && details}
  </article>;
}
