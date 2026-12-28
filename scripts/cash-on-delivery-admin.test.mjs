// Render real customer/admin screens and invoke their actual handlers. All
// network, Firestore and cash-recording operations are isolated local mocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { transformWithEsbuild } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const abs = relative => path.join(root, relative);
const ADMIN = 'src/pages/admin/OrdersPage.jsx';
const CUSTOMER = 'src/pages/store/MyOrdersPage.jsx';
const DASHBOARD = 'src/pages/admin/DashboardPage.jsx';
const WORKSPACE = 'src/pages/admin/OrderWorkspace.jsx';
const MANUAL = 'src/components/admin/ManualOrderCard.jsx';
const compiled = new Map(await Promise.all([
  ADMIN, CUSTOMER, MANUAL, DASHBOARD, WORKSPACE, 'src/utils/manualOrders.js', 'src/utils/saleOptions.js', 'src/utils/sales.js',
  'src/components/checkout/OrderPromotion.jsx', 'src/components/ui/ConfirmDialog.jsx',
  'src/components/ui/StatusBadge.jsx', 'src/components/ui/EmptyState.jsx',
  'src/utils/constants.js', 'src/utils/formatters.js', 'src/utils/orderArchive.js',
].map(async relative => {
  const filename = abs(relative);
  const { code } = await transformWithEsbuild(await readFile(filename, 'utf8'), filename,
    { loader: filename.endsWith('.jsx') ? 'jsx' : 'js', jsx: 'automatic', format: 'cjs', target: 'es2022' });
  return [filename, code];
})));

const baseOrder = {
  id: 'cod-test', orderNumber: 'AP-COD-TEST', customerName: 'Cliente de prueba',
  paymentMethod: 'contra_entrega', paymentStatus: 'pendiente', status: 'pendiente_pago',
  total: 52000, subtotal: 52000, shippingCost: 0, createdAt: '2026-10-30T12:00:00Z',
  itemsSummary: [{ productId: 'perfume', variantId: '100ml', productName: 'Perfume',
    variantName: '100 ml', price: 52000, quantity: 1, supplyType: 'stock_propio', lineTotal: 52000 }],
};
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const childText = node => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(childText).join('');
  return React.isValidElement(node) ? childText(node.props.children) : '';
};

