import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformWithEsbuild } from 'vite';

// El editor, los filtros y la revisión son reales. No se inicializa Firebase.
const source = fileURLToPath(new URL('../src/components/admin/SaleForm.jsx', import.meta.url));
const require = createRequire(source);
const { code } = await transformWithEsbuild(await readFile(source, 'utf8'), source, {
  loader: 'jsx', jsx: 'automatic', format: 'cjs', target: 'es2022',
});
const fromInventory = { productId: 'licra', variantId: 'azul-xs' };
const saleId = 'order123456789012345';
const item = { ...fromInventory, quantity: 1, price: 12000, unitCost: null, expectedStock: 6, expectedReserved: 1 };
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function fixture(initial = fromInventory, override = {}) {
  const option = { id: 'azul-xs', name: 'Azul / XS', stock: 6, reservedStock: 1, price: 12000, ...override };
  const variants = { licra: [{ id: 'gris-m', name: 'Gris / M', price: 8100, stock: 3 }, option] };
  const data = {
    products: [{ id: 'licra', name: 'Licra deportiva', inventoryGroup: 'licras', basePrice: 9900, active: false }],
    crm_contacts: [{ id: 'crm1', displayName: 'María' }], categories: [], admin_inventory_costs: [],
  };
  const calls = [], replies = [], busy = [], slots = [], elements = [];
  let cursor;
  function useState(initialValue) {
    const i = cursor++;
    if (!Object.hasOwn(slots, i)) slots[i] = typeof initialValue === 'function' ? initialValue() : initialValue;
    return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
  }
  function mock(name) {
    if (name === 'react') return { ...React, useState, useRef: value => useState({ current: value })[0],
      useMemo: fn => fn(), useEffect() {} };
    if (name === 'react/jsx-runtime') {
      const runtime = require(name);
      return { ...runtime, ...Object.fromEntries(['jsx', 'jsxs'].map(key => [key, (type, props, ...rest) => {
        if (typeof type === 'string') elements.push({ type, props });
        return runtime[key](type, props, ...rest);
      }])) };
    }
    if (name === '../../hooks/useInventory') return products => ({ variants: products.length ? variants : {} });
    if (name === '../../hooks/useCollection') return { useCollection: key => ({ data: data[key] }) };
    if (name === '../../services/salesService') return {
      newSaleId: () => saleId, saleError: error => error.message,
      async manageSale(request) {
        calls.push(request);
        return { saleId, status: request.action === 'create' ? 'completed' : 'pending' };
      },
    };
    assert.ok(name === 'lucide-react' || name.startsWith('../../utils/'), 'Dependencia inesperada ' + name);
    return require(name);
  }
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(mock, module, module.exports);
  function render() {
    elements.length = 0;
    cursor = 0;
    return text(renderToStaticMarkup(React.createElement(module.exports.default, {
      initial, onSaved: (...args) => replies.push(args), onBusyChange: value => busy.push(value),
    })));
  }
  const find = (type, match = () => true) => elements.filter(e => e.type === type && match(e.props)).map(e => e.props);
  function submit() {
    find('form')[0].onSubmit({ preventDefault() {} });
    return render();
  }
  async function confirm(label) {
    const button = find('button', p => React.Children.toArray(p.children).includes(label))[0];
    assert.ok(button && !button.disabled, 'Falta el botón ' + label);
    await Promise.all([button.onClick(), button.onClick()]);
    assert.equal(calls.length, 1);
    assert.equal(replies.length, 1);
    assert.deepEqual(busy, [true, false]);
  }
  return { render, submit, confirm, find, option, calls, replies };
}

test('desde Inventario se reserva la variante elegida sin cliente y solo tras confirmar', async () => {
  const form = fixture();
  const html = form.render();
  assert.match(html, /Nuevo pedido/);
  assert.match(html, /Azul \/ XS · 5 libres/);
  assert.doesNotMatch(html, /Gris \/ M/);
  assert.deepEqual(form.find('input', p => p.type === 'radio').map(p => p.checked), [true, false]);
  const date = form.find('input', p => p.type === 'date')[0].value;
  const review = form.submit();
  assert.match(review, /Cliente · Sin cliente/);
  assert.match(review, /Reservadas 1 → 2 · Libres 4/);
  assert.doesNotMatch(review, /NaN|undefined|Confirmar pago recibido/);
  assert.deepEqual(form.calls, []);
  await form.confirm('Confirmar reserva');
  assert.deepEqual(form.calls[0], { action: 'reserve', saleId, date, channel: 'whatsapp',
    paymentMethod: 'sinpe', notes: '', items: [item] });
  assert.deepEqual(form.replies[0], [{ saleId, status: 'pending' }, date]);
});

test('volver a editar antes de confirmar conserva el cliente, la nota y permite indicar pago recibido', async () => {
  const form = fixture({ ...fromInventory, contactId: 'crm1' });
  form.render();
  form.find('textarea')[0].onChange({ target: { value: '  Entregar el viernes  ' } });
  form.render();
  assert.match(form.submit(), /Cliente · María/);
  form.find('button', p => p.children === 'Editar')[0].onClick();
  assert.doesNotMatch(form.render(), /Confirmar reserva/);
  assert.deepEqual(form.calls, []);
  form.find('input', p => p.type === 'radio')[1].onChange();
  assert.match(form.render(), /Fecha del pago/);
  assert.match(form.submit(), /Existencias 6 → 5 · Reservadas 1/);
  assert.deepEqual(form.calls, []);
  await form.confirm('Confirmar pago recibido');
  assert.equal(form.calls[0].action, 'create');
  assert.equal(form.calls[0].contactId, 'crm1');
  assert.equal(form.calls[0].notes, 'Entregar el viernes');
  assert.deepEqual(form.calls[0].items, [item]);
  assert.equal(form.replies[0][0].status, 'completed');
});

test('una variante agotada o bajo pedido no se sustituye por otra talla disponible', () => {
  for (const override of [{ reservedStock: 6 }, { supplyType: 'bajo_pedido' }, { deleted: true }]) {
    const form = fixture(fromInventory, override);
    assert.match(form.render(), /La variante elegida ya no tiene unidades libres/);
    assert.equal(form.find('button', p => p.type === 'submit')[0].disabled, true);
    assert.doesNotMatch(form.submit(), /Confirmar reserva/);
    assert.deepEqual(form.calls, []);
  }
});

test('si otra persona reserva la última unidad, el editor impide confirmar con cantidades anteriores', () => {
  const form = fixture();
  form.render();
  form.option.reservedStock = form.option.stock;
  assert.match(form.render(), /ya no está disponible/);
  assert.doesNotMatch(form.submit(), /Confirmar reserva/);
  assert.deepEqual(form.calls, []);
});

test('Gemini conserva el flujo de venta cobrada y el contrato de confirmación', async () => {
  const chat = { items: [{ ...fromInventory, quantity: 2, unitPrice: 15000, unitCost: 3500 }],
    date: '2026-12-28', paymentMethod: 'efectivo', channel: 'presencial', contactId: 'crm1' };
  const form = fixture({ chat });
  assert.doesNotMatch(form.render(), /Pendiente de pago/);
  assert.match(form.submit(), /Confirmar venta/);
  assert.deepEqual(form.calls, []);
  await form.confirm('Confirmar venta');
  assert.deepEqual(form.calls[0], { action: 'create', saleId, date: chat.date, channel: chat.channel,
    paymentMethod: chat.paymentMethod, contactId: chat.contactId, notes: '',
    items: [{ ...item, quantity: 2, price: 15000, unitCost: 3500 }] });
});
