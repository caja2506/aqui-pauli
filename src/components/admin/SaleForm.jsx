import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, Plus, Search, Trash2, X } from 'lucide-react';
import { useCollection } from '../../hooks/useCollection';
import useInventory from '../../hooks/useInventory';
import { inventoryRows, matchesInventorySearch, normalize, saleGroups, selectProducts } from '../../utils/inventory';
import { costaRicaDate } from '../../utils/sales';
import { saleChannels, salePayments } from '../../utils/saleOptions';
import { getVariantPrice } from '../../utils/productPrice';
import { formatCRC } from '../../utils/formatters';
import { manageSale, newSaleId, saleError } from '../../services/salesService';

const panel = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';
const field = 'block w-full min-w-0 max-w-full h-11 px-2.5 sm:px-3 mt-1 rounded-xl border border-slate-200 bg-white text-base sm:text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500';
const label = 'block min-w-0 text-xs font-semibold text-slate-600';
const link = 'inline-flex gap-1.5 items-center min-h-10 rounded-lg text-sm font-bold text-rose-700 hover:underline';
const freeCount = n => n === 1 ? '1 libre' : n + ' libres';
const keyOf = item => item.productId + '/' + item.variantId;
const phone = value => {
  const numbers = String(value || '').replace(/\D/g, '');
  return numbers.length === 8 ? '506' + numbers : numbers;
};
const contactName = c => c.displayName || c.phone || c.email || 'Sin nombre';

function asLine({ product, variant, free }) {
  return {
    productId: product.id, variantId: variant.id, productName: product.name,
    variantName: variant.name || Object.values(variant.attributes || {}).join(' / ') || variant.sku || 'Única', free, quantity: '1',
    price: String(getVariantPrice(product, variant) ?? ''), unitCost: null,
  };
}

