import { useEffect, useState } from 'react';
import { useCollection } from './useCollection';
import { getOrderItems } from '../services/orderService';
import { salesForMonth } from '../utils/sales';

// Los pedidos recientes ya guardan sus líneas. Consultar solo los históricos
// cobrados de este mes que no tienen el detalle en el documento principal.
function useLegacyItems(orders, month) {
  const missing = orders.filter(o => !o.itemsSummary?.length && !o.items?.length);
  const ids = JSON.stringify(salesForMonth({ orders: missing, sales: [], costs: [], month }).map(o => o.id));
  const [snapshot, setSnapshot] = useState({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (ids === '[]') return;
    let active = true;
    Promise.all(JSON.parse(ids).map(async id => [id, await getOrderItems(id)]))
      .then(entries => { if (active) setSnapshot({ ids, attempt, items: new Map(entries) }); })
      .catch(() => { if (active) setSnapshot({ ids, attempt, error: true }); });
    return () => { active = false; };
  }, [ids, attempt]);
  if (ids === '[]') return { data: orders };
  if (snapshot.ids !== ids || snapshot.attempt !== attempt) return { loading: true };
  if (snapshot.error) return { error: true, retry: () => setAttempt(n => n + 1) };
  return { data: orders.map(o => snapshot.items.has(o.id) ? { ...o, itemsSummary: snapshot.items.get(o.id) } : o) };
}

export default function useSales(month, channel) {
  const sales = useCollection('admin_sales', { whereConditions: [['date', '>=', month + '-01'], ['date', '<=', month + '-31']] });
  const orders = useCollection('orders', { whereConditions: [['paymentStatus', 'in', ['pagado', 'verificado']]] });
  const costs = useCollection('admin_sale_costs');
  const legacy = useLegacyItems(orders.data, month);
  const sources = [sales, orders, costs, legacy];
  if (sources.some(s => s.error)) return { error: true, retry: () => sources.forEach(s => s.retry?.()) };
  if (sources.some(s => s.loading)) return { loading: true };
  const rows = salesForMonth({ sales: sales.data, orders: legacy.data, costs: costs.data, month, channel });
  return { rows, costs: costs.data };
}
