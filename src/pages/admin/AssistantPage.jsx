import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUp, Boxes, CheckCircle2, PackagePlus, Plus, ReceiptText, Sparkles } from 'lucide-react';
import usePageTitle from '../../hooks/usePageTitle';
import { useAuth } from '../../contexts/AuthContext';
import { useCollection } from '../../hooks/useCollection';
import { chatError, chatTools, consultStore, interpret } from '../../services/chatService';
import { saleChannels } from '../../utils/saleOptions';
import { sportswearTypes } from '../../utils/sportswear';
import ChatMatch from '../../components/admin/ChatMatch';
import ChatStock from '../../components/admin/ChatStock';
import SaleForm from '../../components/admin/SaleForm';
import PurchaseForm from '../../components/admin/PurchaseForm';

const examples = [
  [ReceiptText, 'Venta', 'Vendí dos licras negras talla M por WhatsApp a ₡15.000 cada una. Me pagaron por SINPE.'],
  [PackagePlus, 'Compra', 'Recibí 4 conjuntos azules talla S a $12 cada uno. Flete $5 y tipo de cambio ₡500.'],
  [Boxes, 'Inventario', 'Dejá la existencia física de la licra negra talla M en 5 unidades.'],
  [Plus, 'Nueva prenda', 'Creá sin publicar el top Aurora color vino talla S, con 3 unidades a ₡12.000.'],
];
const titles = { sale: 'venta', purchase: 'compra', adjust: 'ajuste', draft: 'borrador' };
const links = { sale: 'pedidos', purchase: 'compras', adjust: 'inventario', draft: 'inventario',
  sales: 'ventas', purchases: 'compras', inventory: 'inventario' };
const money = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format;
const panel = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 min-w-0';
const link = 'inline-flex min-h-10 items-center font-bold text-sm text-rose-700 hover:underline';
const timeLabel = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit' });

function Answer({ plan, result, time }) {
  const isPurchase = plan.intent === 'purchases';
  const isInventory = plan.intent === 'inventory';
  const title = isInventory ? [sportswearTypes.find(t => t.id === plan.subcategory)?.label || 'Ropa deportiva',
    plan.query, plan.maxFree == null ? '' : 'Hasta ' + plan.maxFree + ' libres'].filter(Boolean).join(' · ')
    : (isPurchase ? 'Compras' : 'Ventas') + ' · ' + result.month.split('-').reverse().join('/');
  return <div className={panel + ' text-sm space-y-2'}>
    <div className="flex flex-wrap gap-2 items-center justify-between">
      <strong className="break-words">{title}</strong><span className="text-xs text-slate-500">{timeLabel.format(time)}</span>
    </div>
    {isInventory ? <>
      <p><b>{result.free} libres</b> de {result.physical} unidades · {result.reserved} reservadas</p>
      {!!result.invalid && <p className="text-amber-800">Se excluyeron {result.invalid} variantes con cantidades inconsistentes.</p>}
      {!result.count && <p>No encontré prendas con esos filtros. Probá con el SKU o una talla.</p>}
      {result.items.map((row, index) => <div key={index} className="flex gap-3 justify-between border-t border-slate-100 pt-2">
        <span className="min-w-0 break-words">{row.productName} · {row.variantName}</span>
        <b className={row.free ? 'text-emerald-800' : 'text-amber-800'}>{row.free}</b>
      </div>)}
      {result.count > result.items.length && <p>Se muestran las 15 variantes con menos unidades libres de {result.count}.</p>}
      <p className="text-xs text-slate-500">Incluye las prendas sin publicar.</p>
    </> : <>
      <p className="text-xl font-bold tabular-nums">{money(isPurchase ? result.totalCRC : result.total)}</p>
      <p>{result.count} {isPurchase ? 'compras recibidas' : 'ventas cobradas'} · {result.quantity} unidades</p>
      {isPurchase ? <p>Gastos incluidos por {money(result.expensesCRC)}.</p> : <>
        {result.grossProfit != null && <p>Ganancia bruta{result.missingCosts ? ' parcial' : ''} <b>{money(result.grossProfit)}</b></p>}
        {!!result.missingCosts && <p className="text-amber-800">Faltan costos en {result.missingCosts} de {result.count} ventas. No se incluyen en la ganancia.</p>}
        {result.byChannel.map(c => <div key={c.channel} className="flex justify-between gap-2">
          <span>{saleChannels[c.channel]} · {c.quantity} uds.</span><b>{money(c.total)}</b>
        </div>)}
      </>}
    </>}
    <Link className={link} to={'/admin/' + links[plan.intent]}>Ver {links[plan.intent]} →</Link>
  </div>;
}

