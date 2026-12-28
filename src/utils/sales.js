const localDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Costa_Rica', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function costaRicaDate(value = new Date()) {
  // Una fecha de calendario ya representa el día en Costa Rica, sin conversión a UTC.
  if (typeof value === 'string') {
    const day = value.slice(0, 10);
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day))
        || new Date(day).toISOString().slice(0, 10) !== day) return '';
    if (day === value) return day;
    if (/^T\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(value.slice(10))) value += '-06:00';
  }
  if (value == null) return '';
  const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value.seconds != null ? value.seconds * 1000 : value);
  return date instanceof Date && Number.isFinite(date.getTime()) ? localDay.format(date) : '';
}

// Se suman centavos enteros. Una cantidad ausente o inválida nunca equivale a costo cero.
function minor(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(String(value).trim())) return null;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function isPaidOrder(order, lines) {
  const { tilopay, paypal, reconciliationDetails: details } = order;
  // El flujo manual histórico puede conservar paymentAmount en cero al verificar.
  // Un abono explícito inferior al importe del pedido sí indica pago incompleto.
  const paid = minor(order.paymentAmount);
  if (!['pagado', 'verificado'].includes(order.paymentStatus)
    || (paid > 0 && paid < minor(order.total))
    || (order.status && !['pagado', 'por_preparar', 'preparando', 'enviado', 'entregado'].includes(order.status))
    || order.remainingTotal > 0 || order.fulfillment?.state === 'needs_review'
    || order.isTest || order.test || order.testOrder || order.isTestOrder || order.testMode || order.sandbox
    || [order.mode, order.environment, paypal?.env, tilopay?.mode, details?.env, details?.environment]
      .some(mode => /^(test|sandbox)$/i.test(mode))
    || lines.some(item => /^(zz-tilopay-|prueba-)/i.test(item?.productId))) return false;
  if (order.paymentMethod === 'paypal') {
    return paypal?.env === 'live' && paypal.captureStatus === 'COMPLETED' && !!paypal.captureId;
  }
  if (order.paymentMethod === 'tilopay') {
    return tilopay?.mode === 'live' && tilopay.status === 'approved'
      && /^(prod|production)$/i.test(details?.environment)
      && !tilopay.reconciliationNeedsReview && !tilopay.duplicatePaymentNeedsReview && !tilopay.legacyNeedsReview;
  }
  return !order.cashOnDelivery || order.cashOnDelivery.state === 'collected';
}

export function saleLineKey(item) {
  return JSON.stringify([item.productId || item.productName, item.variantId || item.variantName,
    item.sku, item.quantity, item.price, item.lineTotal]);
}

