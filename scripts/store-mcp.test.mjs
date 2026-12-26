import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreMcp } from '../src/services/storeMcp.js';

const month = '2026-12';
const init = { protocolVersion: '2025-11-25', clientInfo: { name: 'admin', version: '1' }, capabilities: {} };
const request = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };
const call = (name, args) => request('tools/call', { name, arguments: args });
const server = source => createStoreMcp({ authorized: async () => true, ...source }, () => '2026-12-02');
async function ready(source) {
  const send = server(source);
  await send(request('initialize', init));
  await send(initialized);
  return send;
}

test('MCP necesita negociación e inicialización y solo anuncia consultas de lectura', async () => {
  const send = server();
  assert.ok((await send(request('tools/list'))).error);
  const hello = await send(request('initialize', { ...init, protocolVersion: 'desconocida' }, 'primero'));
  assert.equal(hello.id, 'primero');
  assert.equal(hello.result.protocolVersion, '2025-11-25');
  assert.ok((await send(request('tools/list'))).error);
  assert.equal(await send(initialized), undefined);
  const { result: { tools } } = await send(request('tools/list'));
  assert.deepEqual(tools.map(t => t.name), ['consultar_inventario', 'resumen_compras', 'resumen_ventas']);
  assert.ok(tools.every(t => t.annotations.readOnlyHint && !t.annotations.destructiveHint && !t.inputSchema.additionalProperties));
  tools[0].inputSchema.properties.write = {};
  assert.ok((await send(call('consultar_inventario', { write: true }))).error);
  assert.equal((await send(request('resources/read'))).error.code, -32601);
});

test('un permiso revocado impide listar y leer inmediatamente', async () => {
  let authorized = true, reads = 0;
  const send = await ready({ authorized: () => authorized, purchases: () => { reads++; return []; } });
  assert.ok((await send(request('tools/list'))).result);
  authorized = false;
  assert.equal((await send(request('tools/list'))).error.code, -32001);
  assert.equal((await send(call('resumen_compras', { month }))).error.code, -32001);
  assert.equal(reads, 0);
});

test('rechaza escrituras, clientes, rutas de base de datos, filtros y meses inválidos antes de hacer lecturas', async () => {
  let reads = 0;
  const send = await ready({ authorized: () => { reads++; return true; } });
  for (const [name, args] of [
    ['registrar_venta', {}], ['clientes', {}], ['__proto__', {}], ['constructor', {}],
    ['resumen_ventas', {}], ['resumen_ventas', { month, path: 'orders' }], ['resumen_compras', { month: '2027-01' }],
    ['resumen_compras', { month: '2026-13' }], ['consultar_inventario', { subcategory: 'colonias' }],
    ['consultar_inventario', { maxFree: -1 }], ['consultar_inventario', { maxFree: 3.5 }],
    ['consultar_inventario', { search: ' ' }], ['consultar_inventario', { search: 'x'.repeat(61) }],
    ['consultar_inventario', { uid: 'admin' }], ['consultar_inventario', null],
  ]) assert.equal((await send(call(name, args))).error.code, -32602);
  assert.equal(await send({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'consultar_inventario' } }), undefined);
  assert.equal(reads, 0);
});

test('compras suma centavos, omite anuladas y no devuelve facturas, proveedores ni notas', async () => {
  const purchases = m => {
    assert.equal(m, month);
    return [0.1, 0.2, 300].map((n, i) => ({
      status: i === 2 ? 'voided' : 'received', date: month + '-01', totalCRC: n, expensesCRC: 0.01,
      supplierName: 'secreto', notes: 'secreto', invoice: 'secreto', items: [{ quantity: i + 1 }],
    }));
  };
  const send = await ready({ purchases });
  const { result } = await send(call('resumen_compras', { month }));
  assert.deepEqual(result.structuredContent, { month, totalCRC: 0.3, expensesCRC: 0.02, count: 2, quantity: 3 });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.doesNotMatch(JSON.stringify(result), /secreto/);
});

test('ventas separa costos desconocidos y solo comparte el agregado por canal', async () => {
  const send = await ready({ sales: () => ({
    total: 12000, count: 1, quantity: 2, missingCosts: 1, grossProfit: null, customer: 'secreto',
    byChannel: [{ channel: 'whatsapp', count: 1, quantity: 2, total: 12000, phone: 'secreto' }],
  }) });
  const { result } = await send(call('resumen_ventas', { month }));
  assert.equal(result.structuredContent.grossProfit, null);
  assert.equal(result.structuredContent.missingCosts, 1);
  assert.equal(result.structuredContent.byChannel[0].channel, 'whatsapp');
  assert.doesNotMatch(JSON.stringify(result), /secreto/);
});

test('inventario acepta agotados, respeta reservas y acota el detalle sin recortar totales', async () => {
  const filters = { subcategory: 'conjuntos', search: 'talla s', maxFree: 0 };
  const send = await ready({ inventory: args => {
    assert.deepEqual(args, filters);
    return { count: 16, physical: 16, reserved: 16, free: 0, invalid: 1,
      items: Array.from({ length: 16 }, () => ({ productName: 'Conjunto', variantName: 'S', physical: 1, reserved: 1, free: 0, price: 'secreto' })) };
  } });
  const { result } = await send(call('consultar_inventario', filters));
  assert.equal(result.structuredContent.items.length, 15);
  assert.equal(result.structuredContent.physical, 16);
  assert.equal(result.structuredContent.free, 0);
  assert.doesNotMatch(JSON.stringify(result), /secreto/);
});

test('un fallo de lectura o un informe incompleto no filtra errores internos ni muestra un cero engañoso', async () => {
  const send = await ready({ sales: () => { throw new Error('secreto'); }, purchases: () => [{ status: 'received' }] });
  for (const name of ['resumen_ventas', 'resumen_compras']) {
    const { result } = await send(call(name, { month }));
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent, undefined);
    assert.doesNotMatch(JSON.stringify(result), /secreto/);
  }
});
