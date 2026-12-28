'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { archive, review } = require('./initial-order-review.cjs');

const at = Date.parse('2026-12-28T16:25:59.999Z');
const order = (id, data, created = at, seconds = 1) => ({
  ref: { path: 'orders/' + id }, createTime: { toMillis: () => created },
  updateTime: { seconds, nanoseconds: 2 }, data: () => data,
});
const pending = (quantity, variantId = 'S') => ({
  status: 'cancelado', paymentStatus: 'pendiente', paymentMethod: 'sinpe',
  customerName: 'PRUEBA', customerEmail: 'test@example.com',
  inventoryReservation: { version: 1, state: 'reserved', lines: [{ productId: 'licra', variantId, quantity }] },
});
const sample = [
  order('one', pending(1)), order('two', pending(2)),
  order('paid', { orderNumber: 'TPTEST-A', paymentMethod: 'tilopay', paymentStatus: 'pagado',
    status: 'por_preparar', paymentTransactionId: 'test', customerEmail: 'test@example.com' }),
];
const snapshot = docs => ({ docs, size: docs.length });
const approved = docs => review(snapshot(docs)).report;
function fixture(docs, stock = { stock: 6, reservedStock: 3 }) {
  const writes = [];
  const collection = path => ({
    limit: () => ({ path }),
    doc: id => ({ path: path + '/' + id, collection: name => collection([path, id, name].join('/')) }),
  });
  const db = { collection, runTransaction: async fn => fn({
    async get(ref) {
      assert.equal(writes.length, 0, 'Se debe validar el lote completo antes de escribir');
      if (ref.path === 'orders') return snapshot(docs);
      assert.match(ref.path, /^products\/licra\/variants\/[SM]$/);
      return { exists: !!stock, data: () => stock };
    },
    update(ref, patch) { writes.push([ref.path, patch]); },
  }) };
  return { db, writes };
}

test('el corte usa la creación real y la huella no depende del orden de lectura', () => {
  const newer = order('late', { ...pending(1), createdAt: '2020-01-01' }, at + 1);
  assert.equal(approved([...sample].reverse().concat(newer)).fingerprint, approved(sample).fingerprint);
  assert.equal(approved([...sample, newer]).newer, 1);
  assert.equal(approved(sample).count, 3);
});

test('agrupa las reservas, conserva pagos y existencias físicas y respeta los pedidos nuevos', async () => {
  const newer = order('late', pending(1), at + 1);
  const { db, writes } = fixture([...sample, newer], { stock: 9, reservedStock: 4 });
  await archive(db, approved(sample));
  const byPath = Object.fromEntries(writes);
  assert.equal(writes.length, 4);
  assert.deepEqual(byPath['products/licra/variants/S'], { reservedStock: 1 });
  assert.equal(byPath['orders/late'], undefined);
  assert.deepEqual(byPath['orders/paid'], { archivedAsTest: true });
  for (const id of ['one', 'two']) {
    const patch = byPath['orders/' + id];
    assert.equal(patch.archivedAsTest, true);
    assert.equal(patch['inventoryReservation.state'], 'released');
    assert.ok(Date.parse(patch['inventoryReservation.releasedAt']));
    assert.equal(patch.paymentStatus, undefined);
    assert.equal(patch.total, undefined);
  }
});

test('si un pedido se agregó, se quitó o cambió desde la revisión, no hay escrituras', async () => {
  for (const docs of [sample.slice(1), [...sample, order('extra', {})],
    [order('one', pending(1), at, 3), ...sample.slice(1)]]) {
    const { db, writes } = fixture(docs);
    await assert.rejects(archive(db, approved(sample)));
    assert.deepEqual(writes, []);
  }
});

test('ni una reserva inconsistente ni una variante inexistente producen una liberación parcial', async () => {
  for (const stock of [null, { stock: 8, reservedStock: 2 }, { stock: 2, reservedStock: 3 },
    { stock: 8, reservedStock: 3.5 }, { stock: 8, reservedStock: '3' }]) {
    const { db, writes } = fixture(sample, stock);
    await assert.rejects(archive(db, approved(sample)));
    assert.deepEqual(writes, []);
  }
});

test('rechaza evidencia de cobro real, aplicación de inventario y reservas inválidas', async () => {
  for (const unsafe of [
    { paypal: { env: 'live', captureId: 'real' } },
    { tilopay: { attemptsById: { a: { mode: 'live', status: 'approved' } } } },
    { fulfillment: { state: 'applied' } }, { discount: { code: 'x' } },
    pending(-1), pending(1, 'ruta/invalida'),
  ]) {
    const docs = [...sample, order('unsafe', unsafe)];
    const { db, writes } = fixture(docs);
    await assert.rejects(archive(db, approved(docs)));
    assert.deepEqual(writes, []);
  }
});

test('no permite liberar dos veces en una repetición del flujo', async () => {
  const { db, writes } = fixture(sample.map((d, i) => order(String(i), { archivedAsTest: true })));
  await assert.rejects(archive(db, approved(sample)));
  assert.deepEqual(writes, []);
});

test('respeta bloqueos de Tilopay y permite volver a ver un movimiento tardío', async () => {
  const row = { ...pending(1), status: 'revision_manual', paymentMethod: 'tilopay', paymentStatus: 'verificando',
    tilopay: { mode: 'live', attemptsById: { t: { mode: 'live', status: 'pending_reconciliation' } } } };
  const docs = [...sample, order('live', row)];
  const { db, writes } = fixture(docs, { stock: 9, reservedStock: 4 });
  const result = await archive(db, approved(docs));
  assert.equal(result.monitoring, 1);
  assert.deepEqual(Object.fromEntries(writes)['orders/live'], { archivedPendingReview: true });
  assert.deepEqual(Object.fromEntries(writes)['products/licra/variants/S'], { reservedStock: 1 });
  const archived = { ...row, archivedPendingReview: true };
  assert.equal(approved([order('live', archived)]).archived, 1);
  for (const event of [{ paymentStatus: 'pagado' }, { paymentAmount: 500 }, { paymentStatus: 'parcial' },
    { paymentTransactionId: 'late' }, { tilopay: { reconciliationNeedsReview: true } },
    { tilopay: { attemptsById: { t: { financialEvidence: 'authorized' } } } }]) {
    assert.equal(approved([order('live', { ...archived, ...event })]).archived, 0);
  }
});

test('un contador ya liberado de una prueba cancelada se mantiene en cero', async () => {
  const { db, writes } = fixture(sample, { stock: 1, reservedStock: 0 });
  const result = await archive(db, approved(sample));
  assert.equal(result.released, 0);
  assert.equal(result.alreadyFree, 3);
  assert.equal(writes.length, 3);
  assert.equal(Object.fromEntries(writes)['products/licra/variants/S'], undefined);
});

test('un intento con autorización pendiente no se puede archivar como prueba', async () => {
  const docs = [order('live', { ...pending(1), paymentMethod: 'tilopay', status: 'revision_manual',
    paymentStatus: 'verificando', tilopay: { mode: 'live', attemptsById: { t: { financialEvidence: 'authorized' } } } })];
  const { db, writes } = fixture(docs);
  await assert.rejects(archive(db, approved(docs)));
  assert.deepEqual(writes, []);
});
