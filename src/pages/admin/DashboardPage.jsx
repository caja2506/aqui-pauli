import { needsAttention, orderList } from '../../utils/manualOrders';
import { saleChannels } from '../../utils/saleOptions';
import { ORDER_STATUS_LABELS } from '../../utils/constants';
import { Link } from 'react-router-dom';
import { costaRicaDate, salesForMonth, summarizeSales } from '../../utils/sales';
import { Package, ClipboardList, Users, DollarSign, TrendingUp, ShoppingCart } from 'lucide-react';
import { useCollection } from '../../hooks/useCollection';
import { formatCRC } from '../../utils/formatters';

export default function DashboardPage() {
  const { data: products } = useCollection('products');
  const web = useCollection('orders');
  const manual = useCollection('admin_sales');
  const loading = web.loading || manual.loading;
  const error = web.error || manual.error;
  const orders = orderList(web.data, manual.data);
  const month = costaRicaDate().slice(0, 7);
  const { data: brands } = useCollection('brands');
  const { data: categories } = useCollection('categories');

  const activeProducts = products.filter(p => p.active && !p.deleted);
  const totalRevenue = loading || error ? '—'
    : formatCRC(summarizeSales(salesForMonth({ orders: web.data, sales: manual.data, month })).total);
  const pendingOrders = orders.filter(needsAttention);

  const stats = [
    { icon: Package, label: 'Productos Activos', value: activeProducts.length, color: 'indigo' },
    { icon: ClipboardList, label: 'Pedidos Pendientes', value: loading || error ? '—' : pendingOrders.length, color: 'amber' },
    { icon: DollarSign, label: 'Ventas del mes sin envío', value: totalRevenue, color: 'green' },
    { icon: ShoppingCart, label: 'Pedidos', value: loading || error ? '—' : orders.length, color: 'rose' },
    { icon: TrendingUp, label: 'Marcas', value: brands.length, color: 'blue' },
    { icon: Users, label: 'Categorías', value: categories.length, color: 'pink' },
  ];

  const colorClasses = {
    indigo: 'bg-rose-50 text-rose-600 border-rose-100',
    amber: 'bg-amber-50 text-amber-600 border-amber-100',
    green: 'bg-green-50 text-green-600 border-green-100',
    purple: 'bg-rose-50 text-rose-600 border-rose-100',
    blue: 'bg-blue-50 text-blue-600 border-blue-100',
    pink: 'bg-rose-50 text-rose-600 border-rose-100',
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
        <h2 className="font-black text-2xl text-slate-800 tracking-tight">Dashboard</h2>
        <Link className="text-sm font-semibold text-rose-700 hover:underline" to="/admin/pedidos/resumen">Ver ventas y ganancias del mes →</Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {stats.map((stat, i) => (
          <div key={i} className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-4">
            <div className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${colorClasses[stat.color]}`}>
              <stat.icon className="w-7 h-7" />
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{stat.label}</p>
              <p className="text-2xl font-black text-slate-900 tracking-tight mt-0.5">{stat.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Recent Orders */}
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="p-4 sm:p-6 flex items-center justify-between gap-2 border-b border-slate-100">
          <h3 className="font-black text-lg text-slate-800">Pedidos recientes</h3>
          <Link to="/admin/pedidos" className="font-bold text-sm text-rose-700">Ver todos →</Link>
        </div>
        {error ? <p role="alert" className="p-5 text-sm text-red-700">No se pudo verificar la lista de pedidos.
          <button type="button" className="ml-3 font-bold" onClick={() => { web.retry(); manual.retry(); }}>Reintentar</button></p>
        : loading ? <p role="status" className="p-5 text-sm">Cargando pedidos…</p>
        : orders.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {orders.slice(0, 5).map(({ key, record, status, number, channel, manual: external }) => (
              <li key={key}>
                <Link to="/admin/pedidos" state={{ orderNumber: number }}
                  className="flex items-center justify-between gap-3 p-4 sm:px-6 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-600"><span className="font-mono font-bold text-rose-700">{number}</span> · {saleChannels[channel]}</p>
                    <p className="text-sm font-semibold truncate">{record.customerName || 'Sin cliente'}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-bold tabular-nums">{formatCRC(record.total)}</p>
                    <p className="text-xs text-slate-600">{ORDER_STATUS_LABELS[status] || status}</p>
                    {external && record.status === 'pending' && status !== 'pendiente_pago' && <p className="text-xs text-amber-800">Por cobrar</p>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : <div className="p-8 text-center text-sm text-slate-500">Aún no hay pedidos</div>}
      </div>
    </div>
  );
}
