import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronDown, PackagePlus, Pencil, Plus, Search, Store, X } from 'lucide-react';
import PurchaseForm from '../../components/admin/PurchaseForm';
import { useCollection } from '../../hooks/useCollection';
import usePageTitle from '../../hooks/usePageTitle';
import { managePurchase, newSupplierId, purchaseError } from '../../services/purchaseService';
import { normalize } from '../../utils/inventory';
import { costaRicaDate } from '../../utils/sales';

const card = 'rounded-2xl border border-slate-200 bg-white min-w-0';
const field = 'min-w-0 w-full h-11 rounded-xl bg-white border border-slate-200 px-3 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500';
const btn = 'inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-xl text-sm font-bold disabled:opacity-50';
const primary = btn + ' text-white bg-rose-600 hover:bg-rose-700';
const outline = btn + ' bg-white text-slate-700 border border-slate-200 hover:bg-slate-50';
const money = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const crc = value => money.format(value);
const usd = value => 'US$ ' + value.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateLabel = date => date.split('-').reverse().join('/');
const units = record => record.items.reduce((total, item) => total + item.quantity, 0);
const reference = record => record.invoice || 'Compra ' + record.id.slice(-6).toUpperCase();

function SupplierDialog({ item, onSaved, onClose }) {
  const dialog = useRef(null);
  const [supplierId] = useState(() => item.id || newSupplierId());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  async function save(e) {
    e.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    try {
      await managePurchase({ ...values, action: 'supplier', supplierId });
      onSaved({ id: supplierId, ...values });
    } catch (err) {
      setError(purchaseError(err));
      setBusy(false);
    }
  }

  return <dialog className="m-auto rounded-2xl bg-white p-5 sm:p-6 w-[min(94vw,28rem)] max-h-[92dvh] backdrop:bg-slate-900/50"
    ref={dialog} aria-labelledby="supplier-heading" onCancel={e => busy ? e.preventDefault() : onClose()}>
    <form onSubmit={save}>
      <fieldset className="space-y-3 min-w-0" disabled={busy}>
        <div className="flex items-center justify-between">
          <h2 id="supplier-heading" className="font-bold text-lg">{item.id ? 'Editar proveedor' : 'Nuevo proveedor'}</h2>
          <button type="button" aria-label="Cerrar" className="p-2" onClick={onClose}><X size={18}/></button>
        </div>
        {[
          ['name', 'Nombre del proveedor', 'text', 120],
          ['phone', 'Teléfono (opcional)', 'tel', 40],
          ['email', 'Correo (opcional)', 'email', 254],
        ].map(([name, title, type, length]) =>
          <label className="block text-sm font-semibold" key={name}>{title}
            <input className={field + ' mt-1 font-normal'} name={name} type={type} maxLength={length} required={name === 'name'} defaultValue={item[name] || ''}/>
          </label>)}
        <label className="block text-sm font-semibold">Notas (opcional)
          <textarea name="notes" maxLength={500} defaultValue={item.notes || ''} className={field + ' mt-1 py-2 h-20! font-normal'}/>
        </label>
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2 justify-end">
          <button className={btn} type="button" onClick={onClose}>Cancelar</button>
          <button className={primary}>{busy ? 'Guardando…' : 'Guardar proveedor'}</button>
        </div>
      </fieldset>
    </form>
  </dialog>;
}

