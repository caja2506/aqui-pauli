import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { isLegging } from '../../utils/inventory';
import { sportswearTypes, sportswearType } from '../../utils/sportswear';
import { createLeggingDraft, adjustStock, saveInventoryView, saveMainPhoto, setProductSubcategory } from '../../services/inventoryService';
import ProductPhotoField from './ProductPhotoField';

const field = 'mt-1 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-2 sm:px-3 h-11 text-base sm:text-sm font-medium outline-none focus:ring-2 focus:ring-rose-500';
const label = 'block text-sm font-semibold text-slate-700';

function Form({ title, submitText, submitDisabled = false, onClose, onSubmit, children }) {
  const dialog = useRef(null);
  const saving = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  async function save(event) {
    event.preventDefault();
    if (saving.current || submitDisabled) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSubmit();
    } catch (e) {
      setError(e.code ? 'No se pudo guardar. Revisá la conexión y volvé a intentarlo.' : e.message);
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} aria-labelledby="inventory-title" onCancel={e => busy ? e.preventDefault() : onClose()}
      className="m-auto w-[min(34rem,94vw)] max-w-none max-h-[92dvh] rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/40">
      <form onSubmit={save} className="flex max-h-[92dvh] flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 id="inventory-title" className="font-bold text-lg">{title}</h2>
          <button type="button" aria-label="Cerrar" disabled={busy} onClick={onClose} className="rounded-xl p-2 hover:bg-slate-100"><X size={20}/></button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-5">
          <fieldset disabled={busy} className="space-y-4 min-w-0">{children}</fieldset>
        </div>
        <div className="shrink-0 border-t border-slate-100 px-4 py-4 bg-white">
          {error && <p className="mb-2 text-sm text-red-700" role="alert">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="rounded-xl px-3 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancelar</button>
            <button disabled={busy || submitDisabled} className="rounded-xl bg-rose-600 px-4 py-3 text-sm text-white font-bold hover:bg-rose-700 disabled:opacity-60">{busy ? 'Guardando…' : submitText}</button>
          </div>
        </div>
      </form>
    </dialog>
  );
}

function SubcategoryField({ value, onChange, children }) {
  return <label className={label}>Subcategoría
    <select className={field} value={value} onChange={onChange} aria-label="Subcategoría">
      {children}
      {sportswearTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}
    </select>
  </label>;
}

export function ViewForm({ uid, view, categories, brands, onSaved, onClose }) {
  const [draft, setDraft] = useState(view);
  const bind = key => ({ value: draft[key], onChange: e => setDraft({ ...draft, [key]: e.target.value }) });
  return (
    <Form title="Mi vista de inventario" submitText="Guardar mi vista" onClose={onClose} onSubmit={async () => {
      await saveInventoryView(uid, draft);
      onSaved(draft);
    }}>
      <p className="text-sm text-slate-600">Elegí cómo se abre Inventario en tu cuenta. Podés cambiar los filtros en cualquier momento.</p>
      <label className={label}>Mostrar al entrar
        <select className={field} value={draft.scope} onChange={e => setDraft({ ...draft, scope: e.target.value, subcategory: '' })}>
          <option value="licras">Ropa deportiva</option>
          <option value="all">Todo el inventario</option>
          <optgroup label="Categorías">{categories.map(c => <option key={c.id} value={'cat:' + c.id}>{c.name}</option>)}</optgroup>
        </select>
      </label>
      {draft.scope === 'licras' && <SubcategoryField {...bind('subcategory')}>
        <option value="">Todas las subcategorías</option>
      </SubcategoryField>}
      <InventoryFilters bind={bind} brands={brands} />
      <div className="flex flex-wrap gap-5">
        {[['showPrice', 'Ver precios'], ['showSku', 'Ver SKU']].map(([key, text]) =>
          <label key={key} className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="size-5 accent-rose-600" checked={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.checked })} /> {text}
          </label>
        )}
      </div>
    </Form>
  );
}

export function InventoryFilters({ bind, brands }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
      <label className={label}>Existencias
        <select className={field} {...bind('stock')}>
          <option value="">Todas</option>
          <option value="free">Con unidades libres</option>
          <option value="empty">Sin unidades libres</option>
          <option value="reserved">Con reservas</option>
          <option value="order">Bajo pedido</option>
          <option value="missing">Sin variantes</option>
        </select>
      </label>
      <label className={label}>Catálogo
        <select className={field} {...bind('visibility')}>
          <option value="">Todos</option>
          <option value="published">Publicados</option>
          <option value="hidden">Fuera del catálogo</option>
        </select>
      </label>
      <label className={label}>Marca
        <select className={field} {...bind('brand')}>
          <option value="">Todas</option>
          {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </label>
    </div>
  );
}

