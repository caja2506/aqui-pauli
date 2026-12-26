import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from 'firebase/firestore';
import { auth, db } from '../firebase.js';
import { inventoryRows, selectProducts } from '../utils/inventory.js';
import { validSportswearType } from '../utils/sportswear.js';
import { salesForMonth, summarizeSales } from '../utils/sales.js';
import { saleChannels } from '../utils/saleOptions.js';
import { isSaleDecant } from '../../functions/lib/decantSale.mjs';

const incomplete = () => new Error('No se pudieron verificar todos los datos. Volvé a intentarlo.');
const confirmed = snap => !snap.metadata?.fromCache && !snap.metadata?.hasPendingWrites;

function monthly(name, month) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Revisá el mes.');
  return query(collection(db, name), where('date', '>=', month + '-01'), where('date', '<=', month + '-31'));
}

function purchaseSummary({ date, status, totalCRC, expensesCRC, items }) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || !['received', 'voided'].includes(status)
      || !Number.isFinite(totalCRC) || !Number.isFinite(expensesCRC) || !Array.isArray(items) || !items.length
      || items.some(item => !Number.isSafeInteger(item?.quantity) || item.quantity < 1)) throw incomplete();
  return { date, status, totalCRC, expensesCRC, items: items.map(({ quantity }) => ({ quantity })) };
}

export function assistantData() {
  const session = auth.currentUser;
  const uid = session?.uid;
  const current = () => !!uid && auth.currentUser === session && session.uid === uid && !session.isAnonymous;

  async function authorized() {
    if (!current()) return false;
    try {
      const role = await getDocFromServer(doc(db, 'users_roles', uid));
      return current() && confirmed(role) && role.data()?.role === 'admin';
    } catch {
      return false;
    }
  }

  // Comprobar también entre lotes. Ningún resultado parcial sale del adaptador.
  async function read(refs) {
    const result = [];
    if (!await authorized()) throw incomplete();
    for (let i = 0; i < refs.length; i += 6) {
      if (!current()) throw incomplete();
      const responses = await Promise.allSettled(refs.slice(i, i + 6).map(ref => getDocsFromServer(ref)));
      if (!await authorized() || responses.some(r => r.status !== 'fulfilled' || !confirmed(r.value))) throw incomplete();
      for (const { value } of responses) result.push(value.docs.map(d => ({ ...d.data(), id: d.id })));
    }
    return result;
  }

  async function purchases(month) {
    const [rows] = await read([monthly('admin_purchases', month)]);
    return rows.map(purchaseSummary);
  }

  async function sales(month) {
    const [manual, orders, costs] = await read([
      monthly('admin_sales', month),
      query(collection(db, 'orders'), where('paymentStatus', 'in', ['pagado', 'verificado'])),
      collection(db, 'admin_sale_costs'),
    ]);
    // Igual que useSales, solo completar los pedidos antiguos cobrados en este mes.
    const missing = orders.filter(order => !order.itemsSummary?.length && !order.items?.length);
    const legacy = salesForMonth({ orders: missing, month });
    if (legacy.length) {
      const details = await read(legacy.map(({ id }) => collection(db, 'orders', id, 'items')));
      const byId = new Map(legacy.map(({ id }, i) => [id, details[i]]));
      for (const order of missing) if (byId.has(order.id)) order.itemsSummary = byId.get(order.id);
    }
    const rows = salesForMonth({ sales: manual, orders, costs, month });
    const { count, quantity, total, grossProfit, missingCosts, byChannel } = summarizeSales(rows);
    if (byChannel.some(({ channel }) => typeof channel !== 'string' || !Object.hasOwn(saleChannels, channel))) throw incomplete();
    return { count, quantity, total, grossProfit, missingCosts,
      byChannel: byChannel.map(({ channel, count, total, quantity }) => ({ channel, count, total, quantity })) };
  }

  async function inventory({ subcategory = '', search = '', maxFree } = {}) {
    if ((subcategory && !validSportswearType(subcategory)) || typeof search !== 'string'
        || (maxFree != null && (!Number.isSafeInteger(maxFree) || maxFree < 0))) throw new Error('Revisá los filtros de inventario.');
    const [products, categories, brands = []] = await read([
      collection(db, 'products'), collection(db, 'categories'), ...(search ? [collection(db, 'brands')] : []),
    ]);
    const selected = selectProducts(products, categories, { scope: 'licras', subcategory })
      .filter(p => !isSaleDecant(p) && p.productKind !== 'perfume');
    const lists = await read(selected.map(({ id }) => collection(db, 'products', id, 'variants')));
    const variants = Object.fromEntries(selected.map(({ id }, i) => [id, lists[i]]));
    const rows = inventoryRows(selected, variants, brands.filter(b => !b.deleted), { search });
    const items = [];
    let physical = 0, reserved = 0, invalid = 0;
    for (const row of rows) {
      const { product, variant } = row;
      if (!variant || (variant.supplyType ?? product.supplyType ?? 'stock_propio') !== 'stock_propio') continue;
      if (row.kind === 'invalid') { invalid++; continue; }
      if (maxFree != null && row.free > maxFree) continue;
      physical += row.physical;
      reserved += row.reserved;
      const variantName = variant.name || Object.values(variant.attributes || {}).join(' / ') || 'Única';
      items.push({ productName: String(product.name || 'Sin nombre'), variantName: String(variantName),
        physical: row.physical, reserved: row.reserved, free: row.free });
    }
    if (!Number.isSafeInteger(physical) || !Number.isSafeInteger(reserved)) throw incomplete();
    items.sort((a, b) => a.free - b.free);
    return { count: items.length, physical, reserved, free: physical - reserved, invalid, items: items.slice(0, 15) };
  }

  return { authorized, purchases, sales, inventory };
}
