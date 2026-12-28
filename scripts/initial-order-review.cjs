'use strict';
// Solo para el inventario inicial de pruebas. La fecha de creación de Firestore
// evita incluir pedidos nuevos o ventas agregadas luego con fecha retroactiva.
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const firebase = createRequire(require.resolve('../functions/package.json'));
const projectId = 'aqui-pauli';
const cutoff = Date.parse('2026-12-28T16:25:59.999Z');
const shown = new Set(['AP-261029-EL1B', 'AP-261029-RV8A', 'TPTEST-R', 'TPTEST-A']);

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
    example: count(o => /@example\.(com|org|net)$/i.test(o.customerEmail)),
    marked: count(o => o.isTest || o.test || o.testOrder || o.isTestOrder || o.testMode || o.sandbox ||
      /^(test|sandbox)$/i.test(o.tilopay?.mode || o.paypal?.env || o.mode || o.environment || '') ||
      /^(TPTEST|TEST|PRUEBA)/i.test(o.orderNumber) || /\b(prueba|test|auditor)\b/i.test(o.customerName)),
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

async function run(db) {
  for (const name of ['orders', 'admin_sales']) {
    const snap = await db.collection(name).limit(501).get();
    if (snap.size > 500) throw new Error('Size limit');
    // No registrar correos, nombres, identificadores ni datos de transacciones.
    console.log('Initial review', name, JSON.stringify(review(snap).report));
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
