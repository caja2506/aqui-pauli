import { orderList, filterOrders, needsAttention } from '../src/utils/manualOrders.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { costaRicaDate, saleLineKey, salesForMonth, summarizeSales } from '../src/utils/sales.js';

const month = '2026-12';
const item = { productId: 'licra', variantId: 'L', productName: 'Licra vino', variantName: 'L',
  sku: 'LIC-L', quantity: 2, price: 8500, unitCost: 4000 };
const sale = { id: '001', channel: 'whatsapp', paymentMethod: 'sinpe', date: '2026-12-09',
  items: [item], total: 17000, status: 'completed', customerName: 'Cliente', contactId: 'crm1' };
const order = { id: '001', paymentMethod: 'sinpe', status: 'entregado', paymentStatus: 'verificado',
  itemsSummary: [{ ...item, lineTotal: 15300, discountMinor: 170000 }], subtotal: 15300,
  discount: { amount: 1700 }, total: 17800, shippingCost: 2500, orderNumber: 'AP-01',
  uid: 'visitante', customerUid: 'crm2', paymentDate: '2027-01-01T05:59:00.000Z' };
const filter = data => salesForMonth({ month, ...data });

test('fechas de Costa Rica con medianoche local, ISO y Timestamp de Firestore', () => {
  assert.equal(costaRicaDate('2026-12-01'), '2026-12-01');
  assert.equal(costaRicaDate('2026-12-01T00:30'), '2026-12-01');
  const first = new Date('2026-12-01T06:00:00.000Z');
  assert.equal(costaRicaDate({ toDate: () => first }), '2026-12-01');
  assert.equal(costaRicaDate({ seconds: first / 1000 - 1 }), '2026-11-30');
  assert.equal(costaRicaDate('2026-02-30'), '');
  assert.equal(costaRicaDate(null), '');
  assert.equal(costaRicaDate('sin fecha'), '');
});

test('ventas de ambas fuentes se distinguen por origen y se filtran por fecha de pago y canal', () => {
  const orders = [order, order, { ...order, id: '002', createdAt: '2026-12-24', paymentDate: '2027-01-01T06:00:00Z' }];
  const sales = [sale, { ...sale, id: '003', date: '2026-11-30' }];
  const rows = filter({ orders, sales });
  assert.deepEqual(rows.map(row => [row.key, row.date, row.channel, row.contactId]), [
    ['web_001', '2026-12-31', 'web', 'crm2'], ['manual_001', '2026-12-09', 'whatsapp', 'crm1'],
  ]);
  assert.equal(rows[0].label, 'AP-01');
  assert.deepEqual(filter({ orders, sales, channel: 'whatsapp' }), [rows[1]]);
  assert.deepEqual(filter({ orders, sales, channel: 'web' }), [rows[0]]);
});

test('solo se cuentan cobros web completos, sin pruebas, cancelaciones ni revisiones', () => {
  const blocked = [
    { paymentStatus: 'parcial' }, { paymentStatus: 'pendiente' }, { paymentStatus: 'verificando' },
    { paymentStatus: 'test_paid' }, { paymentStatus: 'reembolsado' }, { status: 'revision_manual' },
    { status: 'cancelado' }, { status: 'devuelto' }, { paymentAmount: 10000 }, { remainingTotal: 5000 }, { isTest: true },
    { environment: 'sandbox' }, { itemsSummary: [{ ...item, productId: 'zz-tilopay-live-check' }] },
    { fulfillment: { state: 'needs_review' } }, { cashOnDelivery: { state: 'pending' } },
  ].map((change, i) => ({ ...order, id: String(i), ...change }));
  assert.deepEqual(filter({ orders: blocked }), []);
  const paid = { ...order, paymentStatus: 'pagado', paymentDate: '', fulfillment: { inventoryAppliedAt: '2026-12-04' } };
  assert.equal(filter({ orders: [paid] })[0].date, '2026-12-04');
});

test('Tilopay y PayPal solo aportan pagos de producción con evidencia de cobro', () => {
  const paypal = { ...order, id: 'pp', paymentMethod: 'paypal', paypal: { env: 'live', captureStatus: 'COMPLETED', captureId: 'pp1' } };
  const tilopay = { ...order, id: 'tp', paymentMethod: 'tilopay', tilopay: { mode: 'live', status: 'approved' },
    reconciliationDetails: { environment: 'PROD' } };
  const orders = [paypal, tilopay,
    { ...paypal, id: 'sandbox', paypal: { ...paypal.paypal, env: 'sandbox' } },
    { ...paypal, id: 'pending', paypal: { ...paypal.paypal, captureStatus: 'PENDING' } },
    { ...tilopay, id: 'review', tilopay: { ...tilopay.tilopay, reconciliationNeedsReview: true } }];
  assert.deepEqual(filter({ orders }).map(row => row.id).sort(), ['pp', 'tp']);
});