export function LeggingForm({ categories, brands, initialSubcategory, onSaved, onClose }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [image, setImage] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [brand, setBrand] = useState('');
  const [subcategory, setSubcategory] = useState(initialSubcategory || 'leggings');
  const leggingCategory = categories.find(c => isLegging(c.name))?.id || '';
  const [category, setCategory] = useState(subcategory === 'leggings' ? leggingCategory : '');
  const [variants, setVariants] = useState([{ color: '', size: '', stock: '' }]);
  function bind(i, key) {
    return {
      value: variants[i][key],
      onChange: e => setVariants(variants.map((v, j) => i === j ? { ...v, [key]: e.target.value } : v)),
    };
  }

  return (
    <Form title="Nueva prenda" submitText="Guardar borrador" submitDisabled={preparing} onClose={onClose} onSubmit={async () => {
      await createLeggingDraft({ name, price, image, brand, category, subcategory, variants });
      onSaved(name.trim(), subcategory);
    }}>
      <p className="text-sm text-slate-600">Quedará en Inventario y en Productos. Solo aparecerá en la tienda cuando la publiqués.</p>
      <SubcategoryField value={subcategory} onChange={e => {
        setSubcategory(e.target.value);
        if (category === leggingCategory) setCategory('');
      }}/>
      <label className={label}>Nombre del modelo
        <input className={field} required maxLength={150} value={name} onChange={e => setName(e.target.value)} placeholder="Ej. Power Fit" />
      </label>
      <ProductPhotoField label="Foto de la prenda (opcional)" value={image} onChange={setImage} onBusyChange={setPreparing}/>
      <div>
        <div className="text-sm font-semibold text-slate-700 mb-1">Tallas y cantidades</div>
        {variants.map((v, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5 items-center mb-1">
            <input aria-label={'Color ' + (i + 1)} placeholder="Color" required maxLength={60} className={field} {...bind(i, 'color')} />
            <input aria-label={'Talla ' + (i + 1)} placeholder="Talla" required maxLength={20} className={field} {...bind(i, 'size')} />
            <input aria-label={'Cantidad ' + (i + 1)} placeholder="Cant." required className={field} type="number" inputMode="numeric" min="0" step="1" {...bind(i, 'stock')} />
            {variants.length > 1 && <button type="button" aria-label={'Quitar talla ' + (i + 1)} className="p-2 text-slate-500 hover:text-red-700"
              onClick={() => setVariants(variants.filter((_, j) => j !== i))}><Trash2 size={17}/></button>}
          </div>
        ))}
        <button type="button" className="inline-flex items-center gap-1 text-sm font-bold text-rose-700 py-2" onClick={() =>
          setVariants([...variants, { color: variants.at(-1).color, size: '', stock: '' }])}>
          <Plus size={17}/> Otra talla o color
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Precio por unidad (₡)
          <input className={field} type="number" inputMode="numeric" placeholder="Opcional" min="1000" step="1" value={price} onChange={e => setPrice(e.target.value)} />
        </label>
        <label className={label}>Marca
          <select className={field} value={brand} onChange={e => setBrand(e.target.value)}>
            <option value="">Sin marca</option>{brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label className={label}>Categoría en la tienda
          <select className={field} value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">Elegir después</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
    </Form>
  );
}

export function MainPhotoForm({ product, onSaved, onClose }) {
  const current = product.images?.[0] || '';
  const [image, setImage] = useState(current || null);
  const [preparing, setPreparing] = useState(false);
  const value = typeof image === 'string' ? image.trim() : image;
  const removing = current && !value;
  return (
    <Form title="Foto principal" submitText={removing ? 'Confirmar cambio' : 'Guardar foto'}
      submitDisabled={preparing || (value || '') === current} onClose={onClose} onSubmit={async () => {
        await saveMainPhoto(product, value || null);
        onSaved();
      }}>
      <p className="font-bold break-words">{product.name}</p>
      <ProductPhotoField value={image} onChange={setImage} onBusyChange={setPreparing}/>
      {removing ? <p className="text-sm text-amber-800">
        Se quitará la foto principal.{product.images?.length > 1 && ' La segunda foto pasará a ser la principal.'}
      </p> : product.images?.length > 1 && <p className="text-sm text-slate-600">Se conservarán las demás fotos de la galería.</p>}
      <p className="text-sm text-slate-600">
        {product.active && !product.unlisted ? 'El cambio también se verá en la tienda.' : 'La prenda seguirá sin publicar.'}
      </p>
    </Form>
  );
}

export function SubcategoryForm({ product, categories, onSaved, onClose }) {
  const [choice, setChoice] = useState(product.inventorySubcategory || '');
  const automatic = sportswearType({ ...product, inventorySubcategory: '' }, categories);
  const detected = sportswearTypes.find(t => t.id === automatic)?.label;
  return (
    <Form title="Cambiar subcategoría" submitText="Guardar subcategoría" onClose={onClose} onSubmit={async () => {
      await setProductSubcategory(product, choice);
      onSaved();
    }}>
      <p className="font-bold break-words">{product.name}</p>
      <SubcategoryField value={choice} onChange={e => setChoice(e.target.value)}>
        <option value="">Automática · {detected || 'Sin clasificar'}</option>
        <option value="none">Excluir de ropa deportiva</option>
      </SubcategoryField>
      <p className="text-sm text-slate-600">Se aplica a todas las tallas y colores en Inventario y Ventas. Las categorías y la visibilidad en la tienda se mantienen.</p>
    </Form>
  );
}

export function StockForm({ row, onSaved, onClose }) {
  const [value, setValue] = useState(String(row.physical));
  return (
    <Form title="Ajustar existencias" submitText="Guardar cantidad" onClose={onClose} onSubmit={async () => {
      await adjustStock(row, Number(value));
      onSaved();
    }}>
      <div><p className="font-bold">{row.product.name}</p><p className="text-sm text-slate-600">{row.variant.name} · {row.variant.sku}</p></div>
      <label className={label}>Nueva cantidad física, incluidas las reservas
        <input type="number" inputMode="numeric" required step="1" min={row.reserved} className={field} value={value} onChange={e => setValue(e.target.value)} />
      </label>
      <p className="text-sm text-slate-600">Reservadas <b>{row.reserved}</b> · Libres al guardar <b>{value !== '' && Number(value) >= row.reserved ? Number(value) - row.reserved : '—'}</b></p>
      {row.product.active && <p className="text-sm rounded-xl p-3 bg-amber-50 text-amber-900">Esta cantidad también se usa en la tienda.</p>}
    </Form>
  );
}
