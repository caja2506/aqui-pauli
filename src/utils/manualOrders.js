import { isArchivedOrder } from './orderArchive.js';
import { costaRicaDate } from './sales.js';

export function manualNumber(sale) {
  return sale.orderNumber || 'V-' + sale.id.slice(-6).toUpperCase();
}

// Las ventas históricas ya se cobraron, pero no se conoce su estado de entrega.
export function manualStatus(sale) {
  if (sale.status === 'voided' || sale.status === 'cancelled') return 'cancelado';
  return sale.orderStatus || (sale.status === 'completed' ? 'pagado' : 'pendiente_pago');
}

function entry(record, manual) {
  const created = record.createdAt;
  const day = manual ? record.orderDate || record.date : costaRicaDate(created ?? null);
  return {
    key: (manual ? 'manual_' : 'web_') + record.id,
    manual, record, day: day || '', time: created?.toMillis?.() ?? (Date.parse(created) || 0),
    number: manual ? manualNumber(record) : record.orderNumber || 'WEB-' + record.id.slice(-6).toUpperCase(),
    status: manual ? manualStatus(record) : record.status,
    channel: manual ? record.channel : 'web',
  };
}

// Vista de trabajo únicamente. Para sumar ingresos, salesForMonth recibe las
// dos fuentes originales por separado. No copiar ventas privadas a orders.
export function orderList(web, manual, archived = false) {
  const rows = web.filter(o => isArchivedOrder(o) === archived).map(o => entry(o, false));
  if (!archived) {
    for (const sale of manual) if (!sale.archivedAsTest) rows.push(entry(sale, true));
  }
  return rows.sort((a, b) => b.day.localeCompare(a.day) || b.time - a.time || a.key.localeCompare(b.key));
}

export function needsAttention(row) {
  // Sin etapa explícita no se infiere que una venta anterior esté por preparar.
  return (row.manual && (row.record.status === 'pending' || row.record.orderStatus === 'pagado' && row.record.status === 'completed'))
    || ['pendiente_pago', 'revision_manual', 'por_preparar', 'preparando'].includes(row.status);
}

const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function filterOrders(rows, { status, channel, search }) {
  const term = normalize(search);
  return rows.filter(row => {
    const { record } = row;
    if (channel && row.channel !== channel) return false;
    if (status === 'unpaid') {
      if (['cancelado', 'expirado'].includes(row.status) ||
          !(row.manual ? record.status === 'pending' : ['pendiente', 'parcial', 'verificando', 'revision_humana'].includes(record.paymentStatus))) return false;
    } else if (row.manual && (status === 'pagado' || status === 'pendiente_pago')) {
      // Un pedido entregado todavía puede estar pendiente de cobro.
      if (record.status !== (status === 'pagado' ? 'completed' : 'pending')) return false;
    } else if (status && status !== 'archived' && row.status !== status) return false;
    if (!term) return true;
    const items = record.itemsSummary || record.items;
    return [row.number, record.customerName, record.customerEmail, record.customerPhone,
      ...(Array.isArray(items) ? items.flatMap(i => [i?.productName, i?.variantName, i?.sku]) : [])]
      .some(value => normalize(value).includes(term));
  });
}
