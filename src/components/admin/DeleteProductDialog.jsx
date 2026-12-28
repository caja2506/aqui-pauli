import { useEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { loadInventoryItem, deleteInventoryItem, inventoryEditError } from '../../services/inventoryEditService';
import { PhotoPreview } from './ProductPhotoField';

const validPin = value => /^[0-9]{4}$/.test(value);
const quantity = n => n.toLocaleString('es-CR') + (n === 1 ? ' unidad' : ' unidades');
const button = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold disabled:opacity-50';

// El modelo incluye variantes archivadas y tallas fuera de los filtros de la lista.
function deletionSummary(item, variantId) {
  const variant = variantId != null && item.variants.find(v => v.id === variantId);
  if (variantId != null && (!variant || variant.archived)) {
    return { blocked: 'La variante ya no está disponible. Volvé a abrir la lista de productos.' };
  }
  const rows = variant ? [variant] : item.variants;
  let stock = 0;
  let reserved = 0;
  for (const row of rows) {
    if (![row.stock, row.reservedStock].every(n => Number.isSafeInteger(n) && n >= 0)) {
      return { variant, blocked: 'Revisá las cantidades en Inventario antes de eliminar.' };
    }
    if (row.supplyType !== 'bajo_pedido') stock += row.stock;
    reserved += row.reservedStock;
  }
  let blocked = '';
  if (reserved) blocked = 'Hay ' + quantity(reserved) + (reserved === 1 ? ' reservada.' : ' reservadas.') +
    ' Resolvé los pedidos pendientes antes de eliminar.';
  else if (variant && variant.stock) blocked = 'Para eliminar esta variante, primero debe quedar sin existencias.';
  return { variant, stock, blocked };
}

function Confirmation({ productId, variantId, onClose, onDeleted }) {
  const dialog = useRef(null);
  const pin = useRef(null);
  const busy = useRef(false);
  const [original, setOriginal] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const action = variantId != null ? 'Eliminar variante' : 'Eliminar producto';
  const { variant, blocked, stock } = original ? deletionSummary(original, variantId) : {};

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

  function cancel() {
    if (!busy.current) onClose();
  }

  async function confirm() {
    const value = pin.current?.value;
    if (!original || blocked || busy.current || !validPin(value)) return;
    busy.current = true;
    setSaving(true);
    setError('');
    pin.current.value = '';
    setReady(false);
    try {
      onDeleted(await deleteInventoryItem(original, value, variantId));
    } catch (err) {
      busy.current = false;
      setSaving(false);
      setError(inventoryEditError(err));
      pin.current?.focus();
    }
  }

  return <dialog ref={dialog} aria-labelledby="delete-product-title" onCancel={e => { e.preventDefault(); cancel(); }}
    className="m-auto w-[calc(100%-1.5rem)] max-w-md max-h-[94dvh] rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/40">
    <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2">
      <h2 id="delete-product-title" className="font-black text-lg">{action}</h2>
      <button type="button" aria-label="Cerrar" className="p-3 rounded-full text-slate-600 hover:bg-slate-100" disabled={saving} onClick={cancel}>
        <X size={19}/>
      </button>
    </header>
    <div className="p-4 space-y-3 text-sm text-slate-700">
      {original ? <>
        <div className="flex items-center gap-3">
          <PhotoPreview value={variant?.imageUrl || original.product.images?.[0]} alt=""
            className="size-14 shrink-0 rounded-xl border border-slate-200 object-cover"/>
          <div className="min-w-0 break-words">
            <p className="font-bold text-base text-slate-900">{original.product.name}</p>
            {variant && <p>{variant.name || 'Única'}{variant.sku && ' · SKU ' + variant.sku}</p>}
            {stock != null && <p>Existencias físicas · {quantity(stock)}</p>}
          </div>
        </div>
        {variantId == null && <p>Se retirará de Inventario y de la tienda con todas sus tallas y colores.
          Conserva su historial. Podés recuperarlo sin publicar desde Inventario → Eliminados.</p>}
        {variant && <p>Esta variante se archivará y conservará su historial. Podés restaurarla desde Inventario.</p>}
        {blocked ? <p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-900">{blocked}</p> : <>
          {variantId == null && stock > 0 && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">
            Las existencias quedarán guardadas, pero dejarán de contar en los totales de Inventario.
          </p>}
          <p className="text-xs text-slate-600">Para anular una compra asociada, primero tendrás que restaurar {variant ? 'la variante' : 'el producto'}.</p>
          <label className="block font-semibold">Contraseña de 4 dígitos
            <input ref={pin} type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" maxLength={4}
              readOnly={saving} onChange={e => { setReady(validPin(e.target.value)); setError(''); }}
              className="block w-full h-12 mt-1 rounded-xl border border-slate-300 text-center text-xl tracking-[0.4em] outline-none focus:ring-2 focus:ring-rose-600"/>
          </label>
        </>}
      </> : !error && <p role="status">Revisando existencias y reservas…</p>}
      {error && <p className="text-red-800 break-words" role="alert">{error}</p>}
    </div>
    <footer className="flex flex-wrap justify-between gap-2 px-4 pb-4">
      <button type="button" className={button + ' text-slate-700 hover:bg-slate-100'} disabled={saving} onClick={cancel}>Cancelar</button>
      {!original && error && <button type="button" className={button + ' bg-rose-700 text-white'}
        onClick={() => { setError(''); setAttempt(n => n + 1); }}>Reintentar</button>}
      {original && <button type="button" disabled={saving || !!blocked || !ready} onClick={confirm}
        className={button + ' bg-red-700 text-white hover:bg-red-800'}>
        <Trash2 size={16}/>{saving ? 'Eliminando…' : action}
      </button>}
    </footer>
  </dialog>;
}

export default function DeleteProductDialog(props) {
  return <Confirmation key={JSON.stringify([props.productId, props.variantId])} {...props}/>;
}