function Suppliers({ suppliers, edit, start, history }) {
  const [query, setQuery] = useState('');
  const found = suppliers.filter(s => normalize([s.name, s.phone, s.email].join(' ')).includes(normalize(query)));
  return <>
    <div className="flex gap-2 flex-wrap items-center justify-between">
      <input type="search" aria-label="Buscar proveedor" placeholder="Nombre, teléfono o correo" className={field + ' max-w-lg'} value={query} onChange={e => setQuery(e.target.value)}/>
      <Link to="/admin/precios" className="text-sm font-bold text-rose-700 py-2">Ver calculadora de precios →</Link>
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      {found.map(s => <article key={s.id} className={card + ' p-4 space-y-3'}>
        <div className="flex items-start gap-3">
          <Store className="size-10 p-2 bg-rose-50 text-rose-700 rounded-xl shrink-0"/>
          <div className="flex-1 min-w-0 break-words">
            <h2 className="font-bold">{s.name}</h2>
            <p className="text-sm text-slate-600">{[s.phone, s.email].filter(Boolean).join(' · ')}</p>
          </div>
          <button className="p-2 rounded-lg hover:bg-rose-50 text-rose-700" aria-label={'Editar ' + s.name} onClick={() => edit(s)}><Pencil size={17}/></button>
        </div>
        {s.notes && <p className="text-sm text-slate-600 whitespace-pre-wrap break-words">{s.notes}</p>}
        <div className="flex justify-end gap-1 flex-wrap border-t border-slate-100 pt-2">
          <button className={btn} onClick={() => history(s.id)}>Ver compras</button>
          <button className={outline} onClick={() => start(s.id)}><Plus size={16}/> Nueva compra</button>
        </div>
      </article>)}
    </div>
    {!found.length && <p className={card + ' p-6 text-center text-sm text-slate-600'}>
      {suppliers.length ? 'No hay coincidencias.' : 'Agregá tu primer proveedor con su nombre. Los demás datos son opcionales.'}
    </p>}
  </>;
}

function PurchaseRecord({ record, notify }) {
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const voided = record.status === 'voided';
  const charges = [['Flete', record.charges?.freight], ['Otros gastos', record.charges?.other]]
    .filter(([, part]) => part?.amount > 0);
  const dollars = record.currency === 'USD' || charges.some(([, part]) => part.currency === 'USD');
  async function cancelReceipt(e) {
    e.preventDefault();
    if (busy) return;
    const reason = new FormData(e.currentTarget).get('reason');
    setError('');
    setBusy(true);
    try {
      await managePurchase({ action: 'void', purchaseId: record.id, reason });
      setVoiding(false);
      notify('Compra anulada. Se restauraron las cantidades y los costos anteriores.');
    } catch (err) {
      setError(purchaseError(err));
    } finally { setBusy(false); }
  }

  return <article>
    <button aria-expanded={open} onClick={() => setOpen(!open)} className="w-full px-4 py-3 flex items-center gap-2 text-left hover:bg-slate-50">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold break-words">{record.supplierName}</p>
        <p className="text-xs text-slate-600 break-words mt-1">{dateLabel(record.date)} · {reference(record)}</p>
      </div>
      <div className="text-right text-sm">
        <b className={voided ? 'line-through text-slate-500' : ''}>{crc(record.totalCRC)}</b>
        <p className={'text-xs mt-1 ' + (voided ? 'text-red-700' : 'text-slate-600')}>{voided ? 'Anulada' : units(record) + ' uds.'}</p>
      </div>
      <ChevronDown className={'size-4 shrink-0 ' + (open ? 'rotate-180' : '')}/>
    </button>
    {open && <div className="bg-slate-50 p-4 space-y-3 text-sm">
      {dollars && <p>Tipo de cambio aplicado de ₡{record.exchangeRate.toLocaleString('es-CR', { maximumFractionDigits: 4 })} por dólar</p>}
      <p className="text-slate-600">Mercadería {crc(record.subtotalCRC)} · Gastos {crc(record.expensesCRC)}</p>
      {!!charges.length && <dl className="text-xs text-slate-600 space-y-1">
        {charges.map(([name, part]) => <div key={name} className="flex justify-between gap-2 flex-wrap">
          <dt>{name}{part.currency === 'USD' && ' · ' + usd(part.amount)}</dt>
          <dd>{crc(part.amountCRC)}</dd>
        </div>)}
      </dl>}
      {record.items.map((l, i) => <div key={i} className="border-t border-slate-200 pt-3">
        <div className="flex flex-wrap justify-between items-start gap-1 font-bold">
          <span className="min-w-0 break-words">{[l.productName, l.variantName || l.sku].filter(Boolean).join(' · ')}</span>
          <span>{crc(l.lineTotalCRC)}</span>
        </div>
        <p className="text-xs text-slate-600 mt-1">{l.quantity} × {record.currency === 'USD' ? usd(l.unitCost) : crc(l.unitCost)} · Con gastos {crc(l.unitCostCRC)} por unidad</p>
        <p className="text-xs text-slate-600 mt-1">Existencias {l.before} → {l.after} · Costo promedio al recibir {crc(l.averageCostCRC)}</p>
      </div>)}
      {record.notes && <p className="break-words whitespace-pre-wrap">{record.notes}</p>}
      {voided ? <p className="text-red-800 break-words">Motivo de anulación · {record.voidReason}</p> :
        voiding ? <form className="bg-white p-3 rounded-xl border border-red-100 space-y-2" onSubmit={cancelReceipt}>
          <p>Se retirarán {units(record)} unidades y se restaurará el costo anterior. Solo se permite si las variantes siguen sin cambios desde la recepción.</p>
          <label className="block font-semibold">Motivo de la anulación
            <input name="reason" maxLength={500} required className={field + ' mt-1 font-normal'} disabled={busy}/>
          </label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => { setVoiding(false); setError(''); }} className={btn}>Cancelar</button>
            <button className={btn + ' bg-red-700 text-white'} disabled={busy}>Confirmar anulación</button>
          </div>
        </form> : <button className={btn + ' text-red-700 hover:bg-red-50'} onClick={() => setVoiding(true)}>Anular compra</button>}
    </div>}
  </article>;
}

