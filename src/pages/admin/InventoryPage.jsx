import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Boxes, Camera, Check, ChevronDown, PackagePlus, Pencil, Plus, Search, Settings2, SlidersHorizontal, Tag, Trash2, Undo2, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useCollection } from '../../hooks/useCollection';
import useInventory, { useInventoryView } from '../../hooks/useInventory';
import usePageTitle from '../../hooks/usePageTitle';
import { inventoryRows, inventoryView, selectProducts } from '../../utils/inventory';
import { sportswearTypes, sportswearType } from '../../utils/sportswear';
import { formatCRC } from '../../utils/formatters';
import { getVariantPrice } from '../../utils/productPrice';
import { InventoryFilters, LeggingForm, MainPhotoForm, StockForm, SubcategoryForm, ViewForm } from '../../components/admin/InventoryForm';
import DeleteProductDialog from '../../components/admin/DeleteProductDialog';
import { inventoryEditError, restoreInventoryItem } from '../../services/inventoryEditService';
import InventoryEditor from '../../components/admin/InventoryEditor';
import LoadError from '../../components/ui/LoadError';

const loading = <p role="status" className="p-8 text-sm font-semibold text-slate-600">Cargando inventario…</p>;
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-bold transition-colors';
const secondary = button + ' bg-white border border-slate-200 text-slate-700 hover:bg-slate-100';
const byName = (a, b) => (a.name || '').localeCompare(b.name, 'es');
const subcategoryLabels = new Map(sportswearTypes.map(t => [t.id, t.label]));

export default function InventoryPage() {
  usePageTitle('Inventario | Aquí Pauli');
  const { user } = useAuth();
  const profile = useInventoryView(user.uid);
  const products = useCollection('products');
  const categories = useCollection('categories');
  const brands = useCollection('brands');
  const sources = [profile, products, categories, brands];
  if (sources.some(s => s.error)) return <LoadError onRetry={() => sources.forEach(s => s.retry())}/>;
  if (sources.some(s => s.loading)) return loading;
  return <Inventory key={user.uid} uid={user.uid} saved={profile.saved} products={products.data}
    categories={categories.data.filter(c => !c.deleted).sort(byName)} brands={brands.data.filter(b => !b.deleted).sort(byName)} />;
}