function StockPicker({ products, categories, filter, setFilter, lines, onAdd, onClose }) {
  const [query, setQuery] = useState('');
  const [model, setModel] = useState('');
  const [limit, setLimit] = useState(6);
  const { groups, group, children, subcategory, selected } = useMemo(() => {
    const view = saleGroups(categories, filter);
    return { ...view, selected: selectProducts(products, categories, view) };
  }, [products, categories, filter]);
  const data = useInventory(selected);
  const available = useMemo(() => data.variants ? inventoryRows(selected, data.variants, [], { stock: 'free' })
    .filter(row => (row.variant.supplyType ?? row.product.supplyType ?? 'stock_propio') === 'stock_propio')
    .filter(row => !lines.some(line => line.productId === row.product.id && line.variantId === row.variant.id)) : [], [selected, data.variants, lines]);
  const models = useMemo(() => [...new Set(available.map(row => row.product))], [available]);
  const modelId = models.some(p => p.id === model) ? model : '';
  const choices = available.filter(row => (!modelId || row.product.id === modelId) && matchesInventorySearch(row, query));

  function change(nextGroup, nextSubcategory = '') {
    setFilter({ group: nextGroup, subcategory: nextSubcategory });
    setModel('');
    setQuery('');
    setLimit(6);
  }

  const selectClass = field + ' text-sm! px-2! truncate';
  return <div className="space-y-2">
    <div className={'grid gap-2 min-[360px]:grid-cols-2 ' + (children.length ? 'sm:grid-cols-3' : '')}>
      <label className={label}>Categoría
        <select aria-label="Grupo de inventario" className={selectClass} value={group} onChange={e => change(e.target.value)}>
          {groups.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
      </label>
      {children.length > 0 && <label className={label}>Subcategoría
        <select aria-label="Subcategoría" className={selectClass} value={subcategory} onChange={e => change(group, e.target.value)}>
          <option value="">Todas</option>
          {children.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>}
      <label className={label + (children.length ? ' min-[360px]:col-span-2 sm:col-span-1' : '')}>Producto
        <select className={selectClass} aria-label="Producto" value={modelId} disabled={!models.length}
          onChange={e => { setModel(e.target.value); setLimit(6); }}>
          <option value="">{data.loading ? 'Cargando…' : 'Todos los modelos (' + models.length + ')'}</option>
          {models.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
        </select>
      </label>
    </div>
    <div className="flex items-center gap-2">
      <div className="relative flex-1 min-w-0">
        <Search size={16} className="absolute left-3 top-4 text-slate-400"/>
        <input aria-label="Buscar en inventario" type="search" className={field + ' pl-9!'} placeholder="Talla, color, SKU o modelo"
          value={query} onChange={e => { setQuery(e.target.value); setLimit(6); }}/>
      </div>
      {lines.length > 0 && <button type="button" aria-label="Cerrar buscador" onClick={onClose} className="p-2"><X size={18}/></button>}
    </div>
    {(query || modelId || subcategory) && <button type="button" className={link} onClick={() => change(group)}>
      <X size={15}/> Limpiar filtros
    </button>}
    {data.error ? <button type="button" className={link} onClick={data.retry}>No se cargaron las existencias. Reintentar</button> :
      data.loading ? <p className="text-sm py-3" role="status">Buscando existencias…</p> :
      <div className="divide-y divide-slate-100">
        {choices.slice(0, limit).map(({ product, variant, free }) =>
          <button type="button" key={product.id + '/' + variant.id} onClick={() => onAdd(asLine({ product, variant, free }))}
            className="flex w-full items-center gap-3 py-3 px-1 text-left hover:bg-rose-50">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold break-words">{product.name}</span>
              <span className="block text-xs text-slate-600 break-words">{variant.name || Object.values(variant.attributes || {}).join(' / ') || variant.sku || 'Única'} · {freeCount(free)}{!product.active && ' · Sin publicar'}</span>
            </span>
            <span className="text-xs font-semibold">{getVariantPrice(product, variant) ? formatCRC(getVariantPrice(product, variant)) : 'Sin precio'}</span>
            <Plus size={18} className="text-rose-700"/>
          </button>)}
        {!choices.length && <div className="text-sm py-3 text-slate-600" role="status">
          <p>{query || modelId ? 'Sin resultados. Probá con otro modelo, talla o color.' :
            'No hay unidades libres para agregar en esta selección.'}</p>
          {group === 'licras' && !subcategory && !query && !modelId
            ? <p className="mt-1">Podés agregar prendas en Inventario o cambiar la categoría.</p> : null}
        </div>}
        {choices.length > limit && <button type="button" className={link} onClick={() => setLimit(limit + 10)}>Ver más opciones</button>}
      </div>}
  </div>;
}

function Customer({ contacts, chosen, setChosen, newContact, setNewContact, duplicate }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(Boolean(chosen || newContact));
  const tokens = normalize(query).split(/\s+/);
  const matches = contacts.filter(c => tokens.every(t => normalize([c.displayName, c.phone, phone(c.phone), c.email].join(' ')).includes(t)))
    .sort((a, b) => contactName(a).localeCompare(contactName(b), 'es'));
  const picked = contacts.find(c => c.id === chosen);
  function select(id) {
    setChosen(id);
    setNewContact(null);
    setQuery('');
  }
  return <section className={panel}>
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 text-left">
      <span className="font-bold text-sm">Cliente</span>
      <span className="ml-auto text-sm text-slate-600 truncate">{picked ? contactName(picked) : newContact ? 'Nuevo contacto' : 'Opcional'}</span>
      <ChevronDown size={18} className={open ? 'rotate-180' : ''}/>
    </button>
    {open && <div className="mt-3">
      {chosen ? <div className="flex gap-2 items-center justify-between">
        <p className="text-sm break-all">{picked ? [picked.displayName, picked.phone, picked.email].filter(Boolean).join(' · ') : 'Este contacto ya no existe.'}</p>
        <button type="button" className={link} onClick={() => select('')}>Quitar</button>
      </div> : newContact ? <>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label + ' sm:col-span-2'}>Nombre
            <input required maxLength={120} className={field} value={newContact.displayName} onChange={e => setNewContact({ ...newContact, displayName: e.target.value })}/>
          </label>
          <label className={label}>Teléfono (opcional)
            <input type="tel" maxLength={40} className={field} value={newContact.phone} onChange={e => setNewContact({ ...newContact, phone: e.target.value })}/>
          </label>
          <label className={label}>Correo (opcional)
            <input type="email" maxLength={254} className={field} value={newContact.email} onChange={e => setNewContact({ ...newContact, email: e.target.value })}/>
          </label>
        </div>
        {duplicate && <div className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm">
          Ese teléfono o correo ya está en el CRM. <button className={link} type="button" onClick={() => select(duplicate.id)}>Usar a {contactName(duplicate)}</button>
        </div>}
        <button type="button" className={link} onClick={() => select('')}>Cancelar nuevo contacto</button>
      </> : <>
        <input className={field} type="search" aria-label="Buscar cliente del CRM" value={query} placeholder="Nombre, teléfono o correo" onChange={e => setQuery(e.target.value)}/>
        <div className="mt-1 max-h-48 overflow-y-auto divide-y divide-slate-100">
          {matches.slice(0, 20).map(c => <button type="button" key={c.id} onClick={() => select(c.id)}
            className="w-full text-left block text-sm py-2 hover:text-rose-700">
            <b>{contactName(c)}</b><span className="block text-xs text-slate-500 break-all">{[c.phone, c.email].filter(Boolean).join(' · ')}</span>
          </button>)}
          {!matches.length && <p className="py-2 text-sm text-slate-500">Sin coincidencias</p>}
        </div>
        <button type="button" className={link} onClick={() => setNewContact({ displayName: query.trim(), phone: '', email: '' })}><Plus size={16}/> Crear contacto en CRM</button>
      </>}
    </div>}
  </section>;
}

export default function SaleForm({ initial, onCancel, onSaved }) {
  const products = useCollection('products');
  const categories = useCollection('categories');
  const contacts = useCollection('crm_contacts');
  const product = products.data.find(p => p.id === initial.productId && !p.deleted);
  const inventory = useInventory(product ? [product] : []);
  const sources = [products, categories, contacts, inventory];
  if (sources.some(s => s.error)) return <div role="alert" className={panel}>No se pudieron cargar los datos de la venta.
    <button className={link + ' mx-4'} onClick={() => sources.forEach(s => s.retry?.())}>Reintentar</button><button onClick={onCancel}>Volver</button></div>;
  if (sources.some(s => s.loading)) return <p role="status">Cargando productos y clientes…</p>;
  const row = product && inventoryRows([product], inventory.variants, [], { stock: 'free' }).find(r => r.variant.id === initial.variantId);
  return <SaleEditor products={products.data} categories={categories.data} contacts={contacts.data} initial={initial}
    first={row && asLine(row)} onCancel={onCancel} onSaved={onSaved}/>;
}

function SaleEditor({ products, categories, contacts, first, initial, onCancel, onSaved }) {
  const [saleId] = useState(newSaleId);
  const [date, setDate] = useState(costaRicaDate);
  const [channel, setChannel] = useState('whatsapp');
  const [paymentMethod, setPayment] = useState('sinpe');
  const [chosen, setChosen] = useState(initial.contactId || '');
  const [newContact, setNewContact] = useState(null);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState(() => first ? [first] : []);
  const [picking, setPicking] = useState(!first);
  const [filter, setFilter] = useState({ group: 'licras', subcategory: '' });
  const [error, setError] = useState(initial.productId && !first ? 'La variante elegida ya no tiene unidades libres.' : '');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const duplicate = newContact && contacts.find(c =>
    (phone(newContact.phone) && phone(c.phone) === phone(newContact.phone))
    || (normalize(newContact.email) && normalize(c.email) === normalize(newContact.email)));
  const total = lines.reduce((n, l) => n + Number(l.price) * Number(l.quantity), 0);
  const costs = useCollection('admin_inventory_costs');
  const averages = useMemo(() => new Map(costs.data.map(c => [keyOf(c), c.averageCostCRC])), [costs.data]);
  const today = costaRicaDate();
  // null aún admite sugerencia. Si se borra el campo, conservarlo en blanco.
  function effectiveCost(line) {
    if (line.unitCost !== null) return line.unitCost;
    const average = averages.get(keyOf(line));
    return date === today && !costs.error && Number.isFinite(average) && average >= 0.5
      ? String(Math.round(average)) : '';
  }
  const complete = lines.length && lines.every(l => effectiveCost(l) !== '');
  const expense = lines.reduce((n, l) => n + Number(effectiveCost(l)) * Number(l.quantity), 0);

  function edit(line, key, value) {
    setLines(lines.map(l => l === line ? { ...l, [key]: value } : l));
  }
  async function submit(e) {
    e.preventDefault();
    if (inFlight.current || !lines.length) return;
    if (duplicate || (chosen && !contacts.some(c => c.id === chosen))) {
      setError('Revisá el cliente seleccionado en el CRM.');
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const result = await manageSale({
        action: 'create', saleId, date, channel, paymentMethod, notes: notes.trim(),
        ...(chosen ? { contactId: chosen } : {}), ...(newContact ? { newContact } : {}),
        items: lines.map(l => ({
          productId: l.productId, variantId: l.variantId, quantity: Number(l.quantity), price: Number(l.price),
          unitCost: effectiveCost(l) === '' ? null : Number(effectiveCost(l)),
        })),
      });
      onSaved(result, date);
    } catch (err) {
      setError(saleError(err));
      inFlight.current = false;
      setSaving(false);
    }
  }

  // Enter en el buscador o en un dato del cliente no debe registrar una venta.
  return <form onSubmit={submit} className="mx-auto max-w-4xl" onKeyDown={event => {
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault();
  }}>
    <button className={link} type="button" disabled={saving} onClick={onCancel}><ArrowLeft size={16}/> Volver a Ventas</button>
    <h1 className="font-black text-2xl tracking-tight mt-1">Nueva venta</h1>
    <p className="mt-1 mb-5 text-sm text-slate-600">Registrá una venta ya cobrada fuera de la tienda. El pedido web se cuenta automáticamente.</p>
    <fieldset disabled={saving} className="min-w-0 space-y-4">
      <div className={panel + ' grid grid-cols-2 gap-3 sm:grid-cols-3'}>
        <label className={label}>Canal
          <select className={field} value={channel} onChange={e => setChannel(e.target.value)}>
            {Object.entries(saleChannels).filter(([id]) => id !== 'web').map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
        </label>
        <label className={label}>Pago recibido
          <select className={field} value={paymentMethod} onChange={e => setPayment(e.target.value)}>
            {Object.entries(salePayments).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
        </label>
        <label className={label + ' col-span-2 sm:col-span-1'}>Fecha de venta
          <input type="date" className={field} value={date} required max={costaRicaDate()} onChange={e => setDate(e.target.value)}/>
        </label>
      </div>
      <div className={panel}>
        <h2 className="font-bold mb-2">Productos vendidos</h2>
        {lines.map(line => <div key={keyOf(line)} className="border-b border-slate-100 py-3">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div><div className="font-bold text-sm break-words">{line.productName}</div>
              <div className="text-xs text-slate-600">{line.variantName} · {freeCount(line.free)} al agregar</div></div>
            <button type="button" aria-label={'Quitar ' + line.productName + ' ' + line.variantName}
              className="p-2 text-slate-500 rounded-xl hover:bg-red-50 hover:text-red-700" onClick={() => setLines(lines.filter(l => l !== line))}><Trash2 size={17}/></button>
          </div>
          <div className="grid grid-cols-[0.8fr_1.3fr_1.3fr] items-end gap-2 sm:gap-4">
            <label className={label}>Cantidad<input className={field} type="number" inputMode="numeric" required min="1" max={Math.min(line.free,9999)} step="1" value={line.quantity} onChange={e => edit(line, 'quantity', e.target.value)}/></label>
            <label className={label}>Precio unit. (₡)<input className={field} type="number" inputMode="numeric" required min="1" max="1000000000" step="1" value={line.price} onChange={e => edit(line, 'price', e.target.value)}/></label>
            <label className={label}>Costo unit. (₡)<input className={field} type="number" inputMode="numeric" placeholder="Opcional" min="0" max="1000000000" step="1" value={effectiveCost(line)} onChange={e => edit(line, 'unitCost', e.target.value)}/></label>
          </div>
          {line.unitCost === null && effectiveCost(line) !== '' &&
            <p className="text-xs text-slate-600 mt-2">Costo promedio sugerido, redondeado al colón. Podés cambiarlo.</p>}
        </div>)}
        {(picking || !lines.length) ? <StockPicker filter={filter} setFilter={setFilter} products={products} categories={categories} lines={lines}
          onAdd={line => { setLines([...lines, line]); setPicking(false); setError(''); }} onClose={() => setPicking(false)}/> :
          lines.length < 50 && <button className={link + ' mt-1'} type="button" onClick={() => setPicking(true)}><Plus size={16}/> Agregar otro producto</button>}
      </div>
      <Customer contacts={contacts} chosen={chosen} setChosen={setChosen} newContact={newContact} setNewContact={setNewContact} duplicate={duplicate}/>
      <details className={panel}>
        <summary className="font-bold text-sm cursor-pointer">Nota interna (opcional)</summary>
        <textarea aria-label="Nota interna" className={field + ' h-20! py-2'} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)}/>
      </details>
      <div className={panel + ' space-y-3'}>
        <div className="flex justify-between items-baseline"><span className="font-semibold text-sm">Total vendido</span><b className="text-2xl">{formatCRC(total)}</b></div>
        <div className="flex justify-between text-sm gap-2"><span>Ganancia bruta</span><b>{complete ? formatCRC(total - expense) : 'Costo pendiente'}</b></div>
        <p className="text-xs text-slate-600">Al guardar se descuentan las unidades del inventario. No se procesa ningún cobro ni se envían mensajes.</p>
        {error && <p role="alert" className="text-red-700 font-semibold text-sm">{error}</p>}
        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" className="px-3 font-semibold text-sm min-h-11 text-slate-600" onClick={onCancel}>Cancelar</button>
          <button disabled={saving || !lines.length} className="bg-rose-600 text-white text-sm min-h-11 rounded-xl px-4 flex items-center gap-2 font-bold hover:bg-rose-700 disabled:opacity-50">
            <Check size={17}/>{saving ? 'Guardando…' : 'Registrar venta'}
          </button>
        </div>
      </div>
    </fieldset>
  </form>;
}
