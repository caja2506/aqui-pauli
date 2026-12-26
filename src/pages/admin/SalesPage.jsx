import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, Plus, ReceiptText, X } from 'lucide-react';
import useSales from '../../hooks/useSales';
import usePageTitle from '../../hooks/usePageTitle';
import { costaRicaDate, summarizeSales } from '../../utils/sales';
import { saleChannels } from '../../utils/saleOptions';
import { formatCRC } from '../../utils/formatters';
import SaleForm from '../../components/admin/SaleForm';
import SaleHistory from '../../components/admin/SaleHistory';

const card = 'bg-white border border-slate-200 rounded-2xl';
const stepButton = 'h-11 w-10 shrink-0 grid place-items-center hover:bg-slate-50 disabled:text-slate-300';
const monthFormatter = new Intl.DateTimeFormat('es-CR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function Month({ value, change }) {
  const current = costaRicaDate().slice(0, 7);
  const date = new Date(value + '-01T12:00:00Z');
  function move(delta) {
    const next = new Date(date);
    next.setUTCMonth(next.getUTCMonth() + delta);
    change(next.toISOString().slice(0, 7));
  }
  return <div className="flex items-center rounded-xl bg-white border border-slate-200 overflow-hidden max-w-full">
    <button aria-label="Mes anterior" className={stepButton} disabled={value <= '0001-01'} onClick={() => move(-1)}><ChevronLeft size={18}/></button>
    <label className="relative flex-1 h-11 min-w-0 grid place-items-center px-2 cursor-pointer focus-within:ring-2 focus-within:ring-inset focus-within:ring-rose-500">
      <span className="text-sm font-bold first-letter:uppercase">{monthFormatter.format(date)}</span>
      <input type="month" aria-label="Mes de ventas" className="opacity-0 absolute inset-0 w-full h-full cursor-pointer" value={value} min="0001-01" max={current}
        onClick={e => { if (typeof e.currentTarget.showPicker === 'function') e.currentTarget.showPicker(); }}
        onChange={e => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value) && e.target.value <= current && e.target.value >= '0001-01') change(e.target.value); }}/>
    </label>
    <button aria-label="Mes siguiente" className={stepButton} disabled={value >= current} onClick={() => move(1)}><ChevronRight size={18}/></button>
  </div>;
}

function Breakdown({ title, items, byProduct = false }) {
  const [all, setAll] = useState(false);
  const value = item => byProduct ? item.quantity : item.total;
  return <section className={card + ' p-4 sm:p-5 min-w-0'}>
    <h2 className="font-bold mb-4">{title}</h2>
    <ul className="space-y-4">
      {items.slice(0, all ? items.length : 5).map(item => <li key={item.channel || item.productId || item.productName}>
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-semibold break-words min-w-0">{byProduct ? item.productName : saleChannels[item.channel]}</span>
          <span className="text-xs text-slate-500 whitespace-nowrap ml-auto">{byProduct ? item.quantity + ' uds.' : item.count + (item.count === 1 ? ' venta' : ' ventas')}</span>
          <strong className="whitespace-nowrap tabular-nums">{formatCRC(item.total)}</strong>
        </div>
        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mt-1.5" aria-hidden="true">
          <div className={'rounded-full h-full ' + (byProduct ? 'bg-rose-500' : 'bg-teal-600')} style={{ width: (100 * value(item) / value(items[0])) + '%' }}/>
        </div>
      </li>)}
    </ul>
    {!items.length && <p className="text-sm text-slate-600">Sin detalle de productos.</p>}
    {items.length > 5 && <button className="pt-4 text-rose-700 font-bold text-sm" onClick={() => setAll(!all)}>{all ? 'Ver menos' : 'Ver todos (' + items.length + ')'}</button>}
  </section>;
}

