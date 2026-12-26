import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Boxes, PackagePlus, ReceiptText, RefreshCw, Search } from 'lucide-react';
import usePageTitle from '../../hooks/usePageTitle';
import { askStore } from '../../services/assistantClient';
import { saleChannels } from '../../utils/saleOptions';
import { costaRicaDate } from '../../utils/sales';
import { sportswearTypes } from '../../utils/sportswear';

const questions = [
  { name: 'consultar_inventario', title: '¿Qué tallas quedan?', section: 'inventario', icon: Boxes },
  { name: 'resumen_compras', title: '¿Cuánto compré?', section: 'compras', icon: PackagePlus },
  { name: 'resumen_ventas', title: '¿Cuánto vendí?', section: 'ventas', icon: ReceiptText },
];
const card = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';
const label = 'block min-w-0 text-xs font-semibold text-slate-600';
const field = 'block w-full min-w-0 max-w-full mt-1 h-11 px-3 rounded-xl border border-slate-200 bg-white text-base sm:text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-rose-500';
const warning = 'rounded-xl bg-amber-50 p-3 text-sm text-amber-900';
const crc = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format;
const consultedAt = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'short', timeStyle: 'medium' });
const monthName = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', month: 'long', year: 'numeric' });

function Inventory({ result }) {
  const { count, items, invalid } = result;
  return <>
    <dl className="grid grid-cols-3 divide-x divide-slate-200 rounded-xl bg-slate-50 py-3 text-center">
      {[['Físicas', result.physical], ['Reservadas', result.reserved], ['Libres', result.free]].map(([title, count]) =>
        <div key={title} className="px-1">
          <dt className="text-xs font-medium text-slate-600">{title}</dt>
          <dd className={'mt-1 text-xl font-black tabular-nums break-words ' + (title === 'Libres' ? 'text-emerald-700' : '')}>{count}</dd>
        </div>)}
    </dl>
    {invalid > 0 && <p className={warning}>{invalid === 1 ? 'Se excluyó una variante' : 'Se excluyeron ' + invalid + ' variantes'} con cantidades inconsistentes. Revisá el inventario.</p>}
    {count ? <div>
      <p className="text-xs text-slate-600 pb-2">{count === 1 ? '1 variante' : count + ' variantes'}
        {count > items.length && ' · Se muestran las ' + items.length + ' con menos unidades libres.'}</p>
      <ul className="divide-y divide-slate-100">
        {items.map((item, i) => <li key={i} className="flex justify-between items-center gap-2 py-3 text-sm">
          <div className="min-w-0 break-words">
            <p className="font-semibold">{item.productName} · {item.variantName}</p>
            <p className="mt-1 text-xs text-slate-600">Físicas {item.physical} · Reservadas {item.reserved}</p>
          </div>
          <strong className={'shrink-0 tabular-nums ' + (item.free ? 'text-emerald-700' : 'text-slate-600')}>
            {item.free === 1 ? '1 libre' : item.free + ' libres'}
          </strong>
        </li>)}
      </ul>
    </div> : <p className="text-sm text-slate-600">No hay variantes para estos filtros.</p>}
  </>;
}

function MonthlySummary({ result, purchases }) {
  const { count, quantity, missingCosts, grossProfit } = result;
  const metrics = [
    [purchases ? 'Total comprado' : 'Total vendido', crc(purchases ? result.totalCRC : result.total)],
    purchases ? ['Gastos incluidos', crc(result.expensesCRC)] :
      [missingCosts && grossProfit != null ? 'Ganancia bruta parcial' : 'Ganancia bruta', grossProfit == null ? '—' : crc(grossProfit)],
    [purchases ? 'Compras' : 'Ventas', count],
    ['Unidades', quantity],
  ];
  return <>
    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-slate-50 p-3">
      {metrics.map(([title, value], i) => <div key={title} className="min-w-0">
        <dt className="text-xs font-medium text-slate-600">{title}</dt>
        <dd className={'mt-1 font-extrabold text-lg tabular-nums break-words ' + (i ? '' : 'text-rose-700')}>{value}</dd>
      </div>)}
    </dl>
    {!count && <p className="text-sm text-slate-600">No hay {purchases ? 'compras' : 'ventas'} para este mes.</p>}
    {!purchases && missingCosts > 0 && <p className={warning}>
      Faltan costos en {missingCosts} de {count} {count === 1 ? 'venta' : 'ventas'}. {grossProfit == null
        ? 'Todavía no se puede calcular la ganancia bruta.' : 'La ganancia bruta solo incluye las ventas con costos completos.'}
    </p>}
    {!purchases && result.byChannel.length > 0 && <div>
      <h3 className="text-sm font-bold">Ventas por canal</h3>
      <ul className="divide-y divide-slate-100">
        {result.byChannel.map(row => <li key={row.channel} className="flex flex-wrap justify-between items-center gap-2 py-3 text-sm">
          <div>
            <p className="font-semibold">{saleChannels[row.channel] || 'Otro canal'}</p>
            <p className="text-xs text-slate-600">{row.count === 1 ? '1 venta' : row.count + ' ventas'} · {row.quantity === 1 ? '1 unidad' : row.quantity + ' unidades'}</p>
          </div>
          <strong className="tabular-nums">{crc(row.total)}</strong>
        </li>)}
      </ul>
    </div>}
  </>;
}

