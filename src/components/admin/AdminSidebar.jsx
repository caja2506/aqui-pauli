import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Tag, FolderTree, Package, ClipboardList, Boxes, ReceiptText, PackagePlus,
  Users, LogOut, Shield, ShoppingBag, ArrowLeft, Menu, X, Truck, Gift,
  MessageCircle, ChartColumn, Calculator, PanelLeftClose, PanelLeftOpen,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useRole } from '../../contexts/RoleContext';

const NAV_ITEMS = [
  { to: '/admin', icon: LayoutDashboard, label: 'Dashboard', short: 'Inicio', exact: true },
  { to: '/admin/inventario', icon: Boxes, label: 'Inventario' },
  { to: '/admin/compras', icon: PackagePlus, label: 'Compras' },
  { to: '/admin/ventas', icon: ReceiptText, label: 'Ventas' },
  { to: '/admin/asistente', icon: MessageCircle, label: 'Asistente' },
  { to: '/admin/consultas', icon: ChartColumn, label: 'Consultas' },
  { to: '/admin/marcas', icon: Tag, label: 'Marcas' },
  { to: '/admin/categorias', icon: FolderTree, label: 'Categorías' },
  { to: '/admin/productos', icon: Package, label: 'Productos' },
  { to: '/admin/precios', icon: Calculator, label: 'Precios' },
  { to: '/admin/pedidos', icon: ClipboardList, label: 'Pedidos' },
  { to: '/admin/crm', icon: Users, label: 'CRM' },
  { to: '/admin/envios', icon: Truck, label: 'Envíos' },
  { to: '/admin/sorteo', icon: Gift, label: 'Sorteo' },
];

export default function AdminSidebar() {
  const { user, signOut } = useAuth();
  return <AdminNavigation key={user.uid} user={user} signOut={signOut} />;
}

function AdminNavigation({ user, signOut }) {
  const { role } = useRole();
  const location = useLocation();
  const navigate = useNavigate();
  const drawer = useRef(null);
  const storageKey = `aquipauli:admin:rail-hidden:${user.uid}`;
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === 'true';
    } catch {
      return false;
    }
  });

  function toggleRail() {
    setHidden(!hidden);
    try {
      localStorage.setItem(storageKey, String(!hidden));
    } catch {
      // Sin almacenamiento, mantener la preferencia durante esta sesión.
    }
  }

  const current = NAV_ITEMS.find(item =>
    location.pathname === item.to || (!item.exact && location.pathname.startsWith(item.to + '/'))
  );
  const openDrawer = () => drawer.current.showModal();
  const closeDrawer = () => drawer.current.close();

  // También cubrir Atrás/Adelante del navegador.
  useEffect(() => {
    if (drawer.current.open) drawer.current.close();
  }, [location.key]);

  const handleSignOut = async () => {
    closeDrawer();
    await signOut();
    navigate('/');
  };

  function links(compact) {
    return NAV_ITEMS.map(item => {
      const active = item === current;
      return (
        <Link
          key={item.to}
          to={item.to}
          aria-current={active ? 'page' : undefined}
          title={compact ? item.label : undefined}
          onClick={compact ? undefined : closeDrawer}
          className={`relative flex items-center rounded-xl transition-colors ${compact
            ? 'flex-col justify-center gap-1 py-2 text-[10px] leading-tight font-semibold'
            : 'gap-3 px-4 py-3 text-sm font-bold'
          } ${active
            ? 'bg-rose-50 text-rose-700'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          {active && compact && <span className="absolute left-0 h-5 w-[3px] rounded-r-full bg-rose-600" />}
          <item.icon aria-hidden="true" size={compact ? 18 : 20} />
          {compact && item.short ? item.short : item.label}
        </Link>
      );
    });
  }

  const menuButton = (
    <button
      type="button"
      aria-label="Abrir menú"
      aria-haspopup="dialog"
      onClick={openDrawer}
      className="flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-rose-50 hover:text-rose-700"
    >
      <Menu size={22} />
    </button>
  );

  return (
    <>
      {!hidden && (
        <aside className="admin-rail hidden w-[72px] shrink-0 flex-col items-center border-r border-slate-200 bg-white py-2 md:flex">
          {menuButton}
          <nav aria-label="Accesos rápidos" className="my-2 w-full flex-1 space-y-1 overflow-y-auto overscroll-contain border-y border-slate-100 px-1 py-2 [scrollbar-width:none]">
            {links(true)}
          </nav>
          <button
            type="button"
            onClick={toggleRail}
            title="Ocultar barra lateral"
            aria-label="Ocultar barra lateral"
            className="flex w-16 flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-semibold text-slate-600 hover:bg-slate-100"
          >
            <PanelLeftClose size={18} /> Ocultar
          </button>
        </aside>
      )}

      <header className={`flex shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-2 py-1 ${hidden ? '' : 'md:hidden'}`}>
        {menuButton}
        <span className="min-w-0 flex-1 truncate text-sm font-bold">{current?.label || 'Admin'}</span>
        {current?.to === '/admin/inventario' ? (
          <Link to="/admin/ventas" className="flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-xs font-bold text-rose-700 hover:bg-rose-50 md:hidden">
            <ReceiptText size={17} /> Ventas
          </Link>
        ) : (
          <Link to="/admin/inventario" className="flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-xs font-bold text-rose-700 hover:bg-rose-50 md:hidden">
            <Boxes size={17} /> Inventario
          </Link>
        )}
        {hidden && (
          <button
            type="button"
            onClick={toggleRail}
            className="hidden min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100 md:flex"
          >
            <PanelLeftOpen size={18} /> Mostrar barra lateral
          </button>
        )}
      </header>

      <dialog
        ref={drawer}
        aria-label="Menú de administración"
        onClick={event => { if (event.target === event.currentTarget) closeDrawer(); }}
        className={`fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 max-w-[88vw] bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/30 motion-safe:transition motion-safe:duration-200 starting:-translate-x-3 starting:opacity-0 ${hidden ? '' : 'md:left-[72px]'}`}
      >
        <div className="flex h-full flex-col overflow-y-auto overscroll-contain">
          <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
            <ShoppingBag className="text-rose-600" size={22} />
            <span className="flex-1 text-lg font-black tracking-tight">Aquí Pauli</span>
            <button type="button" onClick={closeDrawer} aria-label="Cerrar menú" className="rounded-xl p-3 text-slate-600 hover:bg-slate-100">
              <X size={20} />
            </button>
          </div>
          <nav aria-label="Administración" className="flex-1 space-y-1 p-3">
            {links(false)}
            <Link to="/" onClick={closeDrawer} className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold text-slate-600 hover:bg-slate-100">
              <ArrowLeft size={20} /> Ir a la tienda
            </Link>
          </nav>

          <div className="space-y-3 border-t border-slate-100 p-4">
            <div className="flex items-center gap-3">
              {user.photoURL ? (
                <img src={user.photoURL} alt="" className="size-8 shrink-0 rounded-full" referrerPolicy="no-referrer" />
              ) : (
                <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-rose-600 text-xs font-bold text-white">
                  {(user.displayName || user.email || '?')[0].toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold">{user.displayName || 'Admin'}</p>
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-rose-700">
                  <Shield size={12} /> {role || 'admin'}
                </span>
              </div>
            </div>
            <button type="button" onClick={handleSignOut} className="flex w-full items-center justify-center gap-2 rounded-xl px-3 py-3 text-xs font-bold text-slate-600 hover:bg-slate-100">
              <LogOut size={16} /> Cerrar sesión
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