function fixture({ relative = ADMIN, url = '/admin/pedidos', collectionState = {}, orders = [baseOrder], sales = [], changeManual = async () => {}, callable = async () => ({ data: { success: true } }), updateStatus = async () => {} } = {}) {
  const calls = { callable: [], status: [], firestoreWrites: [] };
  const slots = [];
  let hookIndex = 0;
  let elements = [];
  let dialogs = [];
  let html = '';
  const forbidden = name => () => { throw new Error(`External operation forbidden: ${name}`); };
  const modules = new Map([
    [abs('src/components/admin/SaleForm.js'), { __esModule: true, default: () => 'Formulario manual' }],
    [abs('src/pages/admin/SalesPage.js'), { __esModule: true, default: () => 'Resumen de ventas' }],
    [abs('src/hooks/usePageTitle.js'), { __esModule: true, default() {} }],
    [abs('src/firebase.js'), { db: {}, functions: {} }],
    [abs('src/hooks/useCollection.js'), { useCollection: name => ({
      data: name === 'orders' ? orders : name === 'admin_sales' ? sales : [], loading: false, ...collectionState,
    }) }],
    [abs('src/services/salesService.js'), { manageSale: changeManual, saleError: error => error.message }],
    [abs('src/contexts/AuthContext.js'), { useAuth: () => ({ user: { uid: 'customer' }, loading: false }) }],
    [abs('src/services/orderService.js'), { updateOrderStatus: async (...args) => { calls.status.push(args); return updateStatus(...args); } }],
  ]);
  const cache = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename);
    if (cache.has(filename)) return cache.get(filename).exports;
    assert.ok(compiled.has(filename), `Unexpected import: ${path.relative(root, filename)}`);
    const module = { exports: {} }; cache.set(filename, module);
    const localRequire = name => {
      if (name === 'react' && [abs(ADMIN), abs(CUSTOMER), abs(MANUAL)].includes(filename)) return {
        ...React,
        useState(initial) {
          const index = hookIndex++;
          if (!Object.hasOwn(slots, index)) slots[index] = filename === abs(CUSTOMER)
            ? (index === 0 ? orders : index === 1 ? false : initial)
            : (typeof initial === 'function' ? initial() : initial);
          return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
        },
        useRef(initial) {
          const index = hookIndex++;
          if (!Object.hasOwn(slots, index)) slots[index] = { current: initial };
          return slots[index];
        },
        useEffect() {},
      };
      if (name === 'react/jsx-runtime') {
        const runtime = require(name);
        return { ...runtime, ...Object.fromEntries(['jsx', 'jsxs'].map(key => [key, (type, props, ...rest) => {
          if (typeof type === 'string') elements.push({ type, props });
          if (typeof type === 'function' && props?.onConfirm && props?.onClose) dialogs.push(props);
          return runtime[key](type, props, ...rest);
        }])) };
      }
      if (['react', 'react-router-dom', 'lucide-react'].includes(name)) return require(name);
      if (name === 'firebase/functions') return { httpsCallable: (_functions, endpoint) => async data => {
        calls.callable.push({ endpoint, data }); return callable(data);
      } };
      if (name === 'firebase/firestore') return {
        collection: forbidden('collection'), getDocs: forbidden('getDocs'), doc: forbidden('doc'),
        query: forbidden('query'), where: forbidden('where'), orderBy: forbidden('orderBy'),
        updateDoc: (...args) => { calls.firestoreWrites.push(args); throw new Error('Direct Firestore write forbidden'); },
      };
      assert.ok(name.startsWith('.'), `Unexpected dependency: ${name}`);
      const target = path.resolve(path.dirname(filename), name);
      const resolved = (path.extname(target) ? [target] : [`${target}.js`, `${target}.jsx`])
        .find(candidate => modules.has(candidate) || compiled.has(candidate));
      assert.ok(resolved, `Unresolved import: ${name}`);
      return load(resolved);
    };
    new Function('require', 'module', 'exports', compiled.get(filename))(localRequire, module, module.exports);
    return module.exports;
  }
  const Component = load(abs(relative)).default;
  function render() {
    hookIndex = 0; elements = []; dialogs = [];
    html = renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: [url] }, React.createElement(Component)));
    return html;
  }
  render();
  return {
    calls, render,
    get html() { return html; },
    get elements() { return elements; },
    get dialog() { return dialogs.find(dialog => dialog.isOpen); },
    button(label) { return elements.find(element => element.type === 'button' && childText(element.props.children).trim() === label)?.props; },
    payment(number = 'V-567890') { return elements.find(element => element.type === 'select' && element.props['aria-label'] === 'Pago del pedido ' + number)?.props; },
    selector(order = orders[0]) { return elements.find(element => element.type === 'select' && element.props['aria-label'] === `Estado del pedido ${order.orderNumber}`)?.props; },
    async expand(order = orders[0]) {
      const card = elements.find(element => element.props['data-testid'] === `order-summary-${order.id}`);
      assert.ok(card); await card.props.onClick(); render();
    },
  };
}

test('Mis Pedidos explica efectivo al recibir y no solicita comprobante para contra entrega', () => {
  const page = fixture({ relative: CUSTOMER });
  assert.match(text(page.html), /Contra entrega \(efectivo\)/);
  assert.match(text(page.html), /Pagás ₡52 000 en efectivo al recibir tu pedido/);
  assert.doesNotMatch(page.html, /Enviar Comprobante|Envío mi comprobante/);
});

test('Mis Pedidos distingue efectivo cobrado y cancelación sin volver a pedir el monto', () => {
  for (const paymentStatus of ['pagado', 'verificado']) {
    const page = fixture({ relative: CUSTOMER, orders: [{ ...baseOrder, paymentStatus, status: 'entregado' }] });
    assert.match(text(page.html), /El pago en efectivo ya está registrado/);
    assert.doesNotMatch(text(page.html), /Pagás.*al recibir|Enviar Comprobante/);
  }
  const cancelled = fixture({ relative: CUSTOMER, orders: [{ ...baseOrder, status: 'cancelado', remainingTotal: 0 }] });
  assert.match(text(cancelled.html), /No tenés un cobro contra entrega pendiente/);
  assert.doesNotMatch(text(cancelled.html), /Pagás.*al recibir|Enviar Comprobante/);
});