export default function ConsultationsPage() {
  usePageTitle('Consultas | Aquí Pauli');
  const current = costaRicaDate().slice(0, 7);
  const [question, setQuestion] = useState(questions[0]);
  const [filters, setFilters] = useState({ subcategory: '', search: '', maxFree: '', month: current });
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const inventory = question.section === 'inventario';
  const purchases = question.section === 'compras';

  function resetAnswer() {
    setAnswer(null);
    setError('');
  }
  const bind = key => ({
    value: filters[key],
    onChange: e => { setFilters({ ...filters, [key]: e.target.value }); resetAnswer(); },
  });

  async function consult(event) {
    event.preventDefault();
    if (pending.current) return;
    const { subcategory, search, maxFree, month } = filters;
    const args = inventory ? {} : { month };
    if (inventory) {
      if (subcategory) args.subcategory = subcategory;
      if (search.trim()) args.search = search.trim();
      if (maxFree !== '') args.maxFree = Number(maxFree);
    } else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < '0001-01' || month > current) {
      return setError('Elegí un mes válido hasta el mes actual.');
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await askStore(question.name, args);
      setAnswer({ result, time: new Date() });
    } catch (err) {
      setAnswer(null);
      setError(err.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div className="mx-auto max-w-4xl space-y-4">
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <h1 className="font-black text-2xl tracking-tight">Consultas</h1>
      <Link to="/admin/asistente" className="inline-flex items-center gap-1 min-h-11 text-sm font-bold text-rose-700">Abrir asistente<ArrowRight size={16}/></Link>
    </div>
    <form onSubmit={consult} onKeyDown={e => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault();
    }}>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="sr-only">Elegí una pregunta</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {questions.map(option => <button type="button" key={option.name} aria-pressed={question === option}
            className={'flex gap-2 items-center min-h-12 rounded-xl px-3 py-2 border text-sm text-left font-bold ' +
              (question === option ? 'bg-rose-50 border-rose-400 text-rose-800' : 'bg-white border-slate-200 text-slate-700 hover:border-rose-300')}
            onClick={() => { if (question !== option) { setQuestion(option); resetAnswer(); } }}>
            <option.icon aria-hidden="true" size={18} className="shrink-0"/>{option.title}
          </button>)}
        </div>
        <div className={card + ' space-y-4'}>
          {inventory ? <div className="grid gap-3 items-end sm:grid-cols-3">
            <label className={label}>Subcategoría
              <select className={field + ' truncate'} {...bind('subcategory')}>
                <option value="">Todas</option>
                {sportswearTypes.map(t => <option value={t.id} key={t.id}>{t.label}</option>)}
              </select>
            </label>
            <label className={label}>Modelo, talla, color o SKU
              <input type="search" className={field} maxLength={60} placeholder="Ej. negro M" {...bind('search')}/>
            </label>
            <label className={label}>Máximo de unidades libres
              <input type="number" className={field} inputMode="numeric" min="0" max="9999" step="1" placeholder="Sin límite" {...bind('maxFree')}/>
            </label>
          </div> : <label className={label + ' sm:max-w-xs'}>Mes de {question.section}
            <input type="month" className={field} required min="0001-01" max={current} {...bind('month')}/>
          </label>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600">{inventory ? 'Ropa deportiva de stock propio, incluidas las prendas sin publicar.' :
              purchases ? 'Incluye gastos y excluye compras anuladas.' : 'Ventas cobradas sin envío. El mes corresponde a la fecha de pago en Costa Rica.'}</p>
            <button type="submit" disabled={busy} className="inline-flex items-center justify-center gap-2 w-full sm:w-auto min-h-11 rounded-xl px-4 bg-rose-600 hover:bg-rose-700 text-sm font-bold text-white disabled:opacity-60">
              {answer ? <RefreshCw size={16}/> : <Search size={16}/>}
              {busy ? 'Consultando…' : answer ? 'Actualizar' : 'Consultar'}
            </button>
          </div>
        </div>
      </fieldset>
    </form>
    {error && <p role="alert" className="rounded-xl p-3 text-sm bg-red-50 text-red-800">{error}</p>}
    {answer && <section className={card + ' space-y-4'} aria-busy={busy}>
      <div className="flex flex-wrap justify-between items-center gap-2">
        <div>
          <h2 className="font-bold">{inventory ? 'Ropa deportiva' :
            (purchases ? 'Compras' : 'Ventas') + ' de ' + monthName.format(new Date(answer.result.month + '-01T12:00:00Z'))}</h2>
          <p className="text-xs text-slate-600" role="status">Consultado el {consultedAt.format(answer.time)} · Costa Rica</p>
        </div>
        <Link to={'/admin/' + question.section} className="inline-flex gap-1 items-center min-h-10 text-sm text-rose-700 font-bold hover:underline">
          Ver {question.section}<ArrowRight size={16}/>
        </Link>
      </div>
      {inventory ? <Inventory result={answer.result}/> : <MonthlySummary result={answer.result} purchases={purchases}/>}
    </section>}
  </div>;
}