function ChatPurchase({ initial, ...props }) {
  const suppliers = useCollection('admin_suppliers', { orderByField: 'nameKey' });
  const costs = useCollection('admin_inventory_costs');
  if (suppliers.error || costs.error) return <div className={panel} role="alert">
    No se pudieron cargar los proveedores o los costos.
    <button className={link + ' mx-3'} onClick={() => { suppliers.retry(); costs.retry(); }}>Reintentar</button>
    <button className={link} onClick={props.onCancel}>Cancelar</button>
  </div>;
  if (suppliers.loading || costs.loading) return <p role="status">Consultando proveedores y costos…</p>;
  return <PurchaseForm initial={initial} suppliers={suppliers.data} costs={costs.data} {...props}/>;
}

function Saved({ intent, result }) {
  const voided = result.status === 'voided';
  const message = { purchase: () => 'Compra registrada por ' + money(result.totalCRC) + '. Inventario actualizado.',
    sale: () => 'Venta registrada por ' + money(result.total) + '. Inventario actualizado.',
    adjust: () => result.name + ' · ' + result.variant + ' quedó con ' + result.stock + ' unidades físicas.',
    draft: () => 'Guardé ' + result.name + ' en Inventario sin publicar.' };
  return <div role="status" className="flex gap-2 rounded-2xl bg-emerald-50 text-emerald-900 p-3 text-sm">
    <CheckCircle2 className="shrink-0 mt-0.5" size={18}/>
    <div className="min-w-0 break-words"><p>{voided ? 'Esta operación ya fue anulada.' : message[intent]()}</p>
      <Link to={'/admin/' + links[intent]} className={link}>Ver {links[intent]} →</Link>
    </div>
  </div>;
}