function Loading({ source }) {
  if (source.error) return <div className={card + ' p-5 flex items-center gap-3 text-sm'} role="alert">
    No pudimos cargar los datos. <button className={outline} onClick={source.retry}>Reintentar</button>
  </div>;
  return <p className="text-sm text-slate-500" role="status">Cargando…</p>;
}

function History({ month, supplierId, query, notify }) {
  const source = useCollection('admin_purchases', month ? {
    whereConditions: [['date', '>=', month + '-01'], ['date', '<=', month + '-31']],
  } : supplierId ? { whereConditions: [['supplierId', '==', supplierId]] } : {});
  if (source.loading || source.error) return <Loading source={source}/>;
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const rows = source.data.filter(p => {
    if (supplierId && p.supplierId !== supplierId) return false;
    const index = normalize([reference(p), p.supplierName, ...p.items.flatMap(l => [l.productName, l.variantName, l.sku])].join(' '));
    return terms.every(term => index.includes(term));
  }).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const receipts = rows.filter(p => p.status === 'received');
  const sum = field => receipts.reduce((amount, p) => amount + Math.round(p[field] * 100), 0) / 100;
  return <>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4">
      {[
        ['Total con gastos', crc(sum('totalCRC'))], ['Gastos incluidos', crc(sum('expensesCRC'))],
        ['Compras recibidas', receipts.length], ['Unidades recibidas', receipts.reduce((n, p) => n + units(p), 0)],
      ].map(([name, value]) => <div key={name} className={card + ' p-3 sm:p-4'}>
        <div className="text-xs font-medium text-slate-600">{name}</div>
        <div className="text-base sm:text-xl tabular-nums font-bold mt-1 break-words">{value}</div>
      </div>)}
    </div>
    {terms.length > 0 && <p className="text-xs text-slate-500">Los totales incluyen las facturas completas que coinciden con la búsqueda.</p>}
    <div className={card + ' divide-y divide-slate-100 overflow-hidden'}>
      {rows.map(record => <PurchaseRecord key={record.id} record={record} notify={notify}/>)}
      {!rows.length && <div className="text-center p-6 text-sm text-slate-600">
        <PackagePlus className="size-8 mx-auto text-rose-600 mb-3"/>
        {query || supplierId ? 'No hay compras con estos filtros.' : 'Todavía no hay compras registradas para este período.'}
      </div>}
    </div>
  </>;
}

function Receiving({ suppliers, ...props }) {
  const costs = useCollection('admin_inventory_costs');
  if (costs.loading || costs.error) return <Loading source={costs}/>;
  return <PurchaseForm costs={costs.data} suppliers={suppliers} {...props}/>;
}