test('Mis Pedidos conserva comprobante para SINPE pendiente', () => {
  const page = fixture({ relative: CUSTOMER, orders: [{ ...baseOrder, paymentMethod: 'sinpe' }] });
  assert.match(text(page.html), /Enviar Comprobante por WhatsApp/);
  assert.doesNotMatch(page.html, /my-order-cash-on-delivery/);
});

test('admin ofrece confirmar efectivo explícitamente y no ofrece Pagado ni pide comprobante', async () => {
  const page = fixture(); await page.expand();
  assert.ok(page.button('Confirmar efectivo recibido'));
  assert.match(text(page.html), /Cobrar ₡52 000 en efectivo al entregar/);
  assert.doesNotMatch(page.html, /Sin comprobante recibido/);
  const options = React.Children.toArray(page.selector().children).map(option => option.props.value);
  assert.ok(!options.includes('pagado'));
  assert.ok(!options.includes('revision_manual'));
  assert.ok(options.includes('cancelado'));
  assert.doesNotMatch(page.html, /title="Eliminar pedido"/);
  page.button('Confirmar efectivo recibido').onClick(); page.render();
  assert.match(page.dialog.message, /ya recibiste ₡52\s000 en efectivo/);
  assert.match(page.dialog.message, /AP-COD-TEST/);
  assert.equal(page.calls.callable.length, 0, 'opening the confirmation never records payment');
});

test('confirmar efectivo usa callable, bloquea doble toque y no escribe datos financieros directamente', async () => {
  let complete;
  const page = fixture({ callable: () => new Promise(resolve => { complete = resolve; }) });
  await page.expand(); page.button('Confirmar efectivo recibido').onClick(); page.render();
  const confirm = page.dialog.onConfirm;
  const pending = confirm(); await confirm();
  assert.deepEqual(page.calls.callable, [{ endpoint: 'manageCashOnDeliveryOrder', data: { orderId: 'cod-test', action: 'confirm_payment' } }]);
  page.render();
  assert.match(text(page.html), /Registrando efectivo recibido/);
  assert.equal(page.button('Registrando…').disabled, true);
  assert.equal(page.selector().disabled, true);
  complete({ data: { success: true } }); await pending;
  page.render();
  assert.deepEqual(page.calls.firestoreWrites, []);
  assert.deepEqual(page.calls.status, []);
});

test('un fallo al registrar efectivo se muestra y permite reintentar sin fingir pago exitoso', async () => {
  const page = fixture({ callable: async () => { throw new Error('La reserva requiere revisión.'); } });
  await page.expand(); page.button('Confirmar efectivo recibido').onClick(); page.render();
  await page.dialog.onConfirm(); page.render();
  assert.match(page.html, /role="alert"[^>]*>La reserva requiere revisión\./);
  assert.equal(page.button('Confirmar efectivo recibido').disabled, false);
  assert.doesNotMatch(page.html, /Pago en efectivo registrado/);
  assert.deepEqual(page.calls.firestoreWrites, []);
});

test('cancelar contra entrega requiere confirmación y libera por callable; preparar conserva el flujo existente', async () => {
  const page = fixture();
  page.selector().onChange({ stopPropagation() {}, target: { value: 'cancelado' } }); page.render();
  assert.match(page.dialog.message, /Se liberará el stock reservado/);
  assert.match(page.dialog.message, /Cancelá solo si los productos siguen en la tienda o ya fueron devueltos; volverán a estar disponibles para la venta/);
  assert.equal(page.calls.callable.length, 0);
  await page.dialog.onConfirm();
  assert.deepEqual(page.calls.callable, [{ endpoint: 'manageCashOnDeliveryOrder', data: { orderId: 'cod-test', action: 'cancel' } }]);
  assert.deepEqual(page.calls.status, []);
  page.selector().onChange({ stopPropagation() {}, target: { value: 'preparando' } });
  assert.deepEqual(page.calls.status, [['cod-test', 'preparando']]);
  assert.deepEqual(page.calls.firestoreWrites, []);
});

