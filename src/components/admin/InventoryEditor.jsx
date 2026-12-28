import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ImagePlus, Star, X } from 'lucide-react';
import { minimumCatalogPrice } from '../../../functions/lib/catalogSafety.mjs';
import { formatCRC } from '../../utils/formatters';
import { sportswearType, sportswearTypes } from '../../utils/sportswear';
import { archivesVariants, loadInventoryItem, saveInventoryItem, inventoryEditError, reviewInventoryEdit } from '../../services/inventoryEditService';
import ProductPhotoField, { PhotoPreview } from './ProductPhotoField';
import InventoryVariants from './InventoryVariants';

const label = 'block text-sm font-semibold min-w-0 text-slate-700';
const field = 'block w-full min-w-0 mt-1 rounded-xl border border-slate-200 bg-white text-base sm:text-sm font-medium px-3 focus:ring-2 focus:ring-rose-500 outline-none';
const input = field + ' h-11';
const hint = 'text-xs leading-relaxed text-slate-600';
const button = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold disabled:opacity-50';
const primary = button + ' bg-rose-700 text-white hover:bg-rose-800';
const secondary = button + ' text-slate-600 hover:bg-slate-100';
const visibility = {
  hidden: ['Sin publicar', 'El modelo queda en Inventario y se puede vender por otros canales.'],
  unlisted: ['Solo con enlace', 'Quien tenga el enlace podrá ver el modelo en la tienda.'],
  published: ['Publicado', 'El modelo y sus variantes activas estarán visibles en el catálogo.'],
};

