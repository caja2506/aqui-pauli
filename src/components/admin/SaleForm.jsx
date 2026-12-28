import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, Plus, Search, Trash2, X } from 'lucide-react';
import { useCollection } from '../../hooks/useCollection';
import useInventory from '../../hooks/useInventory';
import { inventoryRows, matchesInventorySearch, normalize, saleGroups, selectProducts } from '../../utils/inventory';
import { chatRows } from '../../utils/chatMatch';
import { costaRicaDate } from '../../utils/sales';
import { saleChannels, salePayments } from '../../utils/saleOptions';
import { getVariantPrice } from '../../utils/productPrice';
import { formatCRC } from '../../utils/formatters';
import { manageSale, newSaleId, saleError } from '../../services/salesService';

const panel = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';
const field = 'block w-full min-w-0 max-w-full h-11 px-2.5 sm:px-3 mt-1 rounded-xl border border-slate-200 bg-white text-base sm:text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500';
const label = 'block min-w-0 text-xs font-semibold text-slate-600';
const link = 'inline-flex gap-1.5 items-center min-h-10 rounded-lg text-sm font-bold text-rose-700 hover:underline';
const primary = 'bg-rose-600 text-white text-sm min-h-11 rounded-xl px-4 flex items-center gap-2 font-bold hover:bg-rose-700 disabled:opacity-50';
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

function Customer({ contacts, chosen, setChosen, newContact, setNewContact, duplicate, canCreate }) {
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
        {canCreate && <button type="button" className={link} onClick={() => setNewContact({ displayName: query.trim(), phone: '', email: '' })}><Plus size={16}/> Crear contacto en CRM</button>}
      </>}
    </div>}
  </section>;
}

function SaleReview({ review, saving, error, onBack, onConfirm }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  const { request, lines, customer, total, chat } = review;
  const pending = request.action === 'reserve';
  const known = request.items.filter(l => l.unitCost !== null);
  const partial = known.length > 0 && known.length < lines.length;
  const expense = known.reduce((n, l) => n + l.unitCost * l.quantity, 0);
  const profit = known.reduce((n, l) => n + (l.price - l.unitCost) * l.quantity, 0);

  return <dialog ref={dialog} aria-labelledby="sale-review" onCancel={e => saving ? e.preventDefault() : onBack()}
    className="m-auto w-[min(34rem,94vw)] max-w-none max-h-[92dvh] rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/40">
    <div className="flex max-h-[92dvh] flex-col text-sm">
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
        <h2 id="sale-review" className="text-lg font-bold">{chat ? 'Revisar venta' : 'Revisar pedido'}</h2>
        <p>{request.date.split('-').reverse().join('/')} · {saleChannels[request.channel]}</p>
        <p className={pending ? 'font-semibold text-amber-800' : 'font-semibold text-emerald-800'}>
          {pending ? 'Pendiente de pago' : 'Ya cobrado'} · {salePayments[request.paymentMethod]}
        </p>
        <p className="break-words mb-3">Cliente · {customer}</p>
        {request.items.map((item, i) => <div key={keyOf(item)} className="border-t border-slate-100 py-3">
          <div className="flex flex-wrap justify-between gap-2">
            <b className="min-w-0 break-words">{item.quantity} × {lines[i].productName} · {lines[i].variantName}</b>
            <b>{formatCRC(item.quantity * item.price)}</b>
          </div>
          <p className="text-xs text-slate-600 mt-1">Precio unitario {formatCRC(item.price)} · Costo unitario {item.unitCost === null ? 'pendiente' : formatCRC(item.unitCost)}</p>
          <p className="text-xs text-slate-600">{pending
            ? <>Reservadas {item.expectedReserved} → {item.expectedReserved + item.quantity} · Libres {item.expectedStock - item.expectedReserved - item.quantity}</>
            : <>Existencias {item.expectedStock} → {item.expectedStock - item.quantity} · Reservadas {item.expectedReserved}</>}</p>
        </div>)}
        <div className="space-y-1 border-t border-slate-100 pt-3 tabular-nums">
          <div className="flex flex-wrap justify-between gap-1 font-bold text-base"><span>{pending ? 'Total por cobrar' : 'Total cobrado'}</span><span>{formatCRC(total)}</span></div>
          <div className="flex flex-wrap justify-between gap-1"><span>Costo{partial && ' parcial'}</span><b>{known.length ? formatCRC(expense) : 'Pendiente'}</b></div>
          <div className="flex flex-wrap justify-between gap-1"><span>{pending ? 'Ganancia estimada' : 'Ganancia bruta'}{partial && ' parcial'}</span><b>{known.length ? formatCRC(profit) : 'Pendiente'}</b></div>
          {partial && <p className="text-xs text-amber-900">La ganancia solo incluye las líneas con costo conocido.</p>}
          {request.notes && <p className="break-words">Nota interna · {request.notes}</p>}
        </div>
      </div>
      <div className="border-t border-slate-100 p-4 space-y-2">
        <p className="text-xs text-slate-600">{pending
          ? 'Se reservan las unidades. La venta contará cuando registrés el pago en Pedidos.'
          : 'Al confirmar se registra la venta y se descuentan las unidades del inventario. No se procesa ningún cobro.'}</p>
        {error && <p role="alert" className="font-semibold text-red-700 break-words">{error}</p>}
        <div className="flex justify-end gap-2 flex-wrap">
          <button type="button" disabled={saving} className="min-h-11 px-2 font-semibold text-slate-600" onClick={onBack}>Editar</button>
          <button type="button" disabled={saving} className={primary} onClick={onConfirm}
            onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}>
            <Check size={17}/>{saving ? 'Guardando…' : pending ? 'Confirmar reserva' : chat ? 'Confirmar venta' : 'Confirmar pago recibido'}
          </button>
        </div>
      </div>
    </div>
  </dialog>;
}