test('contra entrega ofrece solo el estado actual y los posteriores; no retrocede ni usa revisión o Pagado', async () => {
  const progress = ['pendiente_pago', 'por_preparar', 'preparando', 'enviado', 'entregado'];
  for (let index = 0; index < progress.length; index += 1) {
    for (const paymentStatus of ['pendiente', 'pagado']) {
      const page = fixture({ orders: [{ ...baseOrder, status: progress[index], paymentStatus }] });
      const options = React.Children.toArray(page.selector().children).map(option => option.props.value);
      assert.deepEqual(options, [...progress.slice(index),
        ...(paymentStatus === 'pendiente' && progress[index] !== 'entregado' ? ['cancelado'] : [])]);
      for (const disallowed of [...progress.slice(0, index), 'revision_manual', 'pagado']) {
        await page.selector().onChange({ stopPropagation() {}, target: { value: disallowed } });
      }
      page.render();
      assert.deepEqual(page.calls.status, []);
      assert.deepEqual(page.calls.callable, []);
      assert.equal(page.dialog, undefined);
      assert.doesNotMatch(page.html, /title="Eliminar pedido"/);
    }
  }
  const cancelled = fixture({ orders: [{ ...baseOrder, status: 'cancelado' }] });
  assert.deepEqual(React.Children.toArray(cancelled.selector().children).map(option => option.props.value), ['cancelado']);
  assert.equal(cancelled.selector().disabled, true);
  await cancelled.selector().onChange({ stopPropagation() {}, target: { value: 'preparando' } });
  assert.deepEqual(cancelled.calls.status, []);
});

test('el error de cambio de estado es visible y vuelve a habilitar el control sin cambiar finanzas', async () => {
  const page = fixture({ updateStatus: async () => { throw new Error('No se pudo actualizar el estado.'); } });
  await page.expand();
  await page.selector().onChange({ stopPropagation() {}, target: { value: 'preparando' } });
  page.render();
  assert.match(page.html, /role="alert"[^>]*>No se pudo actualizar el estado\./);
  assert.equal(page.selector().value, 'pendiente_pago');
  assert.equal(page.selector().disabled, false);
  assert.equal(page.button('Confirmar efectivo recibido').disabled, false);
  assert.deepEqual(page.calls.status, [['cod-test', 'preparando']]);
  assert.deepEqual(page.calls.callable, []);
  assert.deepEqual(page.calls.firestoreWrites, []);
});

test('un cambio de estado pendiente bloquea doble cambio y confirmación de efectivo concurrente', async () => {
  let complete;
  const page = fixture({ updateStatus: () => new Promise(resolve => { complete = resolve; }) });
  await page.expand();
  const selector = page.selector();
  const confirmCash = page.button('Confirmar efectivo recibido');
  const pending = selector.onChange({ stopPropagation() {}, target: { value: 'preparando' } });
  await selector.onChange({ stopPropagation() {}, target: { value: 'enviado' } });
  confirmCash.onClick(); page.render();
  assert.equal(page.dialog, undefined);
  assert.equal(page.selector().disabled, true);
  assert.equal(page.button('Confirmar efectivo recibido').disabled, true);
  assert.match(text(page.html), /Actualizando estado del pedido/);
  assert.deepEqual(page.calls.status, [['cod-test', 'preparando']]);
  assert.deepEqual(page.calls.callable, []);
  complete(); await pending; page.render();
  assert.equal(page.selector().disabled, false);
});

test('admin no vuelve a cobrar pagados/cancelados y permite acreditar un entregado todavía pendiente', async () => {
  for (const changes of [{ paymentStatus: 'pagado' }, { paymentStatus: 'verificado' }, { status: 'cancelado' }]) {
    const page = fixture({ orders: [{ ...baseOrder, ...changes }] }); await page.expand();
    assert.ok(!page.button('Confirmar efectivo recibido'));
    page.selector().onChange({ stopPropagation() {}, target: { value: 'pagado' } }); page.render();
    assert.equal(page.dialog, undefined);
    assert.deepEqual(page.calls.callable, []);
  }
  const delivered = fixture({ orders: [{ ...baseOrder, status: 'entregado' }] }); await delivered.expand();
  assert.ok(delivered.button('Confirmar efectivo recibido'));
  assert.ok(!React.Children.toArray(delivered.selector().children).some(option => option.props.value === 'cancelado'));
  delivered.selector().onChange({ stopPropagation() {}, target: { value: 'cancelado' } }); delivered.render();
  assert.equal(delivered.dialog, undefined);
});