function saleItem(line, web) {
  const price = minor(line?.price ?? line?.unitPrice);
  const quantity = line?.quantity;
  if (price === null || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
  // El checkout guarda lineTotal ya descontado. Solo reconstruirlo si falta.
  const net = minor(line.lineTotal ?? line.subtotal) ?? (price * quantity - (line.discountMinor ?? 0));
  if (!Number.isSafeInteger(net) || net < 0) return null;
  const cost = web ? null : minor(line.unitCost);
  return {
    productId: line.productId || '', variantId: line.variantId || '',
    productName: line.productName || line.name || 'Sin nombre', variantName: line.variantName || '',
    sku: line.sku || '', quantity, price: price / 100, lineTotal: net / 100, unitCost: cost === null ? null : cost / 100,
  };
}

function buildRow(entry, web, date, key, lines, costs) {
  let items = lines.map(line => saleItem(line, web)).filter(Boolean);
  const sum = items.reduce((n, item) => n + minor(item.lineTotal), 0);
  const amount = minor(entry.total);
  const shipping = minor(entry.shippingCost);
  const netAmount = amount === null ? sum : amount - (shipping ?? 0);
  const total = web ? (minor(entry.subtotal) ?? netAmount) : (amount ?? sum);
  if (total <= 0 || !Number.isSafeInteger(total)) return null;

  // Si el detalle histórico no concilia con lo cobrado, conservar el ingreso
  // acreditado sin asignar cantidades o una ganancia ficticia a los modelos.
  if (items.length !== lines.length || total !== sum) items = [];
  if (Array.isArray(costs?.unitCosts) && costs.unitCosts.length === items.length
      && items.every((item, i) => costs.lineKeys?.[i] === saleLineKey(item))) {
    items.forEach((item, i) => {
      const cost = minor(costs.unitCosts[i]);
      item.unitCost = cost === null ? null : cost / 100;
    });
  }
  const complete = items.length > 0 && items.every(item => item.unitCost !== null);
  const expense = complete ? items.reduce((n, item) => n + minor(item.unitCost) * item.quantity, 0) : null;
  return {
    id: entry.id, key, date, ...(!web && { paymentRevision: entry.paymentRevision ?? 0 }),
    recordedAt: entry.createdAt?.toMillis?.() ?? (Date.parse(entry.createdAt) || 0),
    channel: web ? 'web' : entry.channel, status: web ? 'completed' : entry.status,
    customerName: entry.customerName || '', contactId: (web ? entry.customerUid || entry.uid : entry.contactId) || '',
    notes: entry.notes || '', paymentMethod: entry.paymentMethod || '',
    label: entry.orderNumber || (web ? 'WEB-' : 'V-') + entry.id.slice(-6).toUpperCase(),
    total: total / 100, items, grossProfit: Number.isSafeInteger(expense) ? (total - expense) / 100 : null,
  };
}

function paymentDay(order) {
  for (const source of [order.paymentDate, order.reconciliationDetails?.approvedAt, order.fulfillment?.inventoryAppliedAt,
    order.paidAt, order.createdAt]) {
    const date = source && costaRicaDate(source);
    if (date) return date;
  }
  return '';
}

export function salesForMonth({ orders = [], sales = [], costs = [], month, channel = '' }) {
  const overrides = new Map(costs.map(c => [c.id, c]));
  const result = new Map();
  function include(entry, web) {
    if (entry.archivedAsTest === true || !entry.id || (channel && channel !== (web ? 'web' : entry.channel))) return;
    const date = web ? paymentDay(entry) : costaRicaDate(entry.date ?? null);
    if (!date || date.slice(0, 7) !== month) return;
    const source = web && entry.itemsSummary?.length ? entry.itemsSummary : entry.items;
    const lines = Array.isArray(source) ? source : [];
    if (web ? !isPaidOrder(entry, lines) : !['completed', 'voided'].includes(entry.status)) return;
    const key = (web ? 'web_' : 'manual_') + entry.id;
    const row = buildRow(entry, web, date, key, lines, overrides.get(key));
    if (row) result.set(key, row);
  }
  for (const order of orders) include(order, true);
  for (const sale of sales) include(sale, false);
  return [...result.values()].sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt - a.recordedAt || a.key.localeCompare(b.key));
}

export function summarizeSales(rows) {
  const products = new Map();
  const channels = new Map();
  let total = 0, quantity = 0, count = 0, profit = 0, missingCosts = 0;
  for (const row of rows) {
    if (row.status !== 'completed') continue;
    const channel = channels.get(row.channel) || { channel: row.channel, count: 0, quantity: 0, total: 0 };
    channels.set(row.channel, channel);
    channel.count++;
    count++;
    channel.total += minor(row.total);
    total += minor(row.total);
    if (row.grossProfit === null) missingCosts++;
    else profit += Math.round(row.grossProfit * 100);
    for (const { productId, productName, quantity: units, lineTotal } of row.items) {
      const key = productId || productName;
      const product = products.get(key) || { productId, productName, quantity: 0, total: 0 };
      products.set(key, product);
      product.total += minor(lineTotal);
      product.quantity += units;
      quantity += units;
      channel.quantity += units;
    }
  }
  const toCRC = item => ({ ...item, total: item.total / 100 });
  return {
    total: total / 100, quantity, count, grossProfit: count > missingCosts ? profit / 100 : null, missingCosts,
    byProduct: [...products.values()].map(toCRC).sort((a, b) => b.quantity - a.quantity || b.total - a.total),
    byChannel: [...channels.values()].map(toCRC).sort((a, b) => b.total - a.total),
  };
}