function Chat() {
  const [input, setInput] = useState('');
  const [thread, setThread] = useState([]);
  const [context, setContext] = useState([]);
  const [pending, setPending] = useState(null);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [remaining, setRemaining] = useState(null);
  const inFlight = useRef(false);
  const composer = useRef(null);
  const end = useRef(null);
  const scroll = () => window.requestAnimationFrame?.(() => end.current?.scrollIntoView?.({ block: 'nearest' }));
  function append(...messages) {
    setThread(previous => [...previous, ...messages].slice(-16));
    scroll();
  }
  function clear() {
    if (inFlight.current || pending || saving) return;
    setInput('');
    setThread([]);
    setContext([]);
    composer.current?.focus();
  }
  function guided(intent) {
    if (inFlight.current || pending || saving) return;
    setContext([]);
    setInput('');
    setPending({ plan: { intent, items: [{ query: '' }] }, ready: intent === 'draft', guided: true });
    append({ text: 'Modo guiado · ' + titles[intent] + '. Completá los datos y revisalos antes de confirmar. No se envía nada a Gemini.' });
  }
  function cancel() {
    if (saving) return;
    setPending(null);
    setContext([]);
    append({ text: 'Propuesta descartada.' });
  }
  function saved(result) {
    const intent = pending.plan.intent;
    setContext([]);
    setPending(null);
    append({ saved: true, intent, result });
  }
  async function send(e) {
    e.preventDefault();
    const message = input.trim();
    if (!message || inFlight.current || pending || saving) return;
    if (/^(?:s[ií]|ok|dale|confirmar?|aceptar?|guard[aá]r?|hacelo)[.! ]*$/i.test(message)) {
      setInput('');
      append({ user: true, text: message }, { text: 'Para guardar, revisá la propuesta y usá su botón de confirmación. Un mensaje no guarda cambios.' });
      return;
    }
    const messages = [...context, message].slice(-5);
    inFlight.current = true;
    setSending(true);
    setInput('');
    append({ user: true, text: message });
    try {
      const { plan, remaining: left } = await interpret(messages);
      if (Number.isInteger(left)) setRemaining(left);
      if (Object.hasOwn(chatTools, plan.intent)) {
        const result = await consultStore(plan);
        setContext(messages);
        append({ result, plan, time: new Date() });
      } else if (plan.intent === 'clarify') {
        setContext(messages);
        append({ text: plan.question });
      } else {
        setContext(messages);
        setPending({ plan, ready: plan.intent === 'draft' });
        append({ text: 'Preparé una propuesta de ' + titles[plan.intent] + '. Revisá los datos antes de confirmar.' });
      }
    } catch (error) {
      setInput(message);
      if (['functions/permission-denied', 'functions/unauthenticated'].includes(error.code)) {
        setThread([]);
        setContext([]);
        setInput('');
        setRemaining(null);
      }
      append({ error: true, text: chatError(error) });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  const plan = pending?.plan;
  const formProps = { initial: { chat: plan }, onCancel: cancel, onBusyChange: setSaving, onSaved: saved };
  return <div className="mx-auto max-w-3xl space-y-4 pb-6">
    <div className="flex flex-wrap gap-3 items-center justify-between">
      <div className="flex gap-3 items-center">
        <span className="bg-rose-100 text-rose-700 p-2.5 rounded-xl"><Sparkles size={21}/></span>
        <div><h1 className="font-black text-xl leading-tight">Asistente</h1><span className="text-xs text-slate-500">Gemini · Aquí Pauli</span></div>
      </div>
      {!pending && thread.length > 0 && <button className={link} type="button" onClick={clear} disabled={sending}><Plus size={16}/> Nuevo chat</button>}
    </div>
    {!thread.length && <section className={panel + ' space-y-3'}>
      <h2 className="text-lg font-bold">¿Qué querés hacer?</h2>
      <p className="text-sm text-slate-600">Elegí un ejemplo para editarlo o escribí tu mensaje. Cada cambio requiere tu confirmación.</p>
      <div className="grid grid-cols-2 gap-2">
        {examples.map(([Icon, title, text]) => <button type="button" key={title}
          className="min-h-12 flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 hover:border-rose-400 text-left text-sm font-bold"
          onClick={() => { setInput(text); composer.current?.focus(); }}>
          <Icon size={17} className="text-rose-700 shrink-0"/>{title}
        </button>)}
      </div>
      <button className={link + ' text-left'} type="button" onClick={() => { setInput('¿Cuánto vendí este mes y cuánto gané?'); composer.current?.focus(); }}>
        ¿Cuánto vendí este mes y cuánto gané?
      </button>
    </section>}
    <div className="space-y-3" aria-live="polite">
      {thread.map((m, i) => m.saved ? <Saved key={i} {...m}/> : m.result ? <Answer key={i} {...m}/> :
        <div key={i} role={m.error ? 'alert' : undefined} className={'w-fit max-w-[95%] sm:max-w-[86%] rounded-2xl p-3 text-sm whitespace-pre-wrap break-words ' +
          (m.user ? 'ml-auto bg-rose-600 text-white rounded-br-sm' : m.error ? 'bg-amber-50 text-amber-900' : 'bg-white border border-slate-200 rounded-bl-sm')}>
          {m.text}
          {m.error && <div className="flex gap-4 flex-wrap mt-1">
            {['compras','pedidos','inventario','consultas'].map(s => <Link key={s} className={link + ' capitalize'} to={'/admin/' + s}>{s}</Link>)}
          </div>}
        </div>)}
      {sending && <p role="status" className="text-sm text-slate-500">Interpretando el mensaje…</p>}
    </div>
    <div ref={end}/>
    {pending ? !pending.ready ? <>
      <ChatMatch plan={plan} onResolved={resolved => { setPending({ plan: resolved, ready: true }); scroll(); }} onCancel={cancel}/>
      {!pending.guided && <button className={link} onClick={() => { setPending(null); append({ text: 'Escribí qué querés corregir de la propuesta.' }); }}>Corregir por chat</button>}
    </> : plan.intent === 'sale' ? <SaleForm {...formProps}/> :
      plan.intent === 'purchase' ? <ChatPurchase {...formProps}/> :
        <ChatStock plan={plan} onCancel={cancel} onSaved={saved} onBusyChange={setSaving}/> :
      <>
      <details className={panel + ' text-sm'} key={thread.length} open={!thread.length || !!thread.at(-1)?.error || remaining === 0}>
        <summary className="cursor-pointer font-bold text-slate-700">Preparar sin usar Gemini</summary>
        <p className="mt-2 text-slate-600">Completá los datos paso a paso, incluso si Gemini está desactivado. Cada operación requiere tu confirmación.</p>
        <div className="grid grid-cols-2 gap-2 mt-3">
          {[['sale','Registrar venta'], ['purchase','Recibir compra'], ['adjust','Ajustar existencias'], ['draft','Crear borrador']].map(([intent, title]) =>
            <button className="min-h-11 rounded-xl text-rose-800 bg-rose-50 hover:bg-rose-100 px-2 font-bold disabled:opacity-50"
              key={intent} disabled={sending} onClick={() => guided(intent)}>{title}</button>)}
        </div>
      </details>
      <form onSubmit={send} className={panel + ' space-y-2 shadow-sm'}>
        <textarea ref={composer} maxLength={700} rows={3} required aria-label="Mensaje para Gemini"
          className="resize-y w-full bg-white text-base rounded-lg p-2 focus:ring-2 focus:ring-rose-400 outline-none"
          placeholder="Contame qué vendiste, qué recibiste o qué querés consultar…" value={input}
          disabled={sending} onChange={e => setInput(e.target.value)}/>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">{remaining == null ? 'Revisá antes de guardar' : remaining + ' consultas disponibles hoy'}</span>
          <button disabled={sending || !input.trim()} className="inline-flex justify-center items-center gap-1.5 rounded-xl bg-rose-600 text-white min-h-11 px-4 text-sm font-bold disabled:opacity-50">
            <ArrowUp size={16}/>Enviar
          </button>
        </div>
        <p className="text-xs leading-relaxed text-slate-500 border-t border-slate-100 pt-2">
          Al enviar, Gemini recibe hasta los últimos cinco mensajes que escribiste y puede generar un costo por uso. Evitá datos personales o bancarios. Elegí el cliente en el formulario.
        </p>
      </form>
      </>}
  </div>;
}

export default function AssistantPage() {
  usePageTitle('Asistente | Aquí Pauli');
  const { user } = useAuth();
  return <Chat key={user.uid}/>;
}
