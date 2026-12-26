// Transporte MCP interno de petición/respuesta. Un cliente por sesión, sin
// puerto público, eventos de ventana ni acceso del cliente al adaptador de datos.
import { sportswearTypes } from '../utils/sportswear.js';
import { costaRicaDate } from '../utils/sales.js';
import { saleChannels } from '../utils/saleOptions.js';

const version = '2025-11-25';
const subcategories = sportswearTypes.map(t => t.id);
const monthFormat = '^[0-9]{4}-(0[1-9]|1[0-2])$';
const period = { month: { type: 'string', pattern: monthFormat, description: 'Mes de Costa Rica en formato AAAA-MM.' } };

function tool(name, description, properties, required = []) {
  return {
    name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  };
}

const tools = [
  tool('consultar_inventario', 'Existencias actuales de ropa deportiva propia. Incluye borradores. Detalla hasta 15 variantes con menos unidades libres.', {
    subcategory: { type: 'string', enum: subcategories },
    search: { type: 'string', minLength: 1, maxLength: 60, description: 'Modelo, talla, color o SKU.' },
    maxFree: { type: 'integer', minimum: 0, maximum: 9999, description: 'Máximo de unidades libres por variante.' },
  }),
  tool('resumen_compras', 'Compras recibidas del mes en colones, incluidos los gastos. Excluye anuladas.', period, ['month']),
  tool('resumen_ventas', 'Ventas externas y web cobradas del mes. Ganancia bruta en colones únicamente para las ventas con costo conocido.', period, ['month']),
];

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const count = v => Number.isSafeInteger(v) && v >= 0;
const amount = v => Number.isFinite(v) && v >= 0 && Number.isSafeInteger(Math.round(v * 100));
const safeText = v => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 180) : '';
const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const success = (id, result) => ({ jsonrpc: '2.0', id, result });
const invalid = id => failure(id, -32602, 'Revisá los parámetros de la consulta.');
const denied = id => failure(id, -32001, 'Iniciá sesión con tu cuenta administradora.');

function validInput(def, args, today) {
  if (!def || !object(args) || Object.keys(args).some(k => !Object.hasOwn(def.inputSchema.properties, k))) return false;
  if (def.name !== 'consultar_inventario') {
    return typeof args.month === 'string' && new RegExp(monthFormat).test(args.month)
      && args.month >= '0001-01' && args.month <= today.slice(0, 7);
  }
  return (!Object.hasOwn(args, 'subcategory') || subcategories.includes(args.subcategory))
    && (!Object.hasOwn(args, 'search') || (typeof args.search === 'string' && args.search.trim() && args.search.length <= 60))
    && (!Object.hasOwn(args, 'maxFree') || (count(args.maxFree) && args.maxFree <= 9999));
}

function check(condition) {
  if (!condition) throw new Error('Datos incompletos.');
}

// La respuesta se construye campo por campo. Nunca se reenvían documentos,
// nombres de clientes, contactos, apuntes, números de factura ni credenciales.
function purchases(month, records) {
  let total = 0, expenses = 0, quantity = 0, received = 0;
  for (const r of records) {
    if (r.status === 'voided') continue;
    check(r.status === 'received' && r.date.slice(0, 7) === month && amount(r.totalCRC)
      && amount(r.expensesCRC) && r.expensesCRC <= r.totalCRC && r.items.length);
    total += Math.round(r.totalCRC * 100);
    expenses += Math.round(r.expensesCRC * 100);
    received++;
    for (const item of r.items) {
      check(count(item.quantity) && item.quantity > 0);
      quantity += item.quantity;
    }
  }
  check(count(total) && count(quantity));
  return { month, count: received, quantity, totalCRC: total / 100, expensesCRC: expenses / 100 };
}

function sales(month, report) {
  const { count: n, quantity, total, grossProfit, missingCosts } = report;
  check(count(n) && count(quantity) && amount(total) && count(missingCosts) && missingCosts <= n
    && (n === missingCosts ? grossProfit === null : Number.isFinite(grossProfit)));
  const byChannel = report.byChannel.map(row => {
    check(count(row.count) && count(row.quantity) && amount(row.total));
    const channel = Object.hasOwn(saleChannels, row.channel) ? row.channel : 'otro';
    return { channel, count: row.count, quantity: row.quantity, total: row.total };
  });
  return { month, count: n, quantity, total, grossProfit, missingCosts, byChannel };
}

function inventory(report) {
  const { count: n, physical, reserved, free, invalid } = report;
  check([n, physical, reserved, free, invalid].every(count) && free === physical - reserved);
  const items = report.items.slice(0, 15).map(row => {
    const { physical, reserved, free } = row;
    check([physical, reserved, free].every(count) && free === physical - reserved);
    return { productName: safeText(row.productName), variantName: safeText(row.variantName), physical, reserved, free };
  });
  return { count: n, physical, reserved, free, invalid, items };
}

export function createStoreMcp(data, today = costaRicaDate) {
  let phase = 'start';
  return async function request(message) {
    if (!object(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string'
        || (Object.hasOwn(message, 'id') && !Number.isSafeInteger(message.id) && typeof message.id !== 'string')) {
      return failure(null, -32600, 'Solicitud no válida.');
    }
    const { id, method, params = {} } = message;
    if (id === undefined) {
      if (method === 'notifications/initialized' && phase === 'initializing') phase = 'ready';
      return;
    }
    if (!object(params)) return invalid(id);
    if (method === 'ping') return success(id, {});
    if (method === 'initialize') {
      if (phase !== 'start' || typeof params.protocolVersion !== 'string'
          || !object(params.capabilities) || !object(params.clientInfo)
          || typeof params.clientInfo.name !== 'string' || typeof params.clientInfo.version !== 'string') return invalid(id);
      phase = 'initializing';
      return success(id, {
        protocolVersion: version, serverInfo: { name: 'aquipauli', version: '1.0.0' }, capabilities: { tools: {} },
      });
    }
    if (phase !== 'ready') return failure(id, -32002, 'Primero iniciá la conexión.');
    if (!['tools/list', 'tools/call'].includes(method)) return failure(id, -32601, 'Método no disponible.');
    const args = params.arguments === undefined ? {} : params.arguments;
    const def = tools.find(t => t.name === params.name);
    if (method === 'tools/call' && !validInput(def, args, today())) return invalid(id);
    const input = { ...args };
    try {
      if (await data.authorized() !== true) return denied(id);
      if (method === 'tools/list') return success(id, { tools: structuredClone(tools) });
      let value;
      switch (def.name) {
        case 'resumen_compras': value = purchases(input.month, await data.purchases(input.month)); break;
        case 'resumen_ventas': value = sales(input.month, await data.sales(input.month)); break;
        case 'consultar_inventario': value = inventory(await data.inventory(input)); break;
        default: return invalid(id);
      }
      return success(id, { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] });
    } catch {
      return success(id, { isError: true, content: [{ type: 'text', text: 'No se pudo completar la consulta. Revisá la sesión y volvé a intentar.' }] });
    }
  };
}