export default function PurchasesPage() {
  usePageTitle('Compras y proveedores | Aquí Pauli');
  const { state } = useLocation();
  const navigate = useNavigate();
  const current = costaRicaDate().slice(0, 7);
  const [tab, setTab] = useState('Compras');
  const [month, setMonth] = useState(current);
  const [supplierId, setSupplierId] = useState('');
  const [query, setQuery] = useState('');
  const [initial, setInitial] = useState(() => state?.newPurchase ? state : null);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const source = useCollection('admin_suppliers', { orderByField: 'nameKey' });
  const suppliers = source.data;
  const receiving = !!initial;
  const buying = tab === 'Compras';

  function start(id) {
    setNotice('');
    setInitial({ supplierId: id });
    document.getElementById('admin-content')?.scrollTo(0, 0);
  }
  function finish() {
    setInitial(null);
    if (state?.newPurchase) navigate('/admin/compras', { replace: true, state: null });
    document.getElementById('admin-content')?.scrollTo(0, 0);
  }
  function history(id, period = '') {
    setMonth(period);
    setQuery('');
    setTab('Compras');
    setSupplierId(id);
    setNotice('');
    document.getElementById('admin-content')?.scrollTo(0, 0);
  }
  function purchased(result, date) {
    finish();
    history('', date.slice(0, 7));
    setNotice(result.status === 'voided' ? 'Esta compra ya fue anulada.' : 'Compra registrada por ' + crc(result.totalCRC) + '. Inventario actualizado.');
  }
  function supplierSaved(item) {
    setDialog(null);
    if (receiving) setInitial({ ...initial, supplierId: item.id });
    else setNotice('Proveedor guardado.');
  }

  return <div className="max-w-6xl mx-auto space-y-4 pb-12">
    {!receiving && <>
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <h1 className="font-bold text-xl sm:text-2xl">Compras y proveedores</h1>
        <button className={primary} onClick={() => buying ? start(supplierId) : setDialog({})}>
          <Plus size={18}/>{buying ? 'Nueva compra' : 'Nuevo proveedor'}
        </button>
      </div>
      <div className="flex gap-1 w-fit bg-slate-200/70 rounded-xl p-1">
        {['Compras', 'Proveedores'].map(name => <button key={name} aria-pressed={tab === name}
          className={btn + (tab === name ? ' bg-white shadow-xs text-rose-700' : ' text-slate-600')}
          onClick={() => { setTab(name); setNotice(''); }}>{name}</button>)}
      </div>
    </>}
    {notice && <div role="status" className="flex items-center gap-2 rounded-xl bg-emerald-50 text-emerald-900 px-3 py-2 text-sm">
      <Check size={18} className="shrink-0"/><span className="flex-1">{notice}</span>
      <button aria-label="Cerrar aviso" className="p-2" onClick={() => setNotice('')}><X size={16}/></button>
    </div>}
    {source.loading || source.error ? <Loading source={source}/> : receiving ?
      <Receiving suppliers={suppliers} initial={initial} onCancel={finish} onSaved={purchased} onNewSupplier={() => setDialog({})}/> :
      buying ? <>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-1">
            <input type="month" aria-label="Mes de compras" className={field} max={current} value={month} onChange={e => setMonth(e.target.value)}/>
          </div>
          <select className={field} aria-label="Filtrar por proveedor" value={supplierId} onChange={e => setSupplierId(e.target.value)}>
            <option value="">Todos los proveedores</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <div className="relative sm:col-span-2">
            <Search size={17} className="absolute left-3 top-3.5 text-slate-400"/>
            <input type="search" aria-label="Buscar compras" className={field + ' pl-10!'} placeholder="Factura, producto, talla o SKU" value={query} onChange={e => setQuery(e.target.value)}/>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 items-center text-xs text-slate-600">
          <button className="font-bold text-rose-700 min-h-8" onClick={() => setMonth(month ? '' : current)}>{month ? 'Ver todos los meses' : 'Volver al mes actual'}</button>
          {!month && <strong>Todos los meses</strong>}
          <span>Las compras anuladas se excluyen de los totales.</span>
        </div>
        <History key={month || supplierId || 'all'} month={month} supplierId={supplierId} query={query} notify={setNotice}/>
        <p className="text-sm text-slate-600">¿Un modelo nuevo? Crealo en <Link to="/admin/inventario" className="font-bold text-rose-700">Inventario</Link> con cantidad 0 y registrá aquí las unidades recibidas.</p>
      </> : <Suppliers suppliers={suppliers} edit={setDialog} start={start} history={history}/>}
    {dialog && <SupplierDialog item={dialog} onClose={() => setDialog(null)} onSaved={supplierSaved}/>}
  </div>;
}