test('admin conserva opciones y aprobación manual de los otros métodos', async () => {
  const page = fixture({ orders: [{ ...baseOrder, paymentMethod: 'sinpe', paymentStatus: 'verificando' }] }); await page.expand();
  assert.ok(page.button('Aprobar'));
  assert.ok(!page.button('Confirmar efectivo recibido'));
  assert.match(page.html, /title="Eliminar pedido"/);
  assert.ok(React.Children.toArray(page.selector().children).some(option => option.props.value === 'pagado'));
  page.selector().onChange({ stopPropagation() {}, target: { value: 'enviado' } });
  assert.deepEqual(page.calls.status, [['cod-test', 'enviado']]);
  assert.deepEqual(page.calls.callable, []);
});

test('las pruebas archivadas salen de Pedidos y del conteo sin ocultar registros nuevos', () => {
  const old = { ...baseOrder, id: 'old', orderNumber: 'PRUEBA-ANTERIOR', archivedAsTest: true };
  const page = fixture({ orders: [old, baseOrder] });
  assert.match(text(page.html), /1 pedido en total/);
  assert.match(text(page.html), /AP-COD-TEST/);
  assert.doesNotMatch(page.html, /PRUEBA-ANTERIOR/);
  assert.match(text(fixture({ orders: [old] }).html), /0 pedidos en total/);
});

test('un intento Tilopay de prueba no ofrece envío, aprobación, edición de cliente ni eliminación', async () => {
  const page = fixture({ orders: [{ ...baseOrder, paymentMethod: 'tilopay', status: 'por_preparar',
    paymentStatus: 'verificando', tilopay: { mode: 'test' } }] });
  assert.ok(page.selector().disabled);
  await page.selector().onChange({ stopPropagation() {}, target: { value: 'enviado' } });
  assert.deepEqual(page.calls.status, []);
  await page.expand();
  assert.doesNotMatch(page.html, /title="Eliminar pedido"|title="Editar pedido"/);
  assert.match(page.html, /Editar notas del pedido/);
  assert.ok(!page.button('Aprobar'));
});

test('un Tilopay conciliado y aplicado permite envío y entrega en orden, y explica una denegación', async () => {
  const approved = { ...baseOrder, paymentMethod: 'tilopay', paymentStatus: 'pagado',
    paymentTransactionId: 't', reconciliationResult: 'tilopay_consult',
    tilopay: { status: 'approved', paidAttemptKey: 'a', attemptsById: {
      a: { mode: 'live', status: 'approved', financialEvidence: 'captured', schemaVersion: 2, idTilopay: 't' },
    } }, fulfillment: { version: 1, state: 'applied', paidAttemptKey: 'a', paymentTransactionId: 't' } };
  for (const [status, next] of [['por_preparar', 'enviado'], ['enviado', 'entregado']]) {
    const page = fixture({ orders: [{ ...approved, status }], updateStatus: async () => {
      throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    } });
    assert.deepEqual(React.Children.toArray(page.selector().children).map(o => o.props.value), [status, next]);
    await page.selector().onChange({ stopPropagation() {}, target: { value: next } });
    page.render();
    assert.match(page.html, /No se permite este cambio/);
    assert.doesNotMatch(page.html, /insufficient permissions/);
  }
});

test('un error de lectura o una carga pendiente no simulan una lista en cero', () => {
  for (const collectionState of [{ loading: true }, { error: new Error('permission-denied') }]) {
    const page = fixture({ orders: [], collectionState });
    assert.doesNotMatch(page.html, /0 pedidos en total|Sin pedidos/);
    assert.match(page.html, collectionState.loading ? /Cargando pedidos/ : /Volver a intentar/);
  }
});