function ModelFields({ product, brands, categories, patch, hasReservations }) {
  const bind = key => ({ value: product[key], onChange: e => patch({ [key]: e.target.value }) });
  const ids = product.categoryIds;
  const minimum = minimumCatalogPrice({ ...product, categoryRefs: ids });
  const choices = [...categories, ...ids.filter(id => !categories.some(c => c.id === id))
    .map(id => ({ id, name: 'Categoría anterior · ' + id }))];
  const selected = choices.filter(c => ids.includes(c.id));
  const detected = sportswearType({ ...product, inventorySubcategory: '' }, categories);
  const autoLabel = sportswearTypes.find(t => t.id === detected)?.label;

  return <div className="space-y-4">
    <label className={label}>Nombre del modelo
      <input type="text" className={input} maxLength={300} required {...bind('name')}/>
    </label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={label}>Precio base (₡)
        <input type="number" className={input} inputMode="decimal" min={minimum} max="1000000000" step="0.01"
          placeholder="Sin precio" {...bind('basePrice')} value={product.basePrice === 0 ? '' : product.basePrice}/>
        <span className={hint + ' block font-normal mt-1'}>Mínimo {formatCRC(minimum)}. Se usa en las variantes sin precio propio.</span>
      </label>
      <label className={label}>Subcategoría de ropa deportiva
        <select className={input} {...bind('subcategory')}>
          <option value="">Automática · {autoLabel || 'Sin clasificar'}</option>
          <option value="none">Excluir de ropa deportiva</option>
          {sportswearTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}
        </select>
      </label>
    </div>
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1">
      <label className={label}>Visibilidad en la tienda
        <select className={input} {...bind('visibility')}>
          {Object.entries(visibility).map(([key, [text]]) => <option key={key} value={key} disabled={key === 'hidden' && hasReservations}>{text}</option>)}
        </select>
      </label>
      <p className={hint}>{visibility[product.visibility][1]}</p>
      {hasReservations && <p className={hint}>Con reservas pendientes podés usar Solo con enlace para retirar el modelo del catálogo.</p>}
    </div>
    <label className={label}>Marca
      <select className={input} {...bind('brandId')}>
        <option value="">Sin marca</option>
        {product.brandId && !brands.some(b => b.id === product.brandId) &&
          <option value={product.brandId}>Marca anterior</option>}
        {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </label>
    <details className="rounded-xl border border-slate-200">
      <summary className="p-3 font-semibold cursor-pointer text-sm text-slate-700">
        Categorías de la tienda
        <span className={hint + ' mt-1 block font-normal break-words'}>
          {selected.map(c => c.name).join(' · ') || 'Sin categoría'}
        </span>
      </summary>
      <div className="grid px-3 pb-2 sm:grid-cols-2 gap-x-3 max-h-56 overflow-y-auto">
        {!choices.length && <p className={hint}>Todavía no hay categorías.</p>}
        {choices.map(c => <label key={c.id} className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="size-5 shrink-0 accent-rose-700" checked={ids.includes(c.id)}
            onChange={e => patch({ categoryIds: e.target.checked ? [...ids, c.id] : ids.filter(id => id !== c.id) })}/>
          <span className="min-w-0 break-words">{c.name}</span>
        </label>)}
      </div>
    </details>
    <label className={label}>Descripción
      <textarea className={field + ' py-2'} maxLength={10000} rows={3} {...bind('description')}/>
    </label>
  </div>;
}

function Gallery({ images, max, onChange, preparing, onBusyChange }) {
  const [index, setIndex] = useState(0);
  const [reset, setReset] = useState(0);
  const select = i => {
    setIndex(i);
    setReset(n => n + 1);
  };
  function setPhoto(photo) {
    const next = [...images];
    if (photo) next[index] = photo;
    else {
      next.splice(index, 1);
      select(Math.max(0, Math.min(index, next.length - 1)));
    }
    onChange(next);
  }
  function makeCover() {
    onChange([images[index], ...images.filter((_, i) => i !== index)]);
    select(0);
  }

  return <div className="space-y-4">
    <div>
      <h3 className="font-bold">Fotos del modelo</h3>
      <p className={hint}>La primera es la principal. Las fotos nuevas se subirán al confirmar.</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {images.map((image, i) => <button key={i} type="button" disabled={preparing} aria-pressed={i === index}
        aria-label={i === 0 ? 'Foto principal' : 'Foto ' + (i + 1)} onClick={() => select(i)}
        className="relative size-16 overflow-hidden rounded-xl border-2 border-slate-200 aria-pressed:border-rose-600">
        <PhotoPreview value={image} alt="" className="size-full object-cover"/>
        {i === 0 && <span className="absolute bottom-0 left-0 bg-rose-700 p-1 rounded-tr-lg text-white"><Star size={12}/></span>}
      </button>)}
      {images.length > 0 && images.length < max && <button type="button" disabled={preparing} onClick={() => select(images.length)}
        className="size-16 rounded-xl border border-dashed border-rose-400 text-xs text-rose-700 font-semibold hover:bg-rose-50">
        <ImagePlus size={18} className="mx-auto mb-1"/>Agregar
      </button>}
    </div>
    <div className="rounded-2xl border border-slate-200 p-3">
      <ProductPhotoField key={reset} value={images[index] || null} onChange={setPhoto} onBusyChange={onBusyChange}
        label={index === images.length ? 'Nueva foto' : index === 0 ? 'Foto principal' : 'Foto ' + (index + 1)}/>
      {index > 0 && images[index] && <button type="button" disabled={preparing} className={button + ' mt-2 text-rose-800 bg-rose-50'}
        onClick={makeCover}><Star size={16}/>Usar como principal</button>}
    </div>
    <p className={hint}>Podés elegir hasta {max} fotos. Si quitás la principal, la siguiente ocupará su lugar.</p>
  </div>;
}

function Review({ draft, original, changes }) {
  const { product } = draft;
  const publishing = product.visibility !== original.product.visibility;
  const visible = product.visibility !== 'hidden';
  return <section className="space-y-4" aria-labelledby="inventory-review-title">
    <h3 id="inventory-review-title" className="text-lg font-bold">Revisá los cambios</h3>
    <div className="flex items-center gap-3">
      <PhotoPreview value={product.images[0]}/>
      <div className="min-w-0">
        <p className="font-bold break-words">{product.name}</p>
        <p className={hint}>{visibility[product.visibility][0]}</p>
      </div>
    </div>
    <p className={'rounded-xl p-3 text-sm ' + (visible ? 'bg-amber-50 text-amber-900' : 'bg-slate-100 text-slate-700')}>
      {publishing ? visibility[product.visibility][1] : visible
        ? 'La ficha está visible en la tienda. Los cambios se aplicarán al confirmar.'
        : 'El modelo seguirá sin publicar.'}
    </p>
    <ul className="list-disc space-y-2 pl-5 text-sm break-words marker:text-rose-600">
      {changes.map((change, i) => <li key={i}>{change}</li>)}
    </ul>
    {draft.variants !== original.variants && <p className={hint}>
      Cambiar existencias, costos o variantes puede impedir anular una compra anterior. Las ventas registradas se conservan.
    </p>}
  </section>;
}

function EditForm({ original, categories, brands, focusVariantId, onSaved, onClose, setSaving, saving }) {
  const [draft, setDraft] = useState(original);
  const [tab, setTab] = useState(focusVariantId ? 'variants' : 'model');
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [variantBusy, setVariantBusy] = useState(false);
  const lock = useRef(false);
  const pin = useRef(null);
  const [pinReady, setPinReady] = useState(false);
  const needsPin = !!review && archivesVariants(original, draft);
  const body = useRef(null);
  const positions = useRef({});
  const preparing = photoBusy || variantBusy;
  const tabs = [['model', 'Modelo'], ['variants', 'Variantes'], ['photos', 'Fotos']];
  useLayoutEffect(() => {
    body.current.scrollTop = review ? 0 : positions.current[tab] || 0;
    if (review) body.current.focus({ preventScroll: true });
  }, [review, tab]);

  function switchTab(next) {
    positions.current[tab] = body.current.scrollTop;
    setTab(next);
  }

  function update(key, value) {
    setError('');
    setDraft(prev => ({ ...prev, [key]: key === 'product' ? { ...prev.product, ...value } : value }));
  }

  function preview() {
    if (preparing || review || lock.current) return;
    try {
      const changes = reviewInventoryEdit(original, draft, { categories, brands });
      if (!changes.length) return setError('Todavía no hay cambios para guardar.');
      setError('');
      positions.current[tab] = body.current.scrollTop;
      setPinReady(false);
      setReview(changes);
    } catch (err) {
      setError(inventoryEditError(err));
    }
  }

  async function confirm() {
    if (!review || preparing || lock.current || (needsPin && !pinReady)) return;
    const code = pin.current?.value;
    if (needsPin) {
      pin.current.value = '';
      setPinReady(false);
    }
    lock.current = true;
    setError('');
    setSaving(true);
    try {
      onSaved(await saveInventoryItem(original, draft, code));
    } catch (err) {
      setError(inventoryEditError(err));
      lock.current = false;
      setSaving(false);
    }
  }

  return <>
    {!review && <nav className="shrink-0 grid grid-cols-3 px-3 border-b border-slate-200" aria-label="Editar inventario">
      {tabs.map(([key, name]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => switchTab(key)}
        className="min-h-11 text-sm font-bold text-slate-600 border-b-2 border-transparent aria-pressed:border-rose-600 aria-pressed:text-rose-700">
        {name}
      </button>)}
    </nav>}
    <div ref={body} data-inventory-scroll="" tabIndex={-1} aria-labelledby={review ? 'inventory-review-title' : undefined}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 outline-none">
      <div hidden={!!review}>
        <div hidden={tab !== 'model'}>
          <ModelFields product={draft.product} brands={brands} categories={categories}
            hasReservations={original.product.visibility !== 'hidden' && original.variants.some(v => v.reservedStock > 0)}
            patch={patch => update('product', patch)}/>
        </div>
        <div hidden={tab !== 'variants'}>
          <InventoryVariants product={draft.product} variants={draft.variants} originalVariants={original.variants}
            categories={categories} focusVariantId={focusVariantId} onChange={variants => update('variants', variants)}
            onBusyChange={setVariantBusy}/>
          <p className={hint + ' mt-4'}>
            Las unidades reservadas se mantienen para sus pedidos. Editar variantes, costos o existencias puede impedir anular una compra anterior.
          </p>
        </div>
        <div hidden={tab !== 'photos'}>
          <Gallery images={draft.product.images} max={Math.max(12, original.product.images.length)}
            preparing={photoBusy} onBusyChange={setPhotoBusy} onChange={images => update('product', { images })}/>
        </div>
      </div>
      {review && <Review draft={draft} original={original} changes={review}/>}
    </div>
    <div className="shrink-0 border-t border-slate-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {needsPin && <label className={label + ' mb-2'}>Contraseña para archivar variantes
        <input ref={pin} className={input + ' tracking-widest'} type="password" inputMode="numeric" autoComplete="off"
          pattern="[0-9]{4}" maxLength={4} placeholder="4 dígitos" readOnly={saving}
          onChange={e => { setPinReady(/^[0-9]{4}$/.test(e.target.value)); setError(''); }}/>
      </label>}
      {error && <p className="mb-2 text-sm text-red-800 break-words" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-1">
        {review ? <>
          <button type="button" className={secondary} disabled={saving} onClick={() => { setError(''); setReview(null); }}>
            <ArrowLeft size={16}/>Editar
          </button>
          <button key="confirm" type="button" className={primary} disabled={saving || (needsPin && !pinReady)} onClick={confirm}>
            <Check size={16}/>{saving ? 'Guardando…' : 'Confirmar cambios'}
          </button>
        </> : <>
          <button type="button" className={secondary} onClick={onClose}>Cancelar</button>
          <button type="button" className={primary} disabled={preparing} onClick={preview}>
            {preparing ? 'Preparando foto…' : 'Revisar cambios'}
          </button>
        </>}
      </div>
    </div>
  </>;
}

function Editor({ productId, focusVariantId, categories, brands, onClose, onSaved }) {
  const dialog = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [original, setOriginal] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let current = true;
    loadInventoryItem(productId).then(item => { if (current) setOriginal(item); })
      .catch(err => { if (current) setError(inventoryEditError(err)); });
    return () => { current = false; };
  }, [productId, attempt]);

  return <dialog ref={dialog} aria-labelledby="inventory-editor-title" onCancel={e => { e.preventDefault(); if (!saving) onClose(); }}
    className="m-auto w-screen max-w-2xl h-dvh max-h-dvh sm:h-[min(49rem,92dvh)] sm:rounded-3xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/40">
    <div className="flex flex-col h-full">
      <header className="flex shrink-0 gap-3 items-center justify-between px-4 py-3 border-b border-slate-200">
        <div className="min-w-0">
          <h2 id="inventory-editor-title" className="font-black text-lg">Editar inventario</h2>
          {original && <p className="text-sm text-slate-600 truncate">{original.product.name}</p>}
        </div>
        <button type="button" disabled={saving} onClick={onClose} aria-label="Cerrar editor" className="p-3 text-slate-600 rounded-full hover:bg-slate-100">
          <X size={20}/>
        </button>
      </header>
      {original ? <EditForm {...{ original, categories, brands, focusVariantId, onSaved, onClose, setSaving, saving }}/>
        : error ? <div className="p-4 space-y-4">
          <p role="alert" className="text-sm text-red-800">{error}</p>
          <button type="button" className={primary} onClick={() => { setError(''); setAttempt(n => n + 1); }}>Reintentar</button>
        </div> : <p className="p-4 text-sm text-slate-600" role="status">Cargando modelo y variantes…</p>}
    </div>
  </dialog>;
}

// Cada modelo debe abrir una ficha nueva aunque el cambio ocurra durante la carga.
export default function InventoryEditor(props) {
  return <Editor key={props.productId} {...props}/>;
}