test('las ventas descuentan el envío y aplican una sola vez el descuento de la tienda', () => {
  const [row] = filter({ orders: [order] });
  assert.equal(row.total, 15300);
  assert.equal(row.items[0].lineTotal, 15300);
  assert.equal(row.items[0].price, 8500);
  assert.equal(row.items[0].unitCost, null); // El pedido web no es fuente autorizada de costos.
  assert.equal(row.grossProfit, null);
  const legacy = { ...order, itemsSummary: [], items: [{ ...item, discountMinor: 170000 }], subtotal: undefined };
  assert.deepEqual(filter({ orders: [legacy] }), [row]);
});

test('los costos privados se aplican a las líneas correctas y conservan cero y pérdida', () => {
  const [row] = filter({ orders: [order] });
  const costs = { id: row.key, lineKeys: row.items.map(saleLineKey), unitCosts: [8200] };
  const withCost = changes => filter({ orders: [order], costs: [{ ...costs, ...changes }] })[0].grossProfit;
  assert.equal(withCost({}), -1100);
  assert.equal(withCost({ unitCosts: [0] }), 15300);
  assert.equal(withCost({ unitCosts: [7650] }), 0);
  assert.equal(withCost({ unitCosts: [null] }), null);
  assert.equal(withCost({ unitCosts: [-1] }), null);
  assert.equal(withCost({ lineKeys: [] }), null);
  assert.equal(withCost({ lineKeys: [saleLineKey({ ...row.items[0], variantId: 'S' })] }), null);
  assert.equal(withCost({ id: 'manual_001' }), null);
});

test('una venta incompleta aporta facturación y unidades, nunca ganancia parcial', () => {
  const extra = { ...item, productId: 'otra', productName: 'Licra azul', quantity: 1, unitCost: null };
  const partial = { ...sale, id: '002', channel: 'instagram', total: 25500, items: [item, extra] };
  const stats = summarizeSales(filter({ sales: [sale, partial], orders: [order] }));
  assert.equal(stats.total, 57800);
  assert.equal(stats.quantity, 7);
  assert.equal(stats.count, 3);
  assert.equal(stats.grossProfit, 9000);
  assert.equal(stats.missingCosts, 2);
  assert.deepEqual(stats.byChannel, [
    { channel: 'instagram', count: 1, total: 25500, quantity: 3 },
    { channel: 'whatsapp', count: 1, total: 17000, quantity: 2 },
    { channel: 'web', count: 1, total: 15300, quantity: 2 },
  ]);
  assert.deepEqual(stats.byProduct, [
    { productId: 'licra', productName: 'Licra vino', total: 49300, quantity: 6 },
    { productId: 'otra', productName: 'Licra azul', total: 8500, quantity: 1 },
  ]);
});

test('las anuladas permanecen en el historial y se excluyen de todas las cifras', () => {
  const rows = filter({ sales: [{ ...sale, status: 'voided' }] });
  assert.equal(rows[0].status, 'voided');
  assert.deepEqual(summarizeSales(rows), {
    total: 0, quantity: 0, count: 0, grossProfit: null, missingCosts: 0, byProduct: [], byChannel: [],
  });
});

test('un pedido histórico sin detalle no inventa unidades, costos ni productos', () => {
  const rows = filter({ orders: [{ ...order, itemsSummary: [] }] });
  assert.deepEqual(summarizeSales(rows), {
    total: 15300, quantity: 0, count: 1, grossProfit: null, missingCosts: 1, byProduct: [],
    byChannel: [{ channel: 'web', count: 1, total: 15300, quantity: 0 }],
  });
});

test('el registro más reciente del día aparece primero aunque su código sea posterior', () => {
  const sales = [{ ...sale, id: 'a', createdAt: '2026-12-09T20:45:00Z' },
    { ...sale, id: 'z', createdAt: '2026-12-09T22:15:00Z' }];
  assert.deepEqual(filter({ sales }).map(r => r.id), ['z', 'a']);
});

test('las pruebas archivadas no aportan ventas, unidades ni ganancia, aunque se marcaran como cobradas', () => {
  const history = filter({ sales: [{ ...sale, archivedAsTest: true }], orders: [{ ...order, archivedAsTest: true }] });
  assert.deepEqual(history, []);
  assert.equal(summarizeSales(history).total, 0);
  assert.equal(filter({ sales: [sale], orders: [order] }).length, 2);
});