test('Archivados permite buscar y consultar los pedidos sin editarlos ni operar pagos', async () => {
  const transfer = { ...baseOrder, id: 'old', paymentMethod: 'sinpe', paymentStatus: 'verificando',
    orderNumber: 'PRUEBA-001', archivedAsTest: true };
  const cash = { ...baseOrder, id: 'cash', orderNumber: 'PRUEBA-002', archivedAsTest: true };
  const tilopay = { ...baseOrder, id: 'gateway', orderNumber: 'PRUEBA-003', paymentMethod: 'tilopay',
    paymentStatus: 'verificando', status: 'revision_manual', archivedPendingReview: true,
    inventoryReservation: { state: 'reserved' }, tilopay: { mode: 'live', attemptsById: { a: { mode: 'live', status: 'pending_reconciliation' } } } };
  const page = fixture({ orders: [baseOrder, transfer, cash, tilopay] });
  const change = (type, value) => {
    const control = page.elements.find(el => el.type === type && (type === 'select'
      ? el.props['aria-label'] === 'Filtrar pedidos' : el.props.placeholder?.startsWith('Buscar')));
    control.props.onChange({ target: { value } });
    page.render();
  };
  assert.match(text(page.html), /1 pedido en total/);
  assert.doesNotMatch(page.html, /PRUEBA-00/);
  change('select', 'archived');
  assert.match(text(page.html), /3 pedidos archivados · Solo lectura/);
  assert.match(text(page.html), /reserva sigue protegida mientras Tilopay verifica/);
  assert.doesNotMatch(page.html, /AP-COD-TEST/);
  for (const order of [transfer, cash, tilopay]) {
    assert.equal(page.selector(order), undefined);
    await page.expand(order);
    assert.match(text(page.html), /Perfume/);
    assert.doesNotMatch(page.html, /title="Editar|title="Eliminar|Aprobar|Rechazar|Confirmar efectivo recibido/);
  }
  change('input', 'prueba-001');
  assert.match(page.html, /PRUEBA-001/);
  assert.doesNotMatch(page.html, /PRUEBA-002|PRUEBA-003/);
  change('input', '');
  change('select', '');
  assert.match(page.html, /AP-COD-TEST/);
  assert.doesNotMatch(page.html, /PRUEBA-00/);
  assert.deepEqual(page.calls, { callable: [], status: [], firestoreWrites: [] });
});

const pendingSale = {
  id: 'abcdefghij1234567890', channel: 'whatsapp', paymentMethod: 'sinpe', customerName: 'María',
  contactId: 'crm-a', date: '2025-04-01', notes: 'Empacar para regalo', status: 'pending',
  items: [{ productName: 'Licra negra', variantName: 'M', quantity: 1, price: 8500 }], total: 8500,
};

test('Pedidos intercala tienda y manuales, conserva anulados y filtra por canal', () => {
  const sales = [pendingSale, { ...pendingSale, id: 'old', status: 'completed', channel: 'presencial' },
    { ...pendingSale, id: 'vv', status: 'voided' }];
  const page = fixture({ sales });
  assert.match(text(page.html), /4 pedidos en total/);
  assert.match(text(page.html), /Tienda web/);
  assert.match(text(page.html), /Venta anulada/);
  assert.equal(page.selector({ orderNumber: 'V-OLD' }).value, 'pagado');
  assert.equal(page.selector({ orderNumber: 'V-VV' }), undefined);
  assert.ok(page.html.indexOf(baseOrder.orderNumber) < page.html.indexOf('V-567890'));
  const channel = page.elements.find(e => e.props['aria-label'] === 'Canal del pedido');
  channel.props.onChange({ target: { value: 'presencial' } });
  page.render();
  assert.match(text(page.html), /1 de 4 pedidos/);
  assert.doesNotMatch(page.html, /V-567890|AP-COD-TEST/);
  assert.match(page.html, /V-OLD/);
});

