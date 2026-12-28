import { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { buildLeggingDraft, validateAdjustment } from '../../utils/inventory';
import { sportswearTypes } from '../../utils/sportswear';
import { formatCRC } from '../../utils/formatters';
import { adjustStock, chatDraftRefs, saveChatDraft } from '../../services/inventoryService';
import ProductPhotoField, { PhotoPreview } from './ProductPhotoField';

const field = 'block w-full mt-1 min-w-0 rounded-xl border border-slate-200 bg-white h-11 px-3 text-base text-slate-900 focus:ring-2 focus:ring-rose-500';
const label = 'text-sm font-semibold min-w-0 text-slate-700';
const button = 'inline-flex items-center justify-center gap-2 text-sm font-bold min-h-11 rounded-xl px-3 disabled:opacity-60';
const primary = button + ' bg-rose-600 text-white hover:bg-rose-700';

export default function ChatStock({ plan, onCancel, onSaved, onBusyChange }) {
  const isDraft = plan.intent === 'draft';
  const kind = isDraft ? 'borrador' : 'ajuste';
  const row = plan.row;
  const [refs] = useState(() => isDraft ? chatDraftRefs() : null);
  const [fields, setFields] = useState(() => ({
    name: plan.name ?? '', size: plan.size ?? '', color: plan.color ?? '', stock: plan.stock ?? '',
    price: plan.price ?? '', subcategory: plan.subcategory ?? '', adjustment: plan.adjustment ?? '',
    quantity: plan.items?.[0]?.quantity ?? '',
  }));
  const [review, setReview] = useState(null);
  const [image, setImage] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const bind = name => ({
    value: fields[name], onChange: e => { setError(''); setFields({ ...fields, [name]: e.target.value }); },
  });
  const next = fields.quantity === '' ? null : (fields.adjustment === 'set' ? Number(fields.quantity)
    : row?.physical + Number(fields.quantity) * (fields.adjustment === 'add' ? 1 : -1));
  const variant = row && (row.variant.name || Object.values(row.variant.attributes || {}).join(' / ') || row.variant.sku || 'Única');

  function prepare(e) {
    e.preventDefault();
    if (preparing || busy.current) return;
    setError('');
    try {
      if (isDraft) {
        const data = { name: fields.name, image, price: fields.price, subcategory: fields.subcategory,
          variants: [{ color: fields.color, size: fields.size, stock: fields.stock }] };
        const { product, variants } = buildLeggingDraft({ ...data, image: typeof image === 'string' ? image : '' });
        setReview({ data, product, variant: variants[0] });
      } else {
        if (!['set', 'add', 'remove'].includes(fields.adjustment) || !Number.isInteger(Number(fields.quantity))
          || fields.quantity === '' || Number(fields.quantity) < 0 || next === row.physical) throw new Error('Revisá la cantidad del ajuste.');
        validateAdjustment(row, row.product, row.variant, next);
        setReview({ next });
      }
    } catch (err) { setError(err.message); }
  }

  async function save() {
    if (busy.current || !review) return;
    busy.current = true;
    setSaving(true);
    onBusyChange(true);
    setError('');
    try {
      if (isDraft) await saveChatDraft(refs, review.data);
      else await adjustStock(row, review.next);
      onSaved(isDraft ? { name: review.product.name } : { name: row.product.name, variant, stock: review.next });
    } catch (err) {
      setError(err.code ? 'No pudimos verificar el cambio. Revisá Inventario antes de volver a intentar.' : err.message);
      busy.current = false;
      setSaving(false);
    } finally { onBusyChange(false); }
  }

  return <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 text-sm">
    <h2 className="font-bold text-lg">{review ? 'Revisar ' + kind : isDraft ? 'Prenda sin publicar' : 'Ajuste de inventario'}</h2>
    {!isDraft && <p className="break-words font-semibold">{row.product.name} · {variant} {row.variant.sku && ' · ' + row.variant.sku}</p>}
    {!review && <form onSubmit={prepare} className="grid grid-cols-2 gap-3">
      {isDraft ? <>
        <label className={label + ' col-span-2'}>Modelo<input className={field} required maxLength={120} {...bind('name')}/></label>
        <label className={label + ' col-span-2'}>Subcategoría
          <select className={field} required {...bind('subcategory')}><option value="">Elegí una prenda</option>
            {sportswearTypes.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label className={label}>Color<input className={field} required maxLength={60} {...bind('color')}/></label>
        <label className={label}>Talla<input className={field} required maxLength={24} {...bind('size')}/></label>
        <label className={label}>Existencias<input className={field} type="number" min="0" max="9999" step="1" required inputMode="numeric" {...bind('stock')}/></label>
        <label className={label}>Precio (₡)<input className={field} type="number" min="1000" step="1" max="1000000000" placeholder="Opcional" inputMode="numeric" {...bind('price')}/></label>
        <p className="col-span-2 text-slate-600">Si vas a registrar estas unidades como compra, poné 0 para evitar contarlas dos veces.</p>
        <div className="col-span-2 min-w-0">
          <ProductPhotoField label="Foto de la prenda (opcional)" value={image} onChange={setImage} onBusyChange={setPreparing}/>
        </div>
      </> : <>
        <label className={label}>Operación
          <select className={field} required {...bind('adjustment')}><option value="">Elegí</option>
            <option value="set">Dejar en</option><option value="add">Sumar</option><option value="remove">Restar</option>
          </select>
        </label>
        <label className={label}>Cantidad física<input className={field} type="number" required inputMode="numeric"
          min={fields.adjustment === 'set' ? row.reserved : 1} max="9999" step="1" {...bind('quantity')}/></label>
        <p className="col-span-2 text-slate-600">Actualmente hay {row.physical} unidades físicas, de las cuales {row.reserved} están reservadas.</p>
      </>}
      <div className="col-span-2 flex justify-end gap-2">
        <button className={button} type="button" onClick={onCancel}>Cancelar</button>
        <button className={primary} disabled={preparing}>Revisar {kind}</button>
      </div>
    </form>}
    {review && <>
      <div className="rounded-xl bg-slate-50 p-3 space-y-2">
        {isDraft ? <>
          {review.data.image && <PhotoPreview value={review.data.image} alt={'Foto de ' + review.product.name} className="max-w-full h-32 rounded-xl object-contain"/>}
          <p className="font-bold break-words">{review.product.name} · {review.variant.name}</p>
          <p>{sportswearTypes.find(t => t.id === fields.subcategory)?.label} · {review.variant.stock} unidades · {fields.price === '' ? 'Sin precio' : formatCRC(review.product.basePrice)}</p>
          <p>Se creará como borrador. La prenda seguirá oculta en la tienda.</p>
        </> : <>
          <p className="font-bold">Existencias físicas {row.physical} → {review.next}</p>
          <p>Reservadas {row.reserved} · Libres {row.free} → {review.next - row.reserved}</p>
          <p>Es una corrección de cantidades. No genera una compra ni una venta.{row.product.active && ' Modifica las existencias de la tienda.'}</p>
        </>}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} disabled={saving} onClick={onCancel}>Cancelar</button>
        <button type="button" className={button} disabled={saving} onClick={() => { setReview(null); setError(''); }}>Editar</button>
        <button type="button" className={primary} disabled={saving} onClick={save} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}>
          <Check size={16}/>{saving ? 'Guardando…' : 'Confirmar ' + kind}
        </button>
      </div>
    </>}
    {error && <p role="alert" className="font-semibold text-red-700">{error}</p>}
  </section>;
}
