'use strict';
// Solo para el inventario inicial de pruebas. La fecha de creación de Firestore
// evita incluir pedidos nuevos o ventas agregadas luego con fecha retroactiva.
const { isArchivedOrder } = require('../src/utils/orderArchive.js');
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
    archived: count(isArchivedOrder),
    fingerprint,
  };
  return { report, candidates };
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

// El conjunto aprobado se fija a las rutas y versiones de la revisión original.
// No se acepta un corte, filtro ni una huella por parámetros de la línea de comandos.
const audited = {
  count: 14, reserved: 4, reservedUnits: 5,
  fingerprint: '1f7a6580c85ffa8b8beac22c8044f52ff6a5411d52278d5c7e1afc2a3a747619',
};

async function archive(db, expected = audited) {
  return db.runTransaction(async tx => {
    const snap = await tx.get(db.collection('orders').limit(501));
    const { report, candidates } = review(snap);
    if (snap.size > 500 || report.count !== expected.count || report.fingerprint !== expected.fingerprint ||
        report.reserved !== expected.reserved || report.reservedUnits !== expected.reservedUnits ||
        report.archived || report.applied || report.liveCapture || report.discountHeld) {
      throw new Error('The reviewed order set is no longer valid');
    }
    const tests = [];
    const monitoring = [];
    for (const doc of candidates) {
      const o = doc.data();
      if (Object.hasOwn(o, 'archivedAsTest') || Object.hasOwn(o, 'archivedPendingReview')) {
        throw new Error('Unexpected archive marker');
      }
      const live = o.tilopay?.mode === 'live' || o.paypal?.env === 'live' ||
        Object.values(o.tilopay?.attemptsById || {}).some(a => a?.mode === 'live');
      if (live) {
        if (!isArchivedOrder({ ...o, archivedPendingReview: true })) throw new Error('Payment changed');
        monitoring.push(doc);
        continue;
      }
      const demoPayment = o.orderNumber === 'TPTEST-A' && example(o) && o.paymentMethod === 'tilopay'
        && o.paymentStatus === 'pagado' && o.status === 'por_preparar';
      if (!marked(o) || o.paypal || (!demoPayment && (o.paymentStatus !== 'pendiente' ||
          o.paymentTransactionId || o.paymentAmount > 0 || !['cancelado', 'pendiente_pago'].includes(o.status)))) {
        throw new Error('Unrecognized test');
      }
      if (o.inventoryReservation?.state === 'reserved' &&
          (o.status !== 'cancelado' || o.paymentMethod !== 'sinpe' || !example(o))) {
        throw new Error('Not a cancelled test reservation');
      }
      tests.push(doc);
    }

    // Las únicas reservas liberables son las de pruebas SINPE ya canceladas.
    // Proteger lo reservado por la pasarela y por pedidos posteriores al corte.
    const all = new Map(reservations(db, snap.docs).map(counter => [counter.ref.path, counter.units]));
    const changes = [];
    let released = 0, alreadyFree = 0;
    for (const { ref, units } of reservations(db, tests)) {
      const variant = (await tx.get(ref)).data();
      const held = variant?.reservedStock ?? 0;
      if (!variant || !Number.isSafeInteger(variant.stock) || !Number.isSafeInteger(held) ||
          held > variant.stock || held < 0) throw new Error('Invalid reservation counter');
      if (held === 0 && all.get(ref.path) === units) {
        // Un pedido cancelado ya liberado antes del marcador de inventario.
        alreadyFree += units;
        continue;
      }
      if (held < all.get(ref.path)) throw new Error('Inconsistent reservation counter');
      changes.push([ref, { reservedStock: held - units }]);
      released += units;
    }
    for (const doc of monitoring) changes.push([doc.ref, { archivedPendingReview: true }]);
    const now = new Date().toISOString();
    for (const doc of tests) {
      const order = doc.data();
      const patch = { archivedAsTest: true };
      if (order.inventoryReservation?.state === 'reserved') {
        patch['inventoryReservation.state'] = 'released';
        patch['inventoryReservation.releasedAt'] = now;
      }
      changes.push([doc.ref, patch]);
    }
    if (changes.length > 450) throw new Error('Too many writes');
    for (const [ref, patch] of changes) tx.update(ref, patch);
    return { archived: report.count, tests: tests.length, monitoring: monitoring.length, released, alreadyFree, newer: report.newer };
  });
}

async function run(db, apply) {
  if (apply) {
    const current = await db.collection('orders').limit(501).get();
    const { report, candidates } = review(current);
    const pending = candidates.filter(d => isArchivedOrder({ ...d.data(), archivedPendingReview: true }));
    console.log('Initial review', JSON.stringify({ count: report.count, pending: pending.length,
      unchanged: report.fingerprint === audited.fingerprint, liveCapture: report.liveCapture, archived: report.archived }));
    if (pending.length !== 3) throw new Error('Payment changed');
    console.log('Archive result', JSON.stringify(await archive(db)));
  }
  for (const name of ['orders', 'admin_sales']) {
    const snap = await db.collection(name).limit(501).get();
    if (snap.size > 500) throw new Error('Size limit');
    const { report, candidates } = review(snap);
    // Solo conteos. No registrar correos, nombres, IDs ni datos de transacciones.
    console.log('Verification result', name, JSON.stringify({
      remaining: report.count - report.archived, archived: report.archived, newer: report.newer,
      reserved: report.reserved, reservedUnits: report.reservedUnits, paid: report.paid,
      liveCapture: report.liveCapture, applied: report.applied,
    }));
    if (name === 'orders') {
      let held = 0, unmatched = 0;
      for (const { ref, units } of reservations(db, candidates)) {
        const variant = (await ref.get()).data();
        const reserved = variant?.reservedStock ?? 0;
        if (Number.isSafeInteger(reserved) && reserved >= units && reserved <= variant?.stock) held += units;
        else unmatched += units;
      }
      console.log('Counter check', JSON.stringify({ held, unmatched }));
    }
    if (apply && (report.count !== report.archived ||
        candidates.some(d => d.data().archivedAsTest && d.data().inventoryReservation?.state === 'reserved') ||
        report.archived !== (name === 'orders' ? audited.count : 0))) throw new Error('Verification failed');
  }
}

async function main() {
  const admin = firebase('firebase-admin');
  const key = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (key.project_id !== projectId || key.type !== 'service_account') throw new Error('Wrong Firebase project');
  const app = admin.initializeApp({ projectId, credential: admin.credential.cert(key) });
  try { await run(app.firestore(), process.argv[2] === '--archive'); } finally { await app.delete(); }
}
if (require.main === module) main().catch(error => {
  const checks = ['Payment changed', 'Invalid reservation counter', 'Inconsistent reservation counter',
    'The reviewed order set is no longer valid', 'Unrecognized test', 'Not a cancelled test reservation',
    'Unexpected archive marker', 'Verification failed', 'Wrong Firebase project'];
  console.error('Review failed', checks.includes(error.message) ? error.message :
    Number.isSafeInteger(error.code) ? error.code : 'incomplete');
  process.exitCode = 1;
});
module.exports = { archive, review };