function Inventory({ uid, saved, products, categories, brands }) {
  const [preferences, setPreferences] = useState(() => inventoryView(saved, categories, brands));
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(false);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState('');
  const view = inventoryView(preferences, categories, brands);
  const categoryById = Object.fromEntries(categories.map(c => [c.id, c]));
  const selected = selectProducts(products, categories, view);
  const data = useInventory(selected);
  const rows = data.variants ? inventoryRows(selected, data.variants, brands, { stock: view.stock, search }) : [];
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.product)) groups.set(row.product, []);
    groups.get(row.product).push(row);
  }
  const sum = key => rows.reduce((total, row) => total + (row[key] || 0), 0);
  const filtered = [view.brand, view.visibility, view.stock].filter(Boolean).length;
  const bind = key => ({ value: view[key], onChange: e => setPreferences({ ...view, [key]: e.target.value }) });
  function clear(scope, subcategory = '') {
    setPreferences({ ...view, scope, subcategory, brand: '', stock: '', visibility: '' });
    setSearch('');
    setNotice('');
  }
  function done(message) {
    setModal(null);
    setNotice(message);
  }
  const shared = { categories, brands, onClose: () => setModal(null) };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-black tracking-tight max-md:hidden">Inventario</h1>
        <div className="flex flex-1 justify-between md:justify-end gap-2">
          <button onClick={() => setModal('settings')} className={secondary}><Settings2 size={17}/> Mi vista</button>
          <button onClick={() => setModal('new')} className={button + ' text-white bg-rose-600 hover:bg-rose-700'}><Plus size={18}/> Nueva prenda</button>
        </div>
      </div>
      {notice && <div role="status" className="sticky top-0 z-10 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-emerald-900 text-sm">
        <Check className="size-4 shrink-0"/><span className="flex-1 min-w-0 break-words">{notice}</span>
        <button aria-label="Cerrar aviso" className="p-1.5" onClick={() => setNotice('')}><X size={16}/></button>
      </div>}
      <RemovedProducts products={products} onRestored={name => done('«' + name + '» volvió al inventario sin publicar.')}/>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex gap-1 rounded-xl bg-slate-200/70 p-1">
            {[['licras', 'Ropa deportiva'], ['all', 'Todo']].map(([id, text]) =>
              <button key={id} aria-pressed={view.scope === id} onClick={() => clear(id)}
                className={'rounded-lg px-2 sm:px-4 py-2.5 text-xs sm:text-sm font-bold ' + (view.scope === id ? 'bg-white shadow-sm text-rose-700' : 'text-slate-600 hover:text-slate-900')}>{text}</button>
            )}
          </div>
          <div className="relative min-w-0 flex-1 max-w-64">
            <select aria-label="Ver por categoría" className="w-full appearance-none truncate text-sm font-semibold h-11 rounded-xl border border-slate-200 bg-white pl-3 pr-8"
              value={view.scope.startsWith('cat:') ? view.scope : ''} onChange={e => clear(e.target.value)}>
              <option value="" disabled>Categorías</option>
              {categories.map(c => <option key={c.id} value={'cat:' + c.id}>{c.name}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute top-3.5 right-2 size-4 text-slate-500"/>
          </div>
          {view.scope === 'licras' && <div className="relative w-full sm:w-60">
            <select aria-label="Subcategoría" {...bind('subcategory')}
              className="w-full appearance-none truncate text-sm font-semibold h-11 rounded-xl border border-slate-200 bg-white pl-3 pr-8">
              <option value="">Todas las subcategorías</option>
              {sportswearTypes.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute top-3.5 right-2 size-4 text-slate-500"/>
          </div>}
          <div className="flex w-full gap-2 xl:ml-auto xl:w-auto xl:flex-1 xl:max-w-lg">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-3.5 size-4 text-slate-400" />
              <input type="search" aria-label="Buscar por modelo, talla, color o SKU" value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Talla, color, SKU…" className="h-11 w-full pl-9 pr-1 rounded-xl bg-white border border-slate-200 outline-none focus:ring-2 focus:ring-rose-500 sm:text-sm"/>
            </div>
            <button aria-expanded={filters} className={secondary} onClick={() => setFilters(!filters)}>
              <SlidersHorizontal size={16}/> Filtros{filtered > 0 && ' (' + filtered + ')'}
            </button>
          </div>
        </div>
        {filters && <div className="rounded-2xl border border-slate-200 bg-white p-4"><InventoryFilters brands={brands} bind={bind}/></div>}
        {(filtered > 0 || search || view.subcategory) && <button className="text-rose-700 text-sm font-semibold inline-flex gap-1 items-center" onClick={() => clear(view.scope)}>
          <X size={16}/> Limpiar filtros
        </button>}
      </div>

      {data.loading ? loading : data.error ? <LoadError onRetry={data.retry} message="No pudimos verificar todas las cantidades. Volvé a intentarlo."/> :
        rows.length === 0 ? (
          <div className="text-center rounded-2xl bg-white p-8 border border-slate-200 space-y-3">
            <Boxes className="mx-auto size-10 text-rose-500"/>
            {view.scope === 'licras' && !filtered && !search ? <>
              <h2 className="font-bold">{view.subcategory ? 'Sin modelos en «' + subcategoryLabels.get(view.subcategory) + '»' : 'Todavía no hay ropa deportiva'}</h2>
              <p className="text-sm text-slate-600">Usá «Nueva prenda» para agregar un modelo o elegí «Todo» para clasificar uno existente.</p>
            </> : <h2 className="font-semibold">Sin resultados para esta selección</h2>}
            <button className={secondary} onClick={() => clear('all')}>Ver todo el inventario</button>
          </div>
        ) : <>
          <section aria-label="Unidades de la selección" className="grid grid-cols-3 rounded-2xl bg-white border border-slate-200 divide-x divide-slate-100 py-4">
            {[['physical', 'Físicas'], ['reserved', 'Reservadas'], ['free', 'Libres']].map(([key, text]) =>
              <div key={key} className="px-1 sm:px-6 text-center sm:text-left">
                <div className="text-xs sm:text-sm text-slate-600 font-medium">{text}</div>
                <div className={'mt-1 font-extrabold text-2xl tabular-nums ' + (key === 'free' ? 'text-emerald-700' : '')}>{sum(key)}</div>
              </div>
            )}
          </section>
          <div className="flex flex-wrap justify-between items-baseline gap-1 text-sm text-slate-600">
            <p aria-live="polite" className="font-semibold">{groups.size} {groups.size === 1 ? 'modelo' : 'modelos'}</p>
            <p className="text-xs">Libres = físicas menos reservadas</p>
          </div>
          {rows.some(r => r.kind === 'invalid') && <p role="alert" className="text-sm text-amber-800">Hay cantidades por revisar. Se excluyeron de los totales.</p>}
          <div className="space-y-3">
            {Array.from(groups, ([product, items]) => <Model key={product.id} product={product} items={items} view={view}
              subcategory={subcategoryLabels.get(sportswearType(product, categoryById))}
              archived={data.variants[product.id].filter(v => v.deleted)}
              onDelete={() => setModal({ remove: product.id })}
              onEdit={focusVariantId => setModal({ edit: product.id, focusVariantId })}
              onPhoto={() => setModal({ photo: product })}
              onClassify={() => setModal({ classify: product })} onAdjust={setModal}/>)}
          </div>
        </>}
      {modal === 'settings' && <ViewForm {...shared} uid={uid} view={view} onSaved={draft => {
        setPreferences(draft);
        setSearch('');
        setFilters(false);
        done('Vista inicial guardada en tu cuenta.');
      }}/>}
      {modal === 'new' && <LeggingForm {...shared} initialSubcategory={view.subcategory} onSaved={(name, subcategory) => {
        clear('licras', subcategory);
        setSearch(name);
        document.getElementById('admin-content')?.scrollTo(0, 0);
        done('Borrador guardado. Usá Editar para completar la ficha o publicarla.');
      }}/>}
      {modal?.remove && <DeleteProductDialog productId={modal.remove} onClose={shared.onClose}
        onDeleted={({ name }) => done('«' + name + '» se retiró de Inventario y de la tienda. Podés recuperarlo en Eliminados.')}/>}
      {modal?.edit && <InventoryEditor key={modal.edit} {...shared} productId={modal.edit}
        focusVariantId={modal.focusVariantId} onSaved={({ name }) => {
          done('Cambios guardados en «' + name + '». Si no aparece, revisá los filtros de la lista.');
        }}/>}
      {modal?.classify && <SubcategoryForm {...shared} product={modal.classify} onSaved={() => done('Subcategoría guardada en Inventario y Ventas.')}/>}
      {modal?.photo && <MainPhotoForm product={modal.photo} onClose={shared.onClose} onSaved={() => done('Foto principal actualizada.')}/>}
      {modal?.variant && <StockForm row={modal} onClose={shared.onClose} onSaved={() => done('Existencias actualizadas.')}/>}
    </div>
  );
}

function RemovedProducts({ products, onRestored }) {
  const [restoring, setRestoring] = useState('');
  const [error, setError] = useState('');
  const lock = useRef(false);
  const removed = products.filter(p => p.deleted && p.inventoryDeletedAt)
    .sort((a, b) => String(b.inventoryDeletedAt).localeCompare(String(a.inventoryDeletedAt)));
  if (!removed.length) return null;

  async function restore(product) {
    if (lock.current) return;
    lock.current = true;
    setRestoring(product.id);
    setError('');
    try {
      const { name } = await restoreInventoryItem(product);
      onRestored(name);
    } catch (err) {
      setError(inventoryEditError(err));
    } finally {
      lock.current = false;
      setRestoring('');
    }
  }

  return <details className="rounded-xl border border-slate-200 bg-white text-slate-700">
    <summary className="cursor-pointer text-sm font-semibold px-3 py-3">Eliminados ({removed.length})</summary>
    <div className="px-3 pb-2">
      <p className="text-xs text-slate-600">Los productos se recuperan con sus tallas y existencias, sin publicarse en la tienda.</p>
      {error && <p className="mt-2 text-sm text-red-800" role="alert">{error}</p>}
      <ul className="mt-2 max-h-64 overflow-y-auto divide-y divide-slate-100">
        {removed.map(p => <li key={p.id} className="flex gap-2 items-center justify-between py-1">
          <span className="min-w-0 text-sm font-semibold break-words">{p.name}</span>
          <button type="button" disabled={!!restoring} aria-label={'Restaurar sin publicar ' + p.name}
            className={button + ' text-rose-700 bg-rose-50 hover:bg-rose-100 shrink-0 disabled:opacity-50'}
            onClick={() => restore(p)}>
            <Undo2 size={15}/>{restoring === p.id ? 'Restaurando…' : 'Restaurar'}
          </button>
        </li>)}
      </ul>
    </div>
  </details>;
}

function Model({ product, items, view, subcategory, archived, onDelete, onEdit, onPhoto, onClassify, onAdjust }) {
  const returned = archived.find(v => v.stock > 0);
  const image = product.images?.[0] || items[0].variant?.imageUrl;
  const action = product.images?.[0] ? 'Cambiar foto' : 'Agregar foto';
  return (
    <article className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center gap-3 p-3 sm:px-5">
        <button type="button" className="size-14 shrink-0 grid place-items-center rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 relative"
          onClick={onPhoto} aria-label={action + ' principal de ' + product.name} title={action}>
          {image ? <>
            <img src={image} alt="" className="size-full object-cover rounded-xl" loading="lazy"/>
            <span className="absolute -bottom-1 -right-1 bg-white shadow-sm rounded-full p-1"><Camera size={15}/></span>
          </> : <span className="text-xs font-bold"><Camera size={19} className="mx-auto mb-1"/>Foto</span>}
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="font-bold text-sm sm:text-base break-words">{product.name}</h2>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 mt-0.5">
            <span className="break-words min-w-0">{items[0].brand && items[0].brand + ' · '}
              {!product.active ? <span className="text-amber-800">Sin publicar</span> : product.unlisted ? 'Solo con enlace' : 'Publicado'}</span>
            <button aria-label={'Cambiar subcategoría de ' + product.name} onClick={onClassify}
              className="inline-flex min-w-0 items-center gap-1 rounded-lg bg-rose-50 px-2 py-2 text-rose-700 font-semibold hover:bg-rose-100">
              <Tag size={13} className="shrink-0"/><span className="break-words min-w-0">{subcategory || 'Clasificar'}</span>
            </button>
            <Link to="/admin/productos" state={{ productId: product.id }}
              className="inline-flex gap-1 items-center py-2 hover:underline" aria-label={'Ver ' + product.name + ' en Productos'}>
              Productos <ArrowUpRight size={14}/>
            </Link>
          </div>
        </div>
        <div className="flex flex-col gap-1 shrink-0">
          <button type="button" onClick={() => onEdit()} aria-label={'Editar modelo ' + product.name}
            className="inline-flex gap-1.5 items-center justify-center text-sm bg-rose-700 text-white font-bold min-h-11 px-3 rounded-xl hover:bg-rose-800">
            <Pencil size={15}/>Editar
          </button>
          <button type="button" onClick={onDelete} aria-label={'Eliminar producto ' + product.name}
            className="inline-flex gap-1 items-center justify-center text-xs font-semibold min-h-10 rounded-xl text-red-700 hover:bg-red-50">
            <Trash2 size={14}/>Eliminar
          </button>
        </div>
      </div>
      {!!archived.length && <button type="button" onClick={() => onEdit((returned || archived[0]).id)}
        className={'px-3 sm:px-5 text-left min-h-11 text-xs font-semibold w-full ' +
          (returned ? 'text-amber-900 bg-amber-50' : 'text-slate-600 hover:bg-slate-50')}>
        {returned ? 'Hay unidades en variantes archivadas. Tocá para revisarlas.' : 'Ver variantes archivadas (' + archived.length + ')'}
      </button>}
      <ul className="divide-y divide-slate-100 border-t border-slate-100">
        {items.map(row => {
          const { variant, physical, reserved, free, kind } = row;
          const price = getVariantPrice(product, variant);
          const label = variant?.name || Object.values(variant?.attributes || {}).join(' / ') || 'Única';
          return <li key={variant?.id || 'missing'} className="flex items-center justify-between flex-wrap gap-2 px-3 py-3 sm:px-5">
            <div className="flex-1 min-w-[min(100%,10rem)]">
              <button type="button" onClick={() => onEdit(variant?.id || 'variants')}
                aria-label={variant ? 'Editar variante ' + product.name + ' ' + label : 'Agregar variantes a ' + product.name}
                className="inline-flex items-center gap-2 max-w-full min-h-10 font-semibold text-sm text-left hover:text-rose-800">
                <span className="min-w-0 break-words">{variant ? label : 'Agregar variantes'}</span>
                <Pencil className="shrink-0 text-rose-700" size={14}/>
              </button>
              <div className="flex flex-wrap gap-x-3 gap-y-1 mt-0.5 text-xs text-slate-500">
                {view.showSku && variant?.sku && <span className="break-all">{variant.sku}</span>}
                {view.showPrice && variant && <span>{price ? formatCRC(price) : 'Sin precio'}</span>}
                {variant?.active === false && <span>Inactiva</span>}
                {variant?.commercialStatus === 'agotado' && <span>Marcada como agotada</span>}
              </div>
            </div>
            {physical != null ? <div className="flex flex-wrap gap-1 sm:gap-2 items-center justify-between w-full sm:w-auto">
              <div className="flex flex-1 min-w-40 sm:flex-none items-center gap-1 sm:gap-4">
                {[['Físicas', physical], ['Reservadas', reserved], ['Libres', free]].map(([text, value]) =>
                  <div key={text} className={'text-center flex-1 sm:min-w-20 rounded-lg sm:px-1 py-1 ' +
                    (text !== 'Libres' ? 'text-slate-600' : free ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>
                    <div className="text-[11px]">{text}</div><div className="text-sm font-bold tabular-nums">{value}</div>
                  </div>
                )}
              </div>
              {(variant.supplyType ?? product.supplyType ?? 'stock_propio') === 'stock_propio' &&
                <Link to="/admin/compras" state={{ newPurchase: true, productId: product.id, variantId: variant.id }}
                  title="Registrar compra" aria-label={'Comprar ' + product.name + ' ' + label}
                  className="inline-flex items-center justify-center gap-1 text-rose-700 bg-rose-50 hover:bg-rose-100 text-xs font-bold h-11 px-3 rounded-xl">
                  <PackagePlus size={16}/><span className="max-lg:sr-only">Comprar</span>
                </Link>}
              {free > 0 && (variant.supplyType ?? product.supplyType ?? 'stock_propio') === 'stock_propio' && <Link to="/admin/pedidos/nuevo" state={{ productId: product.id, variantId: variant.id }}
                aria-label={'Crear pedido de ' + product.name + ' ' + label}
                className="inline-flex items-center justify-center bg-rose-600 text-white hover:bg-rose-700 text-xs font-bold rounded-xl h-11 px-2 sm:px-3">
                Pedido
              </Link>}
              <button title="Ajustar existencias" aria-label={'Ajustar ' + product.name + ' ' + label} onClick={() => onAdjust(row)}
                className="inline-flex items-center gap-1.5 rounded-xl text-rose-700 bg-rose-50 hover:bg-rose-100 h-11 px-3 text-xs font-bold">
                <SlidersHorizontal size={14}/> <span className="max-sm:sr-only">Ajustar</span>
              </button>
            </div> : <p className="text-xs font-semibold text-slate-600">{{ order: 'Bajo pedido', invalid: 'Revisar cantidades', missing: 'Sin variantes' }[kind]}</p>}
          </li>;
        })}
      </ul>
    </article>
  );
}
