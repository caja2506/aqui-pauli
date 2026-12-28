import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { Camera, Link2, Trash2 } from 'lucide-react';
import { prepareProductPhoto } from '../../utils/productPhoto';

const link = 'inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-rose-700 disabled:opacity-50';

export function PhotoPreview({ value, alt = 'Vista previa de la foto', className = 'size-20 shrink-0 rounded-xl border border-slate-200 object-contain bg-white' }) {
  const [broken, setBroken] = useState(null);
  const attach = useCallback(node => {
    if (!node || !(value instanceof Blob)) return;
    const url = URL.createObjectURL(value);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [value]);
  if (!value) return null;
  const src = typeof value === 'string' ? value.trim() : undefined;
  if (value === broken || (src != null && !/^https?:\/\//i.test(src))) {
    return <span className="text-xs text-slate-500" role="status">Vista previa no disponible</span>;
  }
  return <img ref={attach} src={src} alt={alt} className={className} referrerPolicy="no-referrer" onError={() => setBroken(value)}/>;
}

export default function ProductPhotoField({ value, onChange, disabled = false, onBusyChange, allowUrl = true, label = 'Foto del producto' }) {
  const id = useId();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [editingUrl, setEditingUrl] = useState(false);
  const [typing, setTyping] = useState(false);
  const pending = useRef(null);
  // El resto del formulario puede cambiar mientras se reduce una imagen grande.
  const callbacks = useRef(null);
  useLayoutEffect(() => { callbacks.current = { onChange, onBusyChange }; }, [onChange, onBusyChange]);
  useLayoutEffect(() => () => {
    if (pending.current) {
      pending.current.abort();
      callbacks.current.onBusyChange?.(false);
    }
  }, []);

  async function choose(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const controller = new AbortController();
    if (pending.current) pending.current.abort();
    else onBusyChange?.(true);
    pending.current = controller;
    setError('');
    setProcessing(true);
    try {
      const photo = await prepareProductPhoto(file, controller.signal);
      if (!controller.signal.aborted) {
        setTyping(false);
        setEditingUrl(false);
        callbacks.current.onChange(photo);
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || 'No se pudo preparar la foto. Elegí otra.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setProcessing(false);
        callbacks.current.onBusyChange?.(false);
      }
    }
  }

  return <fieldset disabled={disabled} className="min-w-0">
    <legend className="mb-1 text-sm font-semibold text-slate-700">{label}</legend>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {!typing && <PhotoPreview value={value}/>}
      <div className="min-w-0 flex-1">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-rose-50 px-3 text-sm font-bold text-rose-800 hover:bg-rose-100 focus-within:ring-2 focus-within:ring-rose-500 has-disabled:opacity-60">
          <Camera size={18} aria-hidden="true"/>{value ? 'Cambiar foto' : 'Elegir foto'}
          <input className="sr-only" type="file" accept="image/*" onChange={choose} aria-describedby={id}/>
        </label>
        <div className="flex flex-wrap gap-x-4">
          {allowUrl && !editingUrl && <button className={link} type="button" disabled={processing} onClick={() => setEditingUrl(true)}>
            <Link2 size={15} aria-hidden="true"/>{typeof value === 'string' && value ? 'Editar enlace' : 'Pegar enlace'}
          </button>}
          {value && <button type="button" className={link} disabled={processing} onClick={() => {
            setError(''); setTyping(false); setEditingUrl(false); onChange(null);
          }}><Trash2 size={15} aria-hidden="true"/>Quitar foto</button>}
        </div>
      </div>
    </div>
    {allowUrl && editingUrl && <label className="block text-sm font-semibold text-slate-700">Enlace de foto
      <input type="url" inputMode="url" pattern="https://.+" title="Usá un enlace que empiece con https://" placeholder="https://…"
        className="mt-1 h-11 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-base font-normal outline-none focus:ring-2 focus:ring-rose-500"
        autoFocus readOnly={processing} value={typeof value === 'string' ? value : ''}
        onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
        onChange={e => { setError(''); onChange(e.target.value || null); }}/>
    </label>}
    <p id={id} role="status" className="mt-1 text-xs text-slate-500">
      {processing ? 'Preparando la foto…' : value instanceof Blob
        ? 'Foto lista · ' + Math.ceil(value.size / 1024) + ' KB. Se subirá al guardar.'
        : 'Cámara o galería · Hasta 15 MB. La foto se reduce automáticamente.'}
    </p>
    {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
  </fieldset>;
}
