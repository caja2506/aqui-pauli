import { useMemo, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../hooks/useCollection';
import useInventory from '../../hooks/useInventory';
import { chatProducts, chatRows, findPeople, findVariants, resolvePlan, rowKey } from '../../utils/chatMatch';

const card = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4';
const link = 'inline-flex min-h-11 items-center text-sm font-bold text-rose-700 hover:underline';
const personKey = person => person.id;

function Variant({ value: { product, variant, free } }) {
  const name = variant.name || Object.values(variant.attributes || {}).join(' / ') || 'Única';
  return <span className="block min-w-0 flex-1 break-words">
    <b>{product.name} · {name}</b>
    <span className="block text-xs text-slate-600">
      {free === 1 ? '1 libre' : free + ' libres'}{variant.sku && ' · ' + variant.sku}
      {(!product.active || product.unlisted || variant.active === false) && ' · Sin publicar'}
    </span>
  </span>;
}

function Person({ value }) {
  return <span className="block min-w-0 flex-1 break-words">
    <b>{value.displayName || value.name || 'Sin nombre'}</b>
    <span className="block break-all text-xs text-slate-600">{[value.phone, value.email].filter(Boolean).join(' · ')}</span>
  </span>;
}

function Picker({ title, query, options, selected, edit, onEdit, skip, expand }) {
  const [limit, setLimit] = useState(5);
  const Description = skip ? Person : Variant;
  const key = skip ? personKey : rowKey;
  const search = value => {
    setLimit(5);
    onEdit({ search: value });
  };
  return <section className={card}>
    <h3 className="mb-1 break-words text-xs font-semibold text-slate-600">{title}{query && ' · ' + query}</h3>
    {selected || edit?.skipped ? <div className="flex items-center gap-2">
      {selected ? <><Check size={16} className="shrink-0 text-emerald-700"/><Description value={selected}/></>
        : <span className="flex-1">{skip}</span>}
      <button type="button" className={link} onClick={() => search('')}>Cambiar</button>
    </div> : <>
      <input type="search" value={edit?.search ?? query ?? ''} aria-label={'Buscar ' + title}
        placeholder={skip ? 'Nombre, teléfono o correo' : 'Modelo, talla, color o SKU'}
        className="h-11 w-full rounded-xl border border-slate-200 px-3 text-base outline-none focus:ring-2 focus:ring-rose-500 sm:text-sm"
        onChange={e => search(e.target.value)}/>
      <p className="mt-2 text-xs text-slate-600" role="status">
        {options.length ? options.length === 1 ? 'Elegí esta opción si corresponde.' : 'Elegí una de las opciones.'
          : skip ? 'Sin coincidencias. Probá con otro nombre.' : 'No encontré una variante disponible. Probá con otro modelo, talla o color.'}
      </p>
      <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
        {options.slice(0, limit).map(option =>
          <button key={key(option)} type="button" onClick={() => onEdit({ id: key(option) })}
            className="flex min-h-11 w-full items-center gap-2 px-1 py-2 text-left hover:bg-rose-50">
            <Description value={option}/><ChevronRight size={16} className="shrink-0 text-rose-700"/>
          </button>)}
        {options.length > limit && <button type="button" className={link} onClick={() => setLimit(limit + 10)}>Ver más</button>}
      </div>
      <div className="flex flex-wrap gap-x-4">
        {expand && <button type="button" className={link} onClick={expand}>Buscar en todo el inventario</button>}
        {!skip && !options.length && <Link className={link} to="/admin/inventario">Ir a Inventario</Link>}
      </div>
    </>}
    {skip && !edit?.skipped && <button className={link} type="button" onClick={() => onEdit({ skipped: true })}>{skip}</button>}
  </section>;
}

// Solo consultar el CRM cuando hay un cliente en la solicitud.
export default function ChatMatch(props) {
  const { intent, client } = props.plan;
  // Una solicitud nueva no debe heredar las selecciones manuales de la anterior.
  const key = JSON.stringify([intent, client, props.plan.supplier, props.plan.items]);
  if (intent === 'purchase') return <WithDirectory key={key} {...props} source="admin_suppliers"/>;
  if (intent === 'sale' && client) return <WithDirectory key={key} {...props} source="crm_contacts"/>;
  return <Match key={key} {...props}/>;
}

function WithDirectory({ source, ...props }) {
  const directory = useCollection(source);
  return <Match {...props} directory={directory}/>;
}

function Match({ plan, directory, onResolved, onCancel }) {
  const products = useCollection('products');
  const categories = useCollection('categories');
  const brands = useCollection('brands');
  const [expanded, setExpanded] = useState(false);
  const [edits, setEdits] = useState({});
  const { all, selected } = useMemo(() => chatProducts(products.data, categories.data, plan.items),
    [products.data, categories.data, plan.items]);
  const scope = expanded ? all : selected;
  const data = useInventory(categories.loading ? [] : scope);
  const rows = useMemo(() => data.variants ? chatRows(scope, data.variants, brands.data, plan.intent) : [],
    [scope, data.variants, brands.data, plan.intent]);
  const sources = [products, categories, brands, data, directory].filter(Boolean);
  const cancel = <button type="button" className="min-h-11 px-3 font-semibold text-slate-600" onClick={onCancel}>Cancelar</button>;
  if (sources.some(s => s.error)) return <div className={card} role="alert">
    No se pudieron verificar los datos.
    <button type="button" className={link + ' mx-3'} onClick={() => sources.filter(s => s.error).forEach(s => s.retry())}>Reintentar</button>
    {cancel}
  </div>;
  if (sources.some(s => s.loading)) return <div role="status">Buscando coincidencias… {cancel}</div>;

  const edit = index => value => setEdits({ ...edits, [index]: value });
  const lines = plan.items.map(({ query }, i) => {
    const change = edits[i];
    const { options, match } = findVariants(rows, change?.search ?? query, categories.data);
    const selected = change ? rows.find(r => rowKey(r) === change.id) : match;
    return { query, options, selected, edit: change, onEdit: edit(i) };
  });
  const picked = lines.map(l => l.selected).filter(Boolean);
  const repeated = new Set(picked.map(rowKey)).size !== picked.length;
  const purchase = plan.intent === 'purchase';
  const name = purchase ? plan.supplier : plan.client;
  const people = (directory?.data || []).filter(p => !p.deleted && (!purchase || p.name));
  const { options, match } = findPeople(people, edits.person?.search ?? name);
  const person = edits.person ? people.find(p => p.id === edits.person.id) : match;
  const needsPerson = directory && name && !person && !edits.person?.skipped;
  const ready = picked.length > 0 && picked.length === lines.length && !repeated && !needsPerson && (!purchase || people.length > 0);

  return <div className="space-y-3 text-sm text-slate-900">
    <h2 className="text-base font-bold">Revisá las coincidencias</h2>
    {lines.map((line, i) => <Picker key={i} {...line} title={'Producto ' + (i + 1)}
      expand={scope.length < all.length ? () => setExpanded(true) : null}/>)}
    {repeated && <p role="alert" className="text-amber-800">Hay una variante repetida. Elegí otra o corregí la cantidad en una sola línea del mensaje.</p>}
    {purchase && !people.length ? <div className={card}>Todavía no hay proveedores. <Link className={link} to="/admin/compras">Crear un proveedor en Compras</Link></div>
      : directory && name ? <Picker title={purchase ? 'Proveedor' : 'Cliente'} query={name}
        skip={purchase ? 'Elegir el proveedor al revisar' : 'Omitir cliente'} options={options} selected={person}
        edit={edits.person} onEdit={edit('person')}/>
        : purchase && <p className="text-slate-600">Podés elegir el proveedor al revisar la compra.</p>}
    <div className="flex flex-wrap items-center justify-end gap-2">
      {cancel}
      <button type="button" disabled={!ready} onClick={() => ready && onResolved(resolvePlan(plan, picked, person))}
        className="min-h-11 rounded-xl bg-rose-600 px-4 font-bold text-white hover:bg-rose-700 disabled:opacity-50">Revisar datos</button>
    </div>
  </div>;
}