test('una venta histórica avanza en preparación con el mismo ID sin volver a cobrar ni escribir en orders', async () => {
  const calls = [];
  const sale = { ...pendingSale, status: 'completed', id: baseOrder.id };
  const page = fixture({ sales: [sale], changeManual: async data => calls.push(data) });
  assert.equal(page.payment('V-D-TEST').value, 'completed');
  const selector = page.selector({ orderNumber: 'V-D-TEST' });
  assert.equal(selector.value, 'pagado');
  assert.equal(childText(selector.children[0]), 'Sin definir');
  await selector.onChange({ target: { value: 'preparando' } });
  assert.deepEqual(calls, [{ saleId: sale.id, action: 'stage', expectedOrderStatus: 'pagado', orderStatus: 'preparando' }]);
  assert.deepEqual(page.calls, { callable: [], status: [], firestoreWrites: [] });
});

test('el cobro manual requiere confirmación y bloquea el segundo envío', async () => {
  const calls = [];
  const page = fixture({ orders: [], sales: [pendingSale], changeManual: async data => calls.push(data) });
  assert.equal(page.payment().value, 'pending');
  page.payment().onChange({ target: { value: 'completed' } });
  page.render();
  assert.match(text(page.html), /Confirmar pago recibido/);
  assert.match(text(page.html), /se descontarán las unidades reservadas/);
  assert.equal(calls.length, 0);
  const submit = page.elements.find(e => e.type === 'form').props.onSubmit;
  const event = { preventDefault() {} };
  await Promise.all([submit(event), submit(event)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'collect');
  assert.equal(calls[0].expectedPaymentRevision, 0);
  assert.equal(calls[0].saleId, pendingSale.id);
  assert.equal(calls[0].paymentMethod, 'sinpe');
  assert.match(calls[0].date, /^\d{4}-\d\d-\d\d$/);
});

test('Pago permite volver sin guardar en ambos sentidos sin desplegar el pedido', () => {
  for (const status of ['pending', 'completed']) {
    const calls = [];
    const page = fixture({ orders: [], sales: [{ ...pendingSale, status }], changeManual: async data => calls.push(data) });
    const delivery = () => page.selector({ orderNumber: 'V-567890' });
    assert.deepEqual(page.payment().children.map(childText), ['Pendiente de pago', 'Pagado']);
    page.payment().onChange({ target: { value: status === 'pending' ? 'completed' : 'pending' } });
    page.render();
    assert.doesNotMatch(page.html, /Empacar para regalo/);
    assert.equal(page.payment().value, status);
    assert.ok(page.payment().disabled && delivery().disabled);
    page.button('Volver').onClick();
    page.render();
    assert.equal(page.payment().value, status);
    assert.ok(!page.payment().disabled && !delivery().disabled);
    assert.equal(page.button('Volver'), undefined);
    assert.deepEqual(calls, []);
  }
});

test('una venta histórica puede volver a pendiente y cobrarse de nuevo sin alterar la entrega', async () => {
  const calls = [];
  const sale = { ...pendingSale, status: 'completed', orderStatus: 'entregado' };
  const page = fixture({ orders: [], sales: [sale], changeManual: async data => calls.push(data) });
  const submit = () => page.elements.find(e => e.type === 'form').props.onSubmit({ preventDefault() {} });
  page.payment().onChange({ target: { value: 'pending' } });
  page.render();
  assert.match(text(page.html), /Se restarán ₡8 500 de las ventas cobradas/);
  assert.match(text(page.html), /No se devuelve dinero ni se liberan unidades/);
  assert.ok(page.button('Confirmar pago pendiente'));
  assert.deepEqual(calls, []);
  await Promise.all([submit(), submit()]);
  assert.deepEqual(calls, [{ action: 'reopen', saleId: sale.id, expectedPaymentRevision: 0 }]);
  Object.assign(sale, { status: 'pending', paymentRevision: 1, stockDeducted: true });
  page.render();
  assert.equal(page.payment().value, 'pending');
  assert.equal(page.selector({ orderNumber: 'V-567890' }).value, 'entregado');
  page.payment().onChange({ target: { value: 'completed' } });
  page.render();
  assert.match(text(page.html), /Las unidades ya se descontaron del inventario/);
  page.elements.find(e => e.type === 'select' && e.props.required).props.onChange({ target: { value: 'efectivo' } });
  page.elements.find(e => e.props.type === 'date').props.onChange({ target: { value: '2025-04-03' } });
  page.render();
  await submit();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { action: 'collect', saleId: sale.id, expectedPaymentRevision: 1, date: '2025-04-03', paymentMethod: 'efectivo' });
  assert.deepEqual(page.calls, { callable: [], status: [], firestoreWrites: [] });
});