function MonthlyReport({ month, channel, onChange }) {
  const { rows, costs, loading, error, retry } = useSales(month, channel);
  if (loading) return <p role="status" className="p-6 text-sm text-slate-600">Cargando ventas…</p>;
  if (error) return <div role="alert" className={card + ' py-8 text-center text-sm'}>No se pudo verificar el historial completo.
    <button className="mx-3 text-rose-700 font-bold" onClick={retry}>Reintentar</button></div>;
  const stats = summarizeSales(rows);
  const metrics = [
    ['Total vendido', formatCRC(stats.total), 'Sin envío'],
    [stats.missingCosts ? 'Ganancia parcial' : 'Ganancia bruta', stats.grossProfit == null ? '—' : formatCRC(stats.grossProfit),
      stats.missingCosts ? 'Con costo en ' + (stats.count - stats.missingCosts) + ' de ' + stats.count + ' ventas' : 'Venta menos costo'],
    ['Unidades', stats.quantity, 'Productos vendidos'],
    ['Ventas', stats.count, 'Cobradas'],
  ];
  return <>
    <div className="grid grid-cols-2 lg:grid-cols-[1.3fr_1.3fr_1fr_1fr] gap-2 sm:gap-3">
      {metrics.map(([title, number, info], i) => <div key={title} className={card + ' min-w-0 p-3 sm:p-5'}>
        <p className="text-xs sm:text-sm font-semibold text-slate-600">{title}</p>
        <p className={'font-black text-lg sm:text-2xl mt-1 tracking-tight tabular-nums break-words ' +
          (i === 0 ? 'text-rose-700' : i === 1 && stats.grossProfit > 0 ? 'text-teal-700' : '')}>{number}</p>
        <p className="text-xs text-slate-500 mt-1">{info}</p>
      </div>)}
    </div>
    {stats.missingCosts > 0 && <p className="text-sm text-amber-900 bg-amber-50 border border-amber-100 px-4 py-3 rounded-xl">
      La ganancia solo incluye ventas con todos sus costos. Completalos en el historial.
    </p>}
    {rows.some(r => r.status === 'completed' && !r.items.length) && <p className="text-sm text-amber-900">Hay ventas sin detalle verificable. Su importe está incluido, pero faltan unidades en el desglose.</p>}
    {stats.count > 0 && <div className="grid lg:grid-cols-2 gap-3">
      <Breakdown title="Productos más vendidos" byProduct items={stats.byProduct}/>
      <Breakdown title="Ventas por canal" items={stats.byChannel}/>
    </div>}
    {rows.length ? <SaleHistory rows={rows} costs={costs} onChange={onChange}/> :
      <div className={card + ' p-8 text-center'}>
        <ReceiptText className="size-10 mx-auto mb-3 text-rose-500"/>
        <h2 className="font-bold">Sin ventas para esta selección</h2>
        <p className="text-sm text-slate-600 mt-2">Cambiá el mes o el canal para consultar otras ventas.</p>
      </div>}
  </>;
}

export default function SalesPage() {
  usePageTitle('Ventas | Aquí Pauli');
  const { state } = useLocation();
  const navigate = useNavigate();
  const [month, setMonth] = useState(() => costaRicaDate().slice(0, 7));
  const [channel, setChannel] = useState('');
  const [notice, setNotice] = useState('');
  const [initial, setInitial] = useState(() => state?.newSale ? state : null);

  function showReport(message = '') {
    setNotice(message);
    setInitial(null);
    if (state?.newSale) navigate('/admin/ventas', { replace: true, state: null });
    document.getElementById('admin-content')?.scrollTo(0, 0);
  }

  if (initial) return <SaleForm initial={initial} onCancel={() => showReport()} onSaved={(result, date) => {
    setMonth(date.slice(0, 7));
    setChannel('');
    showReport(result.status === 'voided' ? 'El registro ya estaba anulado.' :
      'Venta registrada por ' + formatCRC(result.total) + '. Inventario actualizado.');
  }}/>;

  return <div className="mx-auto max-w-6xl space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-black text-2xl text-slate-900 tracking-tight">Ventas del mes</h1>
      <button onClick={() => { setInitial({}); document.getElementById('admin-content')?.scrollTo(0, 0); }}
        className="inline-flex items-center gap-1.5 min-h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold px-3 sm:px-4 text-sm">
        <Plus size={17}/> Nueva venta
      </button>
    </div>
    {notice && <div role="status" className="flex items-center gap-2 bg-emerald-50 px-3 py-2 rounded-xl text-sm text-emerald-900">
      <Check className="size-4 shrink-0"/><span className="flex-1">{notice}</span>
      <button aria-label="Cerrar aviso" onClick={() => setNotice('')} className="p-1"><X size={17}/></button>
    </div>}
    <div className="flex flex-wrap gap-2">
      <Month value={month} change={v => { setMonth(v); setNotice(''); }}/>
      <select aria-label="Canal de ventas" className="rounded-xl h-11 px-3 bg-white border border-slate-200 text-sm font-semibold flex-1 sm:flex-none" value={channel}
        onChange={e => { setChannel(e.target.value); setNotice(''); }}>
        <option value="">Todos los canales</option>
        {Object.entries(saleChannels).map(([id, text]) => <option value={id} key={id}>{text}</option>)}
      </select>
    </div>
    <p className="text-xs text-slate-600">Mes según la fecha de pago en Costa Rica. Incluye ventas externas y pedidos web pagados en su totalidad. Excluye adelantos y anulaciones.</p>
    <MonthlyReport key={month} month={month} channel={channel} onChange={showReport}/>
  </div>;
}
