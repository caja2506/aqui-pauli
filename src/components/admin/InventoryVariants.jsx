import { useEffect, useId, useRef, useState } from 'react';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from 'lucide-react';
import { isFullPerfume, minimumCatalogPrice } from '../../../functions/lib/catalogSafety.mjs';
import { isSaleDecant } from '../../../functions/lib/decantSale.mjs';
import { COMMERCIAL_STATUS_LABELS, humanizeStatus } from '../../utils/constants';
import { formatCRC } from '../../utils/formatters';
import { sportswearType } from '../../utils/sportswear';
import ProductPhotoField, { PhotoPreview } from './ProductPhotoField';

const field = 'mt-1 block w-full min-w-0 h-11 rounded-xl border border-slate-200 bg-white px-2.5 text-base font-normal text-slate-900 outline-none focus:ring-2 focus:ring-rose-500 disabled:bg-slate-100 disabled:text-slate-600';
const label = 'min-w-0 text-sm font-semibold text-slate-700';
const button = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-bold disabled:opacity-40';
const note = 'text-xs leading-relaxed text-slate-600';
const empty = value => value == null || value === '';

// La tienda ya usa “Color / Talla” como nombre. Las variantes anteriores también
// admiten presentaciones libres, por ejemplo tamaños en ml.
function VariantName({ variant, garment, update }) {
  const { name, reservedStock } = variant;
  const separator = name.lastIndexOf(' / ');
  const [split, setSplit] = useState(() => separator !== -1 || (!name && garment));
  const color = separator === -1 ? name : name.slice(0, separator);
  const size = separator === -1 ? '' : name.slice(separator + 3);
  const locked = reservedStock > 0;
  return <div>
    {split ? <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3">
      <label className={label}>Color
        <input className={field} disabled={locked} required placeholder="Negro" maxLength={100} value={color}
          onChange={e => update({ name: e.target.value + ' / ' + size })}/>
      </label>
      <label className={label}>Talla
        <input className={field} disabled={locked} required placeholder="M" maxLength={40} value={size}
          onChange={e => update({ name: color + ' / ' + e.target.value.toUpperCase() })}/>
      </label>
    </div> : <label className={label}>Nombre de variante
      <input className={field} disabled={locked} required placeholder="Ej. Negro / M" value={name} maxLength={200}
        onChange={e => update({ name: e.target.value })}/>
    </label>}
    {!locked && <button type="button" className={button + ' text-rose-700 -ml-2'} onClick={() => setSplit(!split)}>
      {split ? 'Usar nombre libre' : 'Separar color y talla'}
    </button>}
  </div>;
}