test('ventas ya registradas se consultan como pedidos sin alterar fecha, cliente, líneas, costos o importes', () => {
  const original = structuredClone(sale);
  const sources = [sale];
  const costs = [{ id: 'manual_001', lineKeys: [saleLineKey({ ...item, lineTotal: 17000 })], unitCosts: [3000] }];
  const before = summarizeSales(filter({ sales: sources, orders: [order], costs }));
  const list = orderList([order, { ...order, id: 'test', archivedAsTest: true }], sources);
  assert.deepEqual(list.map(o => o.key).sort(), ['manual_001', 'web_001']);
  const manual = list.find(o => o.manual);
  assert.equal(manual.record, sale);
  assert.equal(manual.status, 'pagado');
  assert.equal(manual.day, sale.date);
  assert.equal(needsAttention(manual), false);
  assert.equal(needsAttention(orderList([], [{ ...sale, orderStatus: 'pagado' }])[0]), true);
  assert.equal(manual.number, 'V-001');
  assert.equal(manual.record.contactId, 'crm1');
  assert.deepEqual(original, sale);
  const after = summarizeSales(filter({ sales: sources, orders: [order], costs }));
  assert.deepEqual(after, before);
  assert.equal(after.count, 2);
  assert.equal(after.total, 32300);
  assert.equal(after.grossProfit, 11000);
});

test('pedidos pagados, por cobrar y anulados se filtran por estado, canal o producto incluso con envío adelantado', () => {
  const pending = { ...sale, id: 'base', status: 'pending', orderStatus: 'entregado', customerName: 'María',
    orderDate: '2026-11-30', date: '2026-11-30', items: [{ ...item, sku: 'V-210' }] };
  const cancelled = { ...sale, id: 'c', status: 'cancelled' };
  const voided = { ...sale, id: 'v', status: 'voided', orderStatus: 'preparando' };
  const sales = [pending, cancelled, voided];
  const rows = orderList([order], sales);
  assert.deepEqual(filterOrders(rows, { status: 'unpaid', search: 'Maria' }).map(r => r.record), [pending]);
  assert.equal(filterOrders(rows, { status: 'cancelado' }).length, 2);
  assert.equal(filterOrders(rows, { channel: 'whatsapp', search: 'v-210' }).length, 1);
  assert.equal(filterOrders(rows, { channel: 'web' }).length, 1);
  assert.equal(rows.filter(needsAttention).length, 1);
  assert.equal(summarizeSales(filter({sales})).count, 0);
  const paid = { ...pending, status: 'completed', date: '2026-12-01' };
  assert.equal(summarizeSales(filter({ sales: [paid] })).count, 1);
  assert.equal(filter({ month: '2026-11', sales: [paid] }).length, 0);
  assert.equal(orderList([], [paid])[0].day, '2026-11-30');
  assert.equal(orderList([], [paid])[0].status, 'entregado');
});

test('corregir un pago conserva el envío y los costos y mueve el ingreso al mes del cobro', () => {
  const costs = [{ id: 'manual_001', lineKeys: [saleLineKey({ ...item, lineTotal: 17000 })], unitCosts: [3000] }];
  const original = filter({ sales: [sale], costs })[0];
  assert.equal(original.paymentRevision, 0);
  const pending = { ...sale, orderDate: sale.date, stockDeducted: true, status: 'pending',
    orderStatus: 'enviado', paymentRevision: 1 };
  const rows = orderList([], [pending]);
  assert.equal(needsAttention(rows[0]), true);
  for (const status of ['unpaid', 'pendiente_pago', 'enviado']) assert.deepEqual(filterOrders(rows, { status }), rows);
  assert.deepEqual(filterOrders(rows, { status: 'pagado' }), []);
  assert.deepEqual(filter({ sales: [pending], costs }), []);

  const paid = { ...pending, status: 'completed', paymentRevision: 2, date: '2027-01-02' };
  const updated = orderList([], [paid]);
  assert.equal(updated[0].day, sale.date);
  assert.equal(needsAttention(updated[0]), false);
  for (const status of ['pagado', 'enviado']) assert.deepEqual(filterOrders(updated, { status }), updated);
  for (const status of ['unpaid', 'pendiente_pago']) assert.deepEqual(filterOrders(updated, { status }), []);
  assert.deepEqual(filter({ sales: [paid], costs }), []);
  const report = filter({ sales: [paid], costs, month: '2027-01' });
  assert.deepEqual(report, [{ ...original, paymentRevision: 2, date: paid.date }]);
  assert.equal(summarizeSales(report).grossProfit, 11000);
});
