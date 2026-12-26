import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Plus, Search, Trash2, X } from 'lucide-react';
import { calculatePurchase, costId, averageCost } from '../../../functions/lib/purchaseMath.mjs';
import { useCollection } from '../../hooks/useCollection';
import useInventory from '../../hooks/useInventory';
import { inventoryRows, matchesInventorySearch, saleGroups, selectProducts } from '../../utils/inventory';
import { chatRows } from '../../utils/chatMatch';
import { costaRicaDate } from '../../utils/sales';
import { managePurchase, newPurchaseId, purchaseError } from '../../services/purchaseService';

const panel = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';
const field = 'block w-full min-w-0 max-w-full h-11 mt-1 rounded-xl border border-slate-200 bg-white px-2.5 text-base sm:text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-rose-500';
const label = 'block min-w-0 text-xs font-semibold text-slate-600';
const link = 'inline-flex gap-1.5 items-center min-h-10 rounded-lg text-sm font-bold text-rose-700 hover:underline';
const primary = 'inline-flex items-center justify-center gap-2 min-h-11 rounded-xl px-4 bg-rose-600 text-white text-sm font-bold hover:bg-rose-700 disabled:opacity-50';
const amount = { type: 'number', inputMode: 'decimal', step: '0.01', min: '0.01', max: '1000000000' };
const colones = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format;
const dollars = new Intl.NumberFormat('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const chargeLabels = { freight: 'Flete', other: 'Otros gastos' };
const needsRate = (currency, charges) => currency === 'USD' || Object.values(charges).some(c => c.currency === 'USD' && c.amount > 0);
const variantName = v => v.name || Object.values(v.attributes || {}).join(' / ') || v.sku || 'Única';

function purchaseRows(products, variants) {
  return inventoryRows(products, variants, [], {}).filter(({ product, variant, physical }) =>
    physical != null && (variant.supplyType ?? product.supplyType ?? 'stock_propio') === 'stock_propio');
}

// La cantidad física incluye las reservas. Conservarla para comprobarla al recibir.
function asLine({ product, variant, physical, reserved }) {
  return {
    productId: product.id, variantId: variant.id, productName: product.name, variantName: variantName(variant),
    expectedStock: physical, reserved, quantity: '1', unitCost: '', openingCostCRC: '',
  };
}

function VariantPicker({ products, categories, lines, onAdd, onClose, filter, setFilter }) {
  const [limit, setLimit] = useState(6);
  const { group: chosenGroup, subcategory: chosenSubcategory } = filter;
  const { groups, group, children, subcategory, selected } = useMemo(() => {
    const view = saleGroups(categories, { group: chosenGroup, subcategory: chosenSubcategory });
    return { ...view, selected: selectProducts(products, categories, view) };
  }, [products, categories, chosenGroup, chosenSubcategory]);
  const data = useInventory(selected);
  const available = useMemo(() => data.variants ? purchaseRows(selected, data.variants)
    .filter(row => !lines.some(l => l.productId === row.product.id && l.variantId === row.variant.id)) : [],
  [selected, data.variants, lines]);
  const models = [...new Set(available.map(row => row.product))];
  const model = models.some(p => p.id === filter.model) ? filter.model : '';
  const choices = available.filter(row => (!model || row.product.id === model) && matchesInventorySearch(row, filter.query));

  function change(next) {
    setFilter({ query: '', model: '', subcategory: '', ...next });
    setLimit(6);
  }
  return <div className="space-y-2 pt-2">
    <div className={'grid gap-2 min-[360px]:grid-cols-2 ' + (children.length ? 'sm:grid-cols-3' : '')}>
      <label className={label}>Categoría
        <select aria-label="Grupo de inventario" className={field + ' truncate'} value={group} onChange={e => change({ group: e.target.value })}>
          {groups.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
      </label>
      {!!children.length && <label className={label}>Subcategoría
        <select aria-label="Subcategoría" className={field + ' truncate'} value={subcategory} onChange={e => change({ group, subcategory: e.target.value })}>
          <option value="">Todas</option>
          {children.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>}
      <label className={label + (children.length ? ' min-[360px]:col-span-2 sm:col-span-1' : '')}>Producto
        <select aria-label="Producto" className={field + ' truncate'} disabled={!models.length} value={model} onChange={e => change({ group, subcategory, model: e.target.value })}>
          <option value="">{data.loading ? 'Cargando…' : 'Todos los modelos (' + models.length + ')'}</option>
          {models.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
    </div>
    <div className="flex items-center gap-2">
      <div className="relative min-w-0 flex-1">
        <Search size={16} className="absolute left-3 top-4 text-slate-400"/>
        <input aria-label="Buscar en inventario" type="search" className={field + ' pl-9!'} placeholder="Talla, color, SKU o modelo"
          value={filter.query} onChange={e => change({ ...filter, query: e.target.value })}/>
      </div>
      {!!lines.length && <button type="button" className="p-2" aria-label="Cerrar buscador" onClick={onClose}><X size={19}/></button>}
    </div>
    {(filter.query || model || subcategory) && <button className={link} type="button" onClick={() => change({ group })}>
      <X size={15}/> Limpiar filtros
    </button>}
    {data.error ? <button type="button" className={link} onClick={data.retry}>No se cargaron las existencias. Reintentar</button> :
      data.loading ? <p role="status" className="text-sm py-3">Buscando variantes…</p> :
        <div className="divide-y divide-slate-100">
          {choices.slice(0, limit).map(row => <button key={row.product.id + '/' + row.variant.id} type="button"
            className="flex items-center gap-3 py-3 px-1 w-full text-left hover:bg-rose-50" onClick={() => onAdd(asLine(row))}>
            <span className="min-w-0 flex-1 break-words">
              <span className="block text-sm font-bold">{row.product.name}</span>
              <span className="block text-xs text-slate-600">{variantName(row.variant)} · En inventario {row.physical}
                {row.reserved > 0 && ' · Reservadas ' + row.reserved}{!row.product.active && ' · Sin publicar'}</span>
            </span>
            <Plus size={18} className="text-rose-700"/>
          </button>)}
          {!choices.length && <p role="status" className="py-3 text-sm text-slate-600">No hay variantes de stock propio para agregar. Probá con otra búsqueda o categoría.</p>}
          {choices.length > limit && <button type="button" className={link} onClick={() => setLimit(limit + 10)}>Ver más opciones</button>}
        </div>}
  </div>;
}

function Summary({ totals }) {
  const usd = totals?.currency === 'USD' && totals.items.reduce((n, item) =>
    n + Math.round(item.unitCost * 100) * item.quantity, 0) / 100;
  return <div className="space-y-1 tabular-nums text-sm">
    {totals && needsRate(totals.currency, totals.charges) && <div className="text-xs text-slate-600">
      Tipo de cambio · ₡{totals.exchangeRate.toLocaleString('es-CR', { maximumFractionDigits: 4 })} por dólar
    </div>}
    <div className="flex flex-wrap justify-between gap-1">
      <span>Subtotal{usd > 0 && ' (US$ ' + dollars(usd) + ')'}</span>
      <b>{totals ? colones(totals.subtotalCRC) : '—'}</b>
    </div>
    {totals && Object.entries(chargeLabels).map(([key, title]) => {
      const charge = totals.charges[key];
      return charge.amount > 0 && <div key={key} className="flex flex-wrap justify-between gap-1">
        <span>{title}{charge.currency === 'USD' && ' (US$ ' + dollars(charge.amount) + ')'}</span>
        <b>{colones(charge.amountCRC)}</b>
      </div>;
    })}
    <div className="flex flex-wrap justify-between items-baseline gap-1 text-base font-bold"><span>Total de la compra</span><span className="text-xl">{totals ? colones(totals.totalCRC) : '—'}</span></div>
  </div>;
}

function Confirmation({ review, onBack, onSaved, onBusyChange, chat }) {
  const dialog = useRef(null);
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { request, supplier, lines, totals } = review;
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    onBusyChange?.(true);
    setSaving(true);
    setError('');
    try {
      const result = await managePurchase(request);
      onSaved(result, request.date);
    } catch (err) {
      setError(purchaseError(err));
      inFlight.current = false;
      setSaving(false);
    } finally {
      onBusyChange?.(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="purchase-review" onCancel={e => saving ? e.preventDefault() : onBack()}
    className="m-auto w-[min(34rem,94vw)] max-w-none max-h-[92dvh] rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/40">
    <div className="flex max-h-[92dvh] flex-col">
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
        <h2 id="purchase-review" className="text-lg font-bold">Revisar compra</h2>
        <p className="text-sm break-words mb-3">{supplier} · {request.date.split('-').reverse().join('/')}{request.invoice && ' · ' + request.invoice}</p>
        {lines.map((line, i) => <div className="py-3 text-sm border-t border-slate-100" key={line.id}>
          <div className="flex flex-wrap justify-between gap-2">
            <b className="min-w-0 break-words">{line.quantity} × {line.productName} · {line.variantName}</b>
            <b className="text-right">{colones(totals.items[i].lineTotalCRC)}</b>
          </div>
          {chat && <p className="text-xs text-slate-600">Costo en factura por unidad {request.currency === 'USD'
            ? 'US$ ' + dollars(line.unitCost) : colones(line.unitCost)}
            {line.needsCost && ' · Costo anterior ' + colones(line.openingCostCRC)}</p>}
          <p className="mt-1 text-xs text-slate-600">Existencias {line.expectedStock} → {line.expectedStock + Number(line.quantity)}
            {' · '}Costo final por unidad {colones(totals.items[i].unitCostCRC)} · Nuevo promedio {colones(line.average)}</p>
        </div>)}
        <div className="border-t border-slate-100 pt-3"><Summary totals={totals}/></div>
        {chat && request.notes && <p className="mt-2 text-sm break-words">Nota interna · {request.notes}</p>}
      </div>
      <div className="border-t border-slate-100 p-4 space-y-2">
        <p className="text-xs text-slate-600">Al confirmar se suman las unidades al inventario. Se mantienen las reservas y la visibilidad de los productos.</p>
        {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 flex-wrap">
          <button type="button" disabled={saving} className="min-h-11 px-2 text-sm font-semibold text-slate-600" onClick={onBack}>Editar</button>
          <button type="button" disabled={saving} className={primary} onClick={confirm}
            onKeyDown={e => { if (chat && e.key === 'Enter') e.preventDefault(); }}>
            <Check size={17}/>{saving ? 'Guardando…' : 'Confirmar recepción'}
          </button>
        </div>
      </div>
    </div>
  </dialog>;
}

export default function PurchaseForm({ suppliers, costs, initial, onSaved, onCancel, onNewSupplier, onBusyChange }) {
  const products = useCollection('products');
  const categories = useCollection('categories');
  const product = products.data.find(p => p.id === initial?.productId && !p.deleted);
  const inventory = useInventory(product && initial.variantId ? [product] : []);
  const sources = [products, categories, inventory];
  if (sources.some(s => s.error)) return <div className={panel} role="alert">No se pudo cargar el inventario.
    <button type="button" className={link + ' mx-4'} onClick={() => sources.forEach(s => s.retry?.())}>Reintentar</button>
    <button type="button" onClick={onCancel}>{initial?.chat ? 'Cancelar' : 'Volver'}</button>
  </div>;
  if (sources.some(s => s.loading)) return <p role="status">Cargando productos…</p>;
  const row = product && initial.variantId && purchaseRows([product], inventory.variants).find(r => r.variant.id === initial.variantId);
  return <PurchaseEditor products={products.data} categories={categories.data} costs={costs}
    suppliers={initial?.chat ? suppliers.filter(s => !s.deleted && s.name) : suppliers}
    initial={initial || {}} first={row && asLine(row)} onSaved={onSaved} onCancel={onCancel}
    onNewSupplier={onNewSupplier} onBusyChange={onBusyChange}/>;
}

function PurchaseEditor({ products, categories, suppliers, costs, initial, first, onSaved, onCancel, onNewSupplier, onBusyChange }) {
  const { chat } = initial;
  const [purchaseId] = useState(newPurchaseId);
  const [date, setDate] = useState(() => chat?.date || costaRicaDate());
  const [selection, setSelection] = useState(null);
  const [invoice, setInvoice] = useState(chat?.invoice ?? '');
  const [currency, setCurrency] = useState(chat?.currency ?? 'CRC');
  const [rate, setRate] = useState(chat?.exchangeRate ?? '');
  const [chargeFields, setChargeFields] = useState(() => Object.fromEntries(Object.keys(chargeLabels).map(key =>
    [key, { amount: chat?.[key]?.amount ?? '', currency: chat?.[key]?.currency ?? 'CRC' }])));
  const [notes, setNotes] = useState('');
  const [draft, setDraft] = useState(() => chat ? chat.items.map(item => ({
    productId: item?.productId, variantId: item?.variantId, quantity: item?.quantity ?? '',
    unitCost: item?.unitCost ?? item?.unitPrice ?? '', openingCostCRC: item?.openingCostCRC ?? '',
  })) : first ? [first] : []);
  const [picking, setPicking] = useState(!draft.length);
  const [filter, setFilter] = useState({ group: initial.productId ? 'all' : 'licras', subcategory: '', model: initial.productId, query: '' });
  const [error, setError] = useState(initial.variantId && !first ? 'La variante seleccionada ya no está disponible para compras.' : '');
  const [review, setReview] = useState(null);
  const averages = useMemo(() => new Map(costs.map(c => [c.id, c.averageCostCRC])), [costs]);
  const selected = chat ? products.filter(p => !p.deleted && draft.some(l => l.productId === p.id)) : [];
  const current = useInventory(selected);
  // Mantener la foto revisada mientras cambia el inventario, incluso durante el envío.
  let lines = review?.lines ?? draft;
  if (chat && !review) {
    if (current.loading) return <p role="status">Consultando existencias…</p>;
    const rows = chatRows(selected, current.variants || {}, [], 'purchase');
    const matches = draft.map(l => rows.find(r => r.product.id === l.productId && r.variant.id === l.variantId));
    const missing = matches.indexOf(undefined);
    if (current.error || missing >= 0 || new Set(matches).size !== draft.length) return <div role="alert" className={panel}>
      {current.error ? <button type="button" className={link} onClick={current.retry}>No se cargó el inventario. Reintentar</button>
        : missing >= 0 ? `La variante de la línea ${missing + 1} ya no está disponible para compras.`
          : 'Hay una variante repetida. Agrupá sus unidades en una sola línea.'}
      <p>Revisá el inventario antes de continuar con la compra.</p>
      <button type="button" className={link} onClick={onCancel}>Cancelar</button>
    </div>;
    lines = matches.map((row, i) => ({ ...asLine(row), quantity: draft[i].quantity,
      unitCost: draft[i].unitCost, openingCostCRC: draft[i].openingCostCRC }));
  }
  // Un proveedor recién creado reemplaza la selección sin perder lo ya digitado.
  const initialSupplier = chat?.supplierId ?? initial.supplierId;
  const supplierId = selection && selection.initial === initialSupplier ? selection.id : initialSupplier || '';
  const supplier = suppliers.find(s => s.id === supplierId);
  const detail = lines.map(line => {
    const id = costId(line.productId, line.variantId);
    const previous = averages.get(id);
    const needsCost = line.expectedStock > 0 && !(Number.isFinite(previous) && previous > 0);
    return { ...line, id, previous, needsCost };
  });
  const items = detail.map(line => ({
    productId: line.productId, variantId: line.variantId, expectedStock: line.expectedStock,
    quantity: Number(line.quantity), unitCost: Number(line.unitCost),
    ...(line.needsCost && line.openingCostCRC ? { openingCostCRC: Number(line.openingCostCRC) } : {}),
  }));
  const charges = Object.fromEntries(Object.entries(chargeFields).map(([key, charge]) =>
    [key, { currency: charge.currency, amount: Number(charge.amount) }]));
  const usesUSD = needsRate(currency, charges);
  const purchase = { currency, exchangeRate: usesUSD ? Number(rate) : 1, charges, items };
  let totals, invalid;
  if (items.length) {
    try {
      totals = calculatePurchase(purchase);
    } catch (err) {
      invalid = err.message;
    }
  }

  function edit(index, key, value) {
    setDraft(draft.map((line, i) => i === index ? { ...line, [key]: value } : line));
  }
  function editCharge(key, patch) {
    setChargeFields({ ...chargeFields, [key]: { ...chargeFields[key], ...patch } });
  }
  function prepare(event) {
    event.preventDefault();
    if (review || !items.length) return;
    if (!supplier) return setError('Elegí un proveedor vigente.');
    if (!totals) return setError(invalid);
    try {
      const preview = detail.map((line, i) => ({
        ...line, average: averageCost(line.expectedStock, line.needsCost ? items[i].openingCostCRC : line.previous,
          items[i].quantity, totals.items[i].lineTotalCRC),
      }));
      setReview({
        request: { action: 'receive', purchaseId, supplierId, date, invoice: invoice.trim(), notes: notes.trim(), ...purchase },
        supplier: supplier.name, lines: preview, totals,
      });
    } catch (err) {
      setError(err.message);
    }
  }

  const rateField = usesUSD && <label className={label + ' col-span-2 sm:col-span-1'}>Tipo de cambio (₡ por US$)
    <input {...amount} required className={field + (!rate ? ' border-amber-400! bg-amber-50!' : '')}
      min="0.0001" max="100000" step="0.0001" placeholder="Requerido" value={rate} onChange={e => setRate(e.target.value)}/>
  </label>;

  return <>
    <form onSubmit={prepare} className="mx-auto max-w-4xl space-y-4" onChange={() => setError('')} onKeyDown={e => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault();
    }}>
      <div>
        {!chat && <button type="button" className={link} onClick={onCancel}><ArrowLeft size={16}/> Volver a Compras</button>}
        <h1 className="font-black text-2xl tracking-tight mt-1">{chat ? 'Editar compra' : 'Nueva compra'}</h1>
        <p className="text-sm mt-1 text-slate-600">Registrá la mercadería recibida y su costo.</p>
      </div>
      <section className={panel + ' grid grid-cols-2 gap-3 items-end ' + (currency === 'USD' ? 'md:grid-cols-4' : 'sm:grid-cols-3')}>
        <div className="min-w-0 col-span-full">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="purchase-supplier" className={label}>Proveedor</label>
            {!chat && <button type="button" className={link} onClick={onNewSupplier}><Plus size={16}/> Nuevo proveedor</button>}
          </div>
          <select id="purchase-supplier" className={field + ' truncate'} required value={supplier ? supplier.id : ''}
            onChange={e => setSelection({ initial: initialSupplier, id: e.target.value })}>
            <option value="">Elegí un proveedor</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {chat && !suppliers.length && <p role="alert" className="text-sm text-amber-900">Primero agregá un proveedor en Compras.</p>}
          {chat && suppliers.length > 0 && supplierId && !supplier && <p role="alert" className="text-sm text-amber-900">El proveedor ya no está disponible. Elegí otro.</p>}
        </div>
        <label className={label + ' col-span-2 sm:col-span-1'}>Fecha de compra
          <input type="date" required className={field} max={costaRicaDate()} value={date} onChange={e => setDate(e.target.value)}/>
        </label>
        <label className={label}>Factura (opcional)
          <input className={field} maxLength={100} value={invoice} onChange={e => setInvoice(e.target.value)}/>
        </label>
        <label className={label}>Moneda de la factura
          <select className={field + ' text-sm! px-2!'} value={currency} onChange={e => setCurrency(e.target.value)}>
            <option value="CRC">Colones (₡)</option>
            <option value="USD">Dólares (US$)</option>
          </select>
        </label>
        {currency === 'USD' && rateField}
      </section>
      <section className={panel}>
        <h2 className="font-bold mb-1">Productos recibidos</h2>
        {detail.map((line, i) => <div key={line.id} className="border-b border-slate-100 py-3 space-y-2">
          <div className="flex gap-2 justify-between items-center">
            <div className="min-w-0 break-words">
              <b className="block text-sm">{line.productName} · {line.variantName}</b>
              <span className="block text-xs text-slate-600">{chat ? 'Existencias' : 'Existencias al agregar'} {line.expectedStock}
                {line.reserved > 0 && ' · Reservadas ' + line.reserved}</span>
            </div>
            <button className="rounded-xl p-2.5 text-slate-500 hover:text-red-700 hover:bg-red-50" type="button"
              aria-label={'Quitar ' + line.productName + ' ' + line.variantName} onClick={() => setDraft(draft.filter((_, j) => j !== i))}><Trash2 size={17}/></button>
          </div>
          <div className="grid grid-cols-[1fr_1.65fr] gap-2 items-end sm:grid-cols-3">
            <label className={label}>Cantidad
              <input type="number" inputMode="numeric" min="1" max="9999" step="1" required className={field}
                value={line.quantity} onChange={e => edit(i, 'quantity', e.target.value)}/>
            </label>
            <label className={label}>Costo unitario ({currency === 'CRC' ? '₡' : 'US$'})
              <input {...amount} required className={field} value={line.unitCost} onChange={e => edit(i, 'unitCost', e.target.value)}/>
            </label>
            {line.needsCost && <label className={label + ' col-span-2 sm:col-span-1 text-amber-900'}>Costo anterior por unidad (₡)
              <input {...amount} required className={field + ' border-amber-300'} value={line.openingCostCRC}
                onChange={e => edit(i, 'openingCostCRC', e.target.value)}/>
            </label>}
          </div>
          {line.needsCost && <p className="text-xs text-amber-900">Falta el costo de las existencias anteriores para calcular el promedio.</p>}
        </div>)}
        {picking || !lines.length ? <VariantPicker products={products} categories={categories} lines={lines} filter={filter} setFilter={setFilter}
          onClose={() => setPicking(false)} onAdd={line => { setDraft([...draft, chat ? { ...line, quantity: '' } : line]); setPicking(false); setError(''); }}/> :
          lines.length < 50 ? <button type="button" className={link + ' mt-1'} onClick={() => setPicking(true)}><Plus size={16}/> Agregar otro producto</button> :
            <p className="pt-3 text-sm text-slate-600">Llegaste a 50 variantes en esta compra.</p>}
      </section>
      <section className={panel + ' space-y-3'}>
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(chargeLabels).map(([key, title]) => <div key={key} className="flex gap-2 items-end min-w-0">
            <label className={label + ' flex-1'}>{title}
              <input {...amount} min="0" className={field} value={chargeFields[key].amount} placeholder="Opcional"
                onChange={e => editCharge(key, { amount: e.target.value })}/>
            </label>
            <label className={label + ' w-24'}>Moneda
              <select className={field} aria-label={key === 'freight' ? 'Moneda del flete' : 'Moneda de otros gastos'}
                value={chargeFields[key].currency} onChange={e => editCharge(key, { currency: e.target.value })}>
                <option value="CRC">CRC</option>
                <option value="USD">USD</option>
              </select>
            </label>
          </div>)}
        </div>
        {currency === 'CRC' && rateField}
        <p className="text-xs text-slate-600">El flete y otros gastos se reparten según el valor de cada producto.</p>
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Nota interna (opcional)</summary>
          <textarea aria-label="Nota interna" className={field + ' h-20! py-2'} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)}/>
        </details>
        <div className="border-t border-slate-100 pt-3"><Summary totals={totals}/></div>
        {error && <p className="text-sm font-semibold text-red-700" role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="min-h-11 px-3 text-sm font-semibold text-slate-600" onClick={onCancel}>Cancelar</button>
          <button type="submit" className={primary} disabled={!lines.length}>Revisar compra</button>
        </div>
      </section>
    </form>
    {review && <Confirmation review={review} onBack={() => setReview(null)} onSaved={onSaved} onBusyChange={onBusyChange} chat={chat}/>}
  </>;
}
