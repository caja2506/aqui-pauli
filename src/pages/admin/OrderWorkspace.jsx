import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Check, ClipboardList, ChartColumn, Plus, X } from 'lucide-react';
import SaleForm from '../../components/admin/SaleForm';
import usePageTitle from '../../hooks/usePageTitle';
import { formatCRC } from '../../utils/formatters';
import { manualNumber } from '../../utils/manualOrders';
import OrdersPage from './OrdersPage';
import SalesPage from './SalesPage';

const home = '/admin/pedidos';
const create = home + '/nuevo';
const report = home + '/resumen';

export default function OrderWorkspace() {
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const [notice, setNotice] = useState('');
  const path = pathname.replace(/\/$/, '');
  const reporting = path === report;
  usePageTitle((reporting ? 'Ventas del mes' : path === create ? 'Nuevo pedido' : 'Pedidos') + ' | Aquí Pauli');

  // Los favoritos de Ventas y los accesos antiguos de CRM e Inventario siguen funcionando.
  if (path === '/admin/ventas') return <Navigate replace to={state?.newSale ? create : report} state={state}/>;

  function back(message = '') {
    setNotice(message);
    navigate(home, { replace: true });
    document.getElementById('admin-content')?.scrollTo(0, 0);
  }

  if (path === create) return <SaleForm initial={{ contactId: state?.contactId, productId: state?.productId, variantId: state?.variantId }}
    onCancel={() => back()} onSaved={result => {
      const code = manualNumber({ id: result.saleId });
      const amount = formatCRC(result.total);
      if (result.status === 'pending') back(code + ' · Unidades reservadas. Quedan ' + amount + ' por cobrar.');
      else if (result.status === 'completed') back(code + ' · Pago de ' + amount + ' registrado. Inventario actualizado.');
      else back(code + ' · El pedido ya estaba cerrado.');
    }}/>;

  return <div className="mx-auto max-w-6xl space-y-4">
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <h1 className="text-2xl font-black tracking-tight text-slate-900">Pedidos</h1>
      <Link to={create} onClick={() => setNotice('')}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-rose-600 px-3 sm:px-4 text-sm font-bold text-white hover:bg-rose-700">
        <Plus size={18}/> Nuevo pedido
      </Link>
    </div>
    <nav aria-label="Pedidos y ventas" className="flex rounded-xl bg-slate-200/70 p-1 sm:w-fit">
      {[[home, 'Pedidos', ClipboardList], [report, 'Ventas del mes', ChartColumn]].map(([to, label, Icon]) =>
        <Link key={to} to={to} onClick={() => setNotice('')} aria-current={path === to ? 'page' : undefined}
          className={'flex items-center justify-center gap-1.5 flex-1 sm:flex-auto min-h-10 rounded-lg px-2 sm:px-5 font-bold text-sm whitespace-nowrap ' +
            (path === to ? 'bg-white text-rose-700 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>
          <Icon size={16}/>{label}
        </Link>)}
    </nav>
    {notice && !reporting && <div role="status" className="flex gap-2 items-center bg-emerald-50 p-3 rounded-xl text-sm text-emerald-900">
      <Check className="size-4 shrink-0"/><span className="flex-1">{notice}</span>
      <button aria-label="Cerrar aviso" onClick={() => setNotice('')} className="p-1"><X size={17}/></button>
    </div>}
    {reporting ? <SalesPage/> : <OrdersPage initialSearch={state?.orderNumber || ''}/>}
  </div>;
}