export default function SaleForm({ initial = {}, onCancel, onSaved, onBusyChange }) {
  const products = useCollection('products');
  const categories = useCollection('categories');
  const contacts = useCollection('crm_contacts');
  const product = products.data.find(p => p.id === initial.productId && !p.deleted);
  const inventory = useInventory(product ? [product] : []);
  const sources = [products, categories, contacts, inventory];
  if (sources.some(s => s.error)) return <div role="alert" className={panel}>No se pudieron cargar los productos y clientes.
    <button type="button" className={link + ' mx-4'} onClick={() => sources.forEach(s => s.retry?.())}>Reintentar</button>
    <button type="button" onClick={onCancel}>{initial.chat ? 'Cancelar' : 'Volver a Pedidos'}</button></div>;
  if (sources.some(s => s.loading)) return <p role="status">Cargando productos y clientes…</p>;
  const row = product && chatRows([product], inventory.variants, [], 'sale').find(r => r.variant.id === initial.variantId);
  return <SaleEditor products={products.data} categories={categories.data} initial={initial}
    contacts={contacts.data.filter(c => !c.deleted)}
    first={row && asLine(row)} onCancel={onCancel} onSaved={onSaved} onBusyChange={onBusyChange}/>;
}

function SaleEditor({ products, categories, contacts, first, initial, onCancel, onSaved, onBusyChange }) {
  const { chat } = initial;
  const [saleId] = useState(newSaleId);
  const [pending, setPending] = useState(!chat);
  const [date, setDate] = useState(() => chat?.date || costaRicaDate());
  const [channel, setChannel] = useState(chat ? chat.channel || '' : 'whatsapp');
  const [paymentMethod, setPayment] = useState(chat ? chat.paymentMethod || '' : 'sinpe');
  const [chosen, setChosen] = useState(chat?.contactId || initial.contactId || '');
  const [newContact, setNewContact] = useState(null);
  const [notes, setNotes] = useState('');
  const [review, setReview] = useState(null);
  const [draft, setDraft] = useState(() => chat ? chat.items.map(item => ({
    productId: item?.productId, variantId: item?.variantId, quantity: item?.quantity ?? '',
    price: item?.unitPrice, unitCost: item?.unitCost ?? null,
  })) : first ? [first] : []);
  const [picking, setPicking] = useState(!draft.length);
  const [filter, setFilter] = useState({ group: 'licras', subcategory: '' });
  const [error, setError] = useState(initial.productId && !first ? 'La variante elegida ya no tiene unidades libres.' : '');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const duplicate = newContact && contacts.find(c =>
    (phone(newContact.phone) && phone(c.phone) === phone(newContact.phone))
    || (normalize(newContact.email) && normalize(c.email) === normalize(newContact.email)));
  const costs = useCollection('admin_inventory_costs');
  const averages = useMemo(() => new Map(costs.data.map(c => [keyOf(c), c.averageCostCRC])), [costs.data]);
  // Verificar también las líneas agregadas manualmente antes de mostrar la confirmación.
  const selected = products.filter(p => !p.deleted && draft.some(l => l.productId === p.id));
  const current = useInventory(selected);
  let lines = review?.lines ?? draft;
  if (chat && current.loading && !review) return <p role="status">Consultando existencias…</p>;
  if (!current.loading && !review) {
    const rows = chatRows(selected, current.variants || {}, [], 'sale');
    const matches = draft.map(l => rows.find(r => r.product.id === l.productId && r.variant.id === l.variantId));
    const missing = matches.indexOf(undefined);
    if (chat && (current.error || missing >= 0 || new Set(matches).size !== draft.length)) return <div role="alert" className={panel}>
      {current.error ? <button type="button" className={link} onClick={current.retry}>No se cargó el inventario. Reintentar</button>
        : missing >= 0 ? `La variante de la línea ${missing + 1} ya no está disponible o no tiene unidades libres.`
          : 'Hay una variante repetida. Agrupá sus unidades en una sola línea.'}
      <p>Revisá el inventario antes de continuar con la venta.</p>
      <button type="button" className={link} onClick={onCancel}>Cancelar</button>
    </div>;
    lines = matches.map((row, i) => {
      if (!row) return { ...draft[i], free: 0 };
      const line = asLine(row);
      return { ...line, quantity: draft[i].quantity, price: draft[i].price ?? line.price, unitCost: draft[i].unitCost,
        expectedStock: row.physical, expectedReserved: row.reserved };
    });
  }
  const total = lines.reduce((n, l) => n + Number(l.price) * Number(l.quantity), 0);
  const incomplete = chat && lines.some(l => !Number(l.quantity) || !Number(l.price));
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

  function edit(index, key, value) {
    setDraft(draft.map((line, i) => i === index ? { ...line, [key]: value } : line));
  }
  function submit(e) {
    e.preventDefault();
    if (review || inFlight.current || !lines.length || current.loading || current.error) return;
    const customer = chosen && contacts.find(c => c.id === chosen);
    if (duplicate || (chosen && !customer) || (newContact && !newContact.displayName.trim())) {
      setError('Revisá el cliente seleccionado en el CRM.');
      return;
    }
    const request = {
      action: pending ? 'reserve' : 'create', saleId, date, channel, paymentMethod, notes: notes.trim(),
      ...(chosen ? { contactId: chosen } : {}), ...(newContact ? { newContact } : {}),
      items: lines.map(l => ({
        productId: l.productId, variantId: l.variantId, quantity: Number(l.quantity), price: Number(l.price),
        unitCost: effectiveCost(l) === '' ? null : Number(effectiveCost(l)),
        expectedStock: l.expectedStock, expectedReserved: l.expectedReserved,
      })),
    };
    if (!Object.hasOwn(saleChannels, channel) || channel === 'web' || !Object.hasOwn(salePayments, paymentMethod)) {
      return setError('Elegí el canal y el medio de pago.');
    }
    if (request.items.some(l => !Number.isSafeInteger(l.expectedStock) || !Number.isSafeInteger(l.expectedReserved)
      || !Number.isSafeInteger(l.quantity) || l.quantity < 1 || l.quantity > l.expectedStock - l.expectedReserved
      || !Number.isSafeInteger(l.price) || l.price < 1)) return setError('Revisá las cantidades, existencias y precios.');
    setError('');
    setReview({ request, lines, total, chat: !!chat, customer: customer ? contactName(customer)
      : newContact ? [newContact.displayName, newContact.phone, newContact.email].filter(Boolean).join(' · ') : 'Sin cliente' });
  }

  async function save(request) {
    if (inFlight.current) return;
    inFlight.current = true;
    onBusyChange?.(true);
    setSaving(true);
    setError('');
    try {
      const result = await manageSale(request);
      onSaved(result, request.date);
    } catch (err) {
      setError(saleError(err));
      inFlight.current = false;
      setSaving(false);
    } finally {
      onBusyChange?.(false);
    }
  }

  // Enter en el buscador o en un dato del cliente no debe enviar el formulario.
  const editor = <form onSubmit={submit} className="mx-auto max-w-4xl" onKeyDown={event => {
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault();
  }}>
    {!chat && <button className={link} type="button" disabled={saving} onClick={onCancel}><ArrowLeft size={16}/> Volver a Pedidos</button>}
    <h1 className="font-black text-2xl tracking-tight mt-1">{chat ? 'Editar venta' : 'Nuevo pedido'}</h1>
    <p className="mt-1 mb-4 text-sm text-slate-600">{chat
      ? 'Registrá una venta ya cobrada fuera de la tienda. El pedido web se cuenta automáticamente.'
      : 'Ingresá pedidos de WhatsApp, redes sociales o en persona. Los de la tienda web aparecen automáticamente.'}</p>
    <fieldset disabled={saving} className="min-w-0 space-y-4">
      <div className={panel + ' grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 sm:grid-cols-3'}>
        {!chat && <fieldset className="col-span-full min-w-0">
          <legend className={label + ' mb-2'}>Estado del pago</legend>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            {[[true, 'Pendiente de pago'], [false, 'Ya cobrado']].map(([value, title]) => (
              <label key={title} className={'flex min-h-11 cursor-pointer items-center justify-center gap-1 rounded-lg px-1 text-center text-sm font-bold focus-within:ring-2 focus-within:ring-rose-500 '
                + (pending === value ? 'bg-white text-rose-700 shadow-sm' : 'text-slate-600')}>
                <input className="sr-only" type="radio" name="paymentState" checked={pending === value}
                  onChange={() => { setPending(value); setError(''); }}/>
                {pending === value && <Check size={16} className="shrink-0" aria-hidden="true"/>}{title}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-600">{pending
            ? 'Se reservan las unidades hasta que registrés el pago o cancelés el pedido.'
            : 'Usá esta opción solo si ya recibiste el pago completo.'}</p>
        </fieldset>}
        <label className={label}>Canal
          <select className={field} required value={channel} onChange={e => setChannel(e.target.value)}>
            {chat && <option value="">Elegí un canal</option>}
            {Object.entries(saleChannels).filter(([id]) => id !== 'web').map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
        </label>
        <label className={label}>{pending ? 'Pago previsto' : 'Pago recibido'}
          <select className={field} required value={paymentMethod} onChange={e => setPayment(e.target.value)}>
            {chat && <option value="">Elegí el pago</option>}
            {Object.entries(salePayments).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
        </label>
        <label className={label + ' min-[360px]:col-span-2 sm:col-span-1'}>{pending ? 'Fecha del pedido' : chat ? 'Fecha de venta' : 'Fecha del pago'}
          <input type="date" className={field} value={date} required max={costaRicaDate()} onChange={e => setDate(e.target.value)}/>
        </label>
      </div>
      <div className={panel}>
        <h2 className="font-bold mb-2">{chat ? 'Productos vendidos' : 'Productos del pedido'}</h2>
        {lines.map((line, i) => <div key={keyOf(line)} className="border-b border-slate-100 py-3">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="min-w-0 break-words"><div className="font-bold text-sm">{line.productName}</div>
              <div className="text-xs text-slate-600">{line.variantName} · {current.loading ? 'Consultando…' : current.error ? 'Sin verificar' : freeCount(line.free)}</div></div>
            <button type="button" aria-label={'Quitar ' + line.productName + ' ' + line.variantName}
              className="p-2 text-slate-500 rounded-xl hover:bg-red-50 hover:text-red-700" onClick={() => setDraft(draft.filter((_, j) => i !== j))}><Trash2 size={17}/></button>
          </div>
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-3 sm:gap-4">
            <label className={label + ' col-span-2 sm:col-span-1'}>Cantidad<input className={field} type="number" inputMode="numeric" required min="1" max={Math.min(line.free,9999)} step="1" value={line.quantity} onChange={e => edit(i, 'quantity', e.target.value)}/></label>
            <label className={label}>Precio unit. (₡)<input className={field} type="number" inputMode="numeric" required min="1" max="1000000000" step="1" value={line.price} onChange={e => edit(i, 'price', e.target.value)}/></label>
            <label className={label}>Costo unit. (₡)<input className={field} type="number" inputMode="numeric" placeholder="Opcional" min="0" max="1000000000" step="1" value={effectiveCost(line)} onChange={e => edit(i, 'unitCost', e.target.value)}/></label>
          </div>
          {chat && draft[i].price == null && line.price && <p className="text-xs text-slate-600 mt-2">Precio sugerido del catálogo. Revisá el monto cobrado.</p>}
          {!current.error && !current.loading && (!line.free || Number(line.quantity) > line.free) &&
            <p role="alert" className="text-sm text-red-700 mt-2">{line.free
              ? 'No hay suficientes unidades libres. Revisá la cantidad.'
              : 'Esta variante ya no está disponible. Quitala para continuar.'}</p>}
          {line.unitCost === null && effectiveCost(line) !== '' &&
            <p className="text-xs text-slate-600 mt-2">Costo promedio sugerido, redondeado al colón. Podés cambiarlo.</p>}
        </div>)}
        {(picking || !lines.length) ? <StockPicker filter={filter} setFilter={setFilter} products={products} categories={categories} lines={lines}
          onAdd={line => { setDraft([...draft, chat ? { ...line, quantity: '', price: null } : line]); setPicking(false); setError(''); }} onClose={() => setPicking(false)}/> :
          lines.length < 50 && <button className={link + ' mt-1'} type="button" onClick={() => setPicking(true)}><Plus size={16}/> Agregar otro producto</button>}
      </div>
      <Customer contacts={contacts} chosen={chosen} setChosen={setChosen} newContact={newContact} setNewContact={setNewContact} duplicate={duplicate} canCreate={!chat}/>
      <details className={panel}>
        <summary className="font-bold text-sm cursor-pointer">Nota interna (opcional)</summary>
        <textarea aria-label="Nota interna" className={field + ' h-20! py-2'} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)}/>
      </details>
      <div className={panel + ' space-y-3'}>
        <div className="flex flex-wrap justify-between items-baseline"><span className="font-semibold text-sm">{pending ? 'Total por cobrar' : 'Total cobrado'}</span><b className="text-2xl">{incomplete ? '—' : formatCRC(total)}</b></div>
        <div className="flex flex-wrap justify-between text-sm gap-2"><span>{pending ? 'Ganancia estimada' : 'Ganancia bruta'}</span><b>{incomplete ? '—' : complete ? formatCRC(total - expense) : 'Costo pendiente'}</b></div>
        <p className="text-xs text-slate-600">{pending
          ? 'El pedido se suma a las ventas y al historial de compras del cliente cuando registrés el pago.'
          : 'Al guardar se descuentan las unidades del inventario. No se procesa ningún cobro ni se envían mensajes.'}</p>
        {current.error && <button type="button" className={link} onClick={current.retry}>No se pudo verificar el inventario. Reintentar</button>}
        {error && !review && <p role="alert" className="text-red-700 font-semibold text-sm">{error}</p>}
        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" className="px-3 font-semibold text-sm min-h-11 text-slate-600" onClick={onCancel}>Cancelar</button>
          <button type="submit" disabled={saving || !lines.length || current.error || current.loading || lines.some(l => !l.free)} className={primary}>
            <Check size={17}/>{saving ? 'Guardando…' : chat ? 'Revisar venta' : 'Revisar pedido'}
          </button>
        </div>
      </div>
    </fieldset>
  </form>;
  return <>
    {editor}
    {review && <SaleReview review={review} saving={saving} error={error}
      onBack={() => { setReview(null); setError(''); }} onConfirm={() => save(review.request)}/>}
  </>;
}