function VariantFields({ variant, original, update, product, garment, onBusyChange }) {
  const locked = variant.reservedStock > 0;
  const ownStock = variant.supplyType === 'stock_propio';
  const allowOrder = !isFullPerfume(product) && !isSaleDecant(product);
  const bind = key => ({ value: variant[key] ?? '', onChange: e => update({ [key]: e.target.value }) });
  const free = Number(variant.stock) - variant.reservedStock;
  const validStock = !empty(variant.stock) && Number.isSafeInteger(free) && free >= 0 && Number(variant.stock) <= 999999999;
  const changedCost = Number(variant.cost) !== Number(original?.cost ?? 0);
  return <div className="space-y-3">
    <VariantName variant={variant} garment={garment} update={update}/>
    <label className={label + ' block'}>SKU
      <input className={field} maxLength={128} {...bind('sku')} disabled={locked}
        placeholder={variant.id ? 'Código de la variante' : 'Se genera si lo dejás vacío'}/>
    </label>
    {locked && <p className={note}>Hay unidades reservadas. El nombre, el SKU y la disponibilidad en la web quedan protegidos.</p>}
    <div className="grid grid-cols-2 gap-3">
      <label className={label}>Precio de venta (₡)
        <input className={field} type="number" inputMode="decimal" min={minimumCatalogPrice(product)} max="1000000000" step="0.01"
          placeholder={Number(product.basePrice) > 0 ? formatCRC(product.basePrice) : 'Precio base'} {...bind('price')}/>
      </label>
      <label className={label}>Costo privado (₡)
        <input className={field} type="number" inputMode="decimal" min="0.0001" max="1000000000" step="0.0001"
          required={!empty(original?.cost)} placeholder="Por unidad" {...bind('cost')}/>
      </label>
    </div>
    <p className={note}>Sin precio propio, se usa el precio base del modelo.</p>
    {changedCost && <p className="text-xs leading-relaxed text-amber-800">
      {empty(variant.cost) ? 'Indicá un costo para reemplazar el anterior.' : 'El costo se usará en adelante. Las ventas anteriores conservan su costo.'}
    </p>}
    {ownStock && <div className="grid grid-cols-2 items-end gap-3">
      <label className={label}>Existencias físicas
        <input required className={field} type="number" inputMode="numeric" min={variant.reservedStock} max="999999999"
          step="1" aria-invalid={!validStock} {...bind('stock')}/>
      </label>
      <div className="rounded-xl bg-slate-50 px-2 py-1 text-xs text-slate-600">
        <p>Reservadas · {variant.reservedStock}</p>
        <p className={'mt-1 font-bold ' + (validStock ? 'text-emerald-800' : 'text-red-700')}>{validStock ? 'Libres · ' + free : 'Revisá la cantidad'}</p>
      </div>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={label}>Abastecimiento
        <select className={field} {...bind('supplyType')} disabled={locked || (!allowOrder && ownStock)}>
          <option value="stock_propio">Stock propio</option>
          {(allowOrder || !ownStock) && <option value="bajo_pedido" disabled={!allowOrder || Number(variant.stock) > 0 || original?.stock > 0}>Bajo pedido</option>}
        </select>
      </label>
      <label className={label}>Estado comercial
        <select className={field} {...bind('commercialStatus')} disabled={locked}>
          {!Object.hasOwn(COMMERCIAL_STATUS_LABELS, variant.commercialStatus) &&
            <option value={variant.commercialStatus} disabled>{humanizeStatus(variant.commercialStatus) || 'Sin estado'}</option>}
          {Object.entries(COMMERCIAL_STATUS_LABELS).map(([id, text]) =>
            (id !== 'bajo_pedido' || allowOrder || variant.commercialStatus === id) &&
            <option key={id} value={id} disabled={!allowOrder && id === 'bajo_pedido'}>{text}</option>)}
        </select>
      </label>
    </div>
    <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-700">
      <input className="size-5 shrink-0 accent-rose-600" type="checkbox" checked={variant.active} disabled={locked}
        onChange={e => update({ active: e.target.checked })}/>
      {product.visibility === 'hidden' ? 'Mostrar cuando se publique el modelo' : 'Mostrar esta variante en la tienda'}
    </label>
    <ProductPhotoField label="Foto de la variante" value={variant.imageUrl} onChange={imageUrl => update({ imageUrl: imageUrl || '' })}
      onBusyChange={onBusyChange}/>
  </div>;
}

export default function InventoryVariants({ product, variants, originalVariants = [], onChange, focusVariantId, categories, onBusyChange }) {
  const [open, setOpen] = useState(() => focusVariantId ? variants.findIndex(v => v.id === focusVariantId) : -1);
  const [busy, setBusy] = useState(false);
  const prefix = useId();
  const serial = useRef(0);
  const selected = useRef(null);
  const originals = new Map(originalVariants.map(v => [v.id, v]));
  const catalog = { ...product, inventorySubcategory: product.subcategory, categoryRefs: product.categoryIds };
  const garment = Boolean(sportswearType(catalog, categories));
  useEffect(() => {
    if (open < 0) return;
    selected.current?.focus?.({ preventScroll: true });
    // Desplazar solo el cuerpo. En celulares scrollIntoView también mueve el diálogo y oculta las pestañas.
    const body = selected.current?.closest('[data-inventory-scroll]');
    if (body) body.scrollTop += selected.current.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
  }, [open]);

  function add() {
    const key = prefix + '-' + ++serial.current;
    onChange([...variants, {
      id: null, key, name: '', sku: '', price: null, cost: null, stock: 0, reservedStock: 0, imageUrl: '',
      active: true, archived: false, supplyType: 'stock_propio', commercialStatus: 'disponible',
    }]);
    setOpen(variants.length);
  }
  function move(index, to) {
    const next = [...variants];
    next.splice(to, 0, ...next.splice(index, 1));
    onChange(next);
    setOpen(to);
  }
  return <section className="min-w-0 space-y-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-bold text-slate-900">Tallas y variantes</h3>
      <button type="button" className={button + ' bg-rose-50 text-rose-800'} disabled={busy || variants.length >= 150} onClick={add}>
        <Plus size={17}/>Agregar
      </button>
    </div>
    {!variants.length && <p className={note}>Agregá una talla, color o presentación para controlar sus existencias.</p>}
    {variants.map((v, index) => {
      const expanded = index === open;
      const original = originals.get(v.id);
      const noStock = v.stock !== '' && Number(v.stock) === 0 && !v.reservedStock && !original?.stock && !original?.reservedStock;
      const edited = expanded && original && (
        ['name', 'sku', 'imageUrl', 'commercialStatus', 'supplyType'].some(k => v[k] !== original[k]) ||
        ['price', 'cost'].some(k => empty(v[k]) !== empty(original[k]) || Number(v[k]) !== Number(original[k]))
      );
      const update = patch => onChange(variants.map((item, i) => i === index ? { ...item, ...patch } : item));
      const name = v.name || v.sku || 'Nueva variante';
      const price = Number(empty(v.price) ? product.basePrice : v.price);
      const quantity = empty(v.stock) ? 'Revisá la cantidad' : Number(v.stock) === 1 ? '1 unidad' : v.stock + ' unidades';
      const state = v.archived ? 'Archivada' + (Number(v.stock) > 0 ? ' · ' + quantity : '')
        : (v.active ? '' : 'Inactiva en la web · ') + (v.supplyType === 'bajo_pedido' ? 'Bajo pedido' : quantity);
      return <div key={v.id || v.key} className={'rounded-2xl border bg-white ' + (expanded ? 'border-rose-300' : 'border-slate-200')}>
        <button ref={expanded ? selected : null} type="button" disabled={busy} aria-expanded={expanded}
          onClick={() => setOpen(expanded ? -1 : index)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-rose-50">
          {!expanded && v.imageUrl && <PhotoPreview value={v.imageUrl} alt="" className="size-10 shrink-0 rounded-lg object-cover"/>}
          <span className="min-w-0 flex-1 break-words">
            <span className="block text-sm font-bold text-slate-900"><span className="text-slate-500">{index + 1}. </span>{name}</span>
            <span className={note}>{state} · {price > 0 ? formatCRC(price) : 'Sin precio'}{!v.id && ' · Nueva'}</span>
          </span>
          <ChevronDown size={17} className={'shrink-0 text-slate-500 ' + (expanded ? 'rotate-180' : '')}/>
        </button>
        {expanded && <div className="space-y-3 border-t border-slate-100 p-3">
          {v.archived && Number(v.stock) > 0 && <p className="text-sm text-amber-800">
            Hay existencias en esta variante archivada. Restaurala para volver a venderla.
          </p>}
          {!v.archived && <VariantFields product={catalog} garment={garment} variant={v} original={original} update={update}
            onBusyChange={value => { setBusy(value); onBusyChange?.(value); }}/>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1">
              {[[-1, ArrowUp, 'Subir'], [1, ArrowDown, 'Bajar']].map(([by, Icon, text]) =>
                <button key={text} type="button" className={button + ' min-w-11 border border-slate-200 text-slate-700'}
                  disabled={busy || !variants[index + by]} onClick={() => move(index, index + by)} aria-label={text + ' ' + name}>
                  <Icon size={16}/><span className="max-sm:sr-only">{text}</span>
                </button>)}
            </div>
            {!v.id ? <button type="button" disabled={busy} className={button + ' text-red-700'} onClick={() => {
              onChange(variants.filter((_, i) => index !== i));
              setOpen(-1);
            }}><Trash2 size={16}/>Quitar</button> : v.archived ?
              <button type="button" disabled={busy} className={button + ' text-rose-700'} onClick={() => update({ archived: false, active: true })}>
                <ArchiveRestore size={16}/>Restaurar
              </button> :
              <button type="button" disabled={busy || !noStock || edited} className={button + ' text-slate-700'} onClick={() => update({ archived: true, active: false })}>
                <Archive size={16}/>Archivar
              </button>}
          </div>
          {v.id && !v.archived && (!noStock || edited) && <p className={note}>{!noStock
            ? 'Para archivar, la variante debe estar guardada sin existencias ni reservas.'
            : 'Guardá o deshacé los cambios de esta variante antes de archivarla.'}</p>}
        </div>}
      </div>;
    })}
  </section>;
}