test('un cambio concurrente invalida la confirmación aunque el pago vuelva a su estado inicial', () => {
  for (const update of [{ paymentRevision: 2 }, { status: 'completed' }, { orderStatus: 'enviado' }]) {
    const calls = [];
    const sale = { ...pendingSale };
    const page = fixture({ orders: [], sales: [sale], changeManual: async data => calls.push(data) });
    page.payment().onChange({ target: { value: 'completed' } });
    page.render();
    assert.ok(page.button('Confirmar pago recibido'));
    Object.assign(sale, update);
    page.render();
    assert.equal(page.button('Confirmar pago recibido'), undefined);
    assert.match(text(page.html), /El pedido cambió/);
    assert.equal(page.payment().disabled, false);
    assert.deepEqual(calls, []);
  }
});

test('los pedidos manuales cancelados o anulados quedan en modo de consulta', () => {
  for (const status of ['cancelled', 'voided']) {
    const page = fixture({ orders: [], sales: [{ ...pendingSale, status }] });
    page.elements.find(e => e.props['data-testid'] === 'manual-order-summary-' + pendingSale.id).props.onClick();
    page.render();
    assert.equal(page.payment(), undefined);
    assert.equal(page.selector({ orderNumber: 'V-567890' }), undefined);
    assert.ok(!page.button('Cancelar pedido') && !page.button('Anular venta'));
  }
});

test('cancelar una reserva y anular una venta explican efectos distintos y piden confirmación', async () => {
  for (const [status, stockDeducted, label, action, description] of [
    ['pending', false, 'Cancelar pedido', 'cancel', /quedarán libres/],
    ['pending', true, 'Cancelar pedido', 'cancel', /volverán al inventario/],
    ['completed', true, 'Anular venta', 'void', /no se devuelve automáticamente/],
  ]) {
    const calls = [];
    const sale = { ...pendingSale, status, stockDeducted, paymentRevision: 3 };
    const page = fixture({ orders: [], sales: [sale], changeManual: async data => calls.push(data) });
    page.elements.find(e => e.props['data-testid'] === 'manual-order-summary-' + pendingSale.id).props.onClick();
    page.render();
    assert.match(page.html, /Licra negra/);
    assert.match(page.html, /Empacar para regalo/);
    assert.match(page.html, /Ver cliente en CRM/);
    page.button(label).onClick();
    page.render();
    assert.match(text(page.html), description);
    assert.equal(calls.length, 0);
    await page.elements.find(e => e.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.deepEqual(calls, [{ action, saleId: pendingSale.id, expectedPaymentRevision: 3 }]);
  }
});

test('el espacio de Pedidos conecta lista, creación y resumen mensual', () => {
  const page = fixture({ relative: WORKSPACE, sales: [pendingSale] });
  assert.match(page.html, /href="\/admin\/pedidos\/nuevo"/);
  assert.match(page.html, /href="\/admin\/pedidos\/resumen"/);
  assert.match(text(page.html), /2 pedidos en total/);
  assert.match(text(page.html), /V-567890/);
  assert.match(text(fixture({ relative: WORKSPACE, url: '/admin/pedidos/nuevo' }).html), /Formulario manual/);
  assert.match(text(fixture({ relative: WORKSPACE, url: '/admin/pedidos/resumen' }).html), /Resumen de ventas/);
});

test('dashboard muestra pedidos manuales y web, ingresos de una sola venta y pendientes sin cobrar', () => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Costa_Rica' }).format(new Date());
  const sales = [{ ...pendingSale, date: today }, { ...pendingSale, id: 'paid01', date: today, status: 'completed' }];
  const page = fixture({ relative: DASHBOARD, sales, orders: [baseOrder, { ...baseOrder, id: 'old', archivedAsTest: true }] });
  const content = text(page.html);
  assert.match(content, /Pedidos Pendientes 2/);
  assert.match(content, /Ventas del mes sin envío ₡8 500 Pedidos 3/);
  assert.match(content, /V-PAID01/);
  assert.match(content, /V-567890/);
  assert.match(content, /AP-COD-TEST/);
});
