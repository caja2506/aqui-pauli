'use strict';
// Solo para el inventario inicial de pruebas. La fecha de creación de Firestore
// evita incluir pedidos nuevos o ventas agregadas luego con fecha retroactiva.
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const firebase = createRequire(require.resolve('../functions/package.json'));
const projectId = 'aqui-pauli';
const cutoff = Date.parse('2026-12-28T16:25:59.999Z');
const shown = new Set(['AP-261029-EL1B', 'AP-261029-RV8A', 'TPTEST-R', 'TPTEST-A']);

const example = o => /@example\.(com|org|net)$/i.test(o.customerEmail);
const marked = o => o.isTest || o.test || o.testOrder || o.isTestOrder || o.testMode || o.sandbox ||
      /^(test|sandbox)$/i.test(o.tilopay?.mode || o.paypal?.env || o.mode || o.environment || '') ||
      /^(TPTEST|TEST|PRUEBA)/i.test(o.orderNumber) || /\b(prueba|test|auditor)\b/i.test(o.customerName);

function review(snapshot) {
  const candidates = snapshot.docs.filter(d => d.createTime.toMillis() <= cutoff);
  const rows = candidates.map(d => d.data());
  const count = check => rows.filter(check).length;
  const versions = candidates.map(d => [d.ref.path, d.updateTime.seconds, d.updateTime.nanoseconds])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const fingerprint = createHash('sha256').update(JSON.stringify(versions)).digest('hex');
  const report = {
    count: rows.length, newer: snapshot.size - rows.length,
    screenshot: count(o => shown.has(o.orderNumber)),
    example: count(example),
    marked: count(marked),
    paid: count(o => ['pagado', 'verificado'].includes(o.paymentStatus) || o.status === 'completed'),
    liveCapture: count(o => (o.paypal?.env === 'live' && o.paypal?.captureId) ||
      (o.tilopay?.mode === 'live' && (o.tilopay?.status === 'approved' || o.paymentTransactionId)) ||
      Object.values(o.tilopay?.attemptsById || {}).some(a => a?.mode === 'live' &&
        (a.financialEvidence === 'captured' || a.status === 'approved'))),
    reserved: count(o => o.inventoryReservation?.state === 'reserved'),
    reservedUnits: rows.reduce((n, o) => n + (o.inventoryReservation?.state === 'reserved' &&
      Array.isArray(o.inventoryReservation.lines) ? o.inventoryReservation.lines.reduce((q, line) =>
        q + (Number.isSafeInteger(line?.quantity) ? line.quantity : 0), 0) : 0), 0),
    applied: count(o => o.fulfillment?.state === 'applied' || o.status === 'completed'),
    cancelled: count(o => o.status === 'cancelado' || o.status === 'voided'),
    discountHeld: count(o => o.discount && !o.discountReleasedAt),
    archived: count(o => o.archivedAsTest === true),
    fingerprint,
  };
  return { report, candidates };
}

// Solo valores enumerados y cantidades. Nunca incluir identificadores ni texto libre.
function profiles(docs) {
  const groups = new Map();
  const pick = (value, allowed) => allowed.includes(value) ? value : 'other';
  for (const doc of docs) {
    const o = doc.data();
    const flags = JSON.stringify({
      sample: shown.has(o.orderNumber), marked: !!marked(o), example: example(o),
      method: pick(o.paymentMethod, ['sinpe', 'sinpe_movil', 'contra_entrega', 'tilopay', 'paypal', 'transferencia', 'efectivo']),
      status: pick(o.status, ['pendiente_pago', 'cancelado', 'por_preparar', 'revision_manual', 'pagado', 'entregado', 'expirado']),
      payment: pick(o.paymentStatus, ['pendiente', 'pagado', 'parcial', 'verificado', 'test_paid', 'rechazado', 'verificando']),
      live: o.paypal?.env === 'live' || o.tilopay?.mode === 'live' ||
        Object.values(o.tilopay?.attemptsById || {}).some(a => a?.mode === 'live'),
      declined: require('../functions/lib/discounts').providerDeclined(o),
      hasAttempts: !!(o.paypal?.captureRequestedAt || o.tilopay?.attemptCount || Object.keys(o.tilopay?.attemptsById || {}).length),
      review: !!(o.tilopay?.reconciliationNeedsReview || o.tilopay?.duplicatePaymentNeedsReview || o.fulfillment?.state === 'needs_review'),
      reference: !!(o.paymentTransactionId || o.paypal?.captureId || o.paymentAmount > 0),
      reserved: o.inventoryReservation?.state === 'reserved',
      legacy: !!(o.reservedItems?.length && !o.inventoryReservation && !o.legacyReservationReleasedAt),
      olderThanWeek: doc.createTime.toMillis() < cutoff - 7 * 86400000,
    });
    groups.set(flags, (groups.get(flags) || 0) + 1);
  }
  for (const [flags, size] of groups) console.log('Order profile', size, flags);
}

function reservations(db, docs) {
  const { normalizeLines } = require('../functions/lib/orderFulfillment');
  const counters = new Map();
  for (const doc of docs) {
    const r = doc.data().inventoryReservation;
    if (r?.state !== 'reserved') continue;
    if (r.version !== 1) throw new Error('Unknown reservation');
    for (const line of normalizeLines(r.lines)) {
      const ref = db.collection('products').doc(line.productId).collection('variants').doc(line.variantId);
      const current = counters.get(ref.path) || { ref, units: 0 };
      current.units += line.quantity;
      counters.set(ref.path, current);
    }
  }
  return [...counters.values()];
}

async function run(db) {
  for (const name of ['orders', 'admin_sales']) {
    const snap = await db.collection(name).limit(501).get();
    if (snap.size > 500) throw new Error('Size limit');
    // No registrar correos, nombres, identificadores ni datos de transacciones.
    const { candidates, report } = review(snap);
    console.log('Initial review', name, JSON.stringify(report));
    if (name === 'orders') {
      profiles(candidates);
      for (const { ref, units } of reservations(db, candidates)) {
        const variant = (await ref.get()).data();
        console.log('Counter check', units, 'exists', !!variant, 'exact', variant?.reservedStock === units,
          'consistent', Number.isSafeInteger(variant?.stock) && variant.stock >= variant.reservedStock && variant.reservedStock >= units);
      }
    }
  }
}

async function main() {
  const admin = firebase('firebase-admin');
  const key = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (key.project_id !== projectId || key.type !== 'service_account') throw new Error('Wrong Firebase project');
  const app = admin.initializeApp({ projectId, credential: admin.credential.cert(key) });
  try { await run(app.firestore()); } finally { await app.delete(); }
}
if (require.main === module) main().catch(error => {
  console.error('Review failed', Number.isSafeInteger(error.code) ? error.code : 'incomplete');
  process.exitCode = 1;
});
module.exports = { review };
