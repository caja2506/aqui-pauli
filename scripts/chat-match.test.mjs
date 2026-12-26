import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { transformWithEsbuild } from 'vite';
import * as matching from '../src/utils/chatMatch.js';

const { chatProducts, chatRows, findPeople, findVariants, resolvePlan, rowKey } = matching;
const categories = [{ id: 'sport', name: 'Ropa deportiva' }, { id: 'bras', name: 'Tops', parentId: 'sport' }];
const products = [
  { id: 'sol', name: 'Licra Sol', active: false, brandRef: { id: 'brand' } },
  { id: 'luz', name: 'Luz', categoryIds: ['bras'], active: true },
  { id: 'dia', name: 'Día', inventorySubcategory: 'shorts', unlisted: true },
  { id: 'perfume', name: 'Sol · Perfume', supplyType: 'bajo_pedido' },
  { id: 'old', name: 'Licra vieja', deleted: true },
  { id: 'missing', name: 'Modelo sin variantes' },
];
const brands = [{ id: 'brand', name: 'Ámbar' }];
const variants = {
  sol: [
    { id: 'm', name: 'Negra / M', sku: 'DEP-01', stock: 5, reservedStock: 2 },
    { id: 'xs', name: 'Negro / XS', sku: 'DEP-XS', stock: 2 },
    { id: 's', name: 'Roja / S', sku: 'DEP-02', stock: 2, reservedStock: 2 },
    { id: 'pedido', supplyType: 'bajo_pedido', stock: 20 },
    { id: 'borrado', deleted: true, stock: 12 },
    { id: 'invalido', stock: 0, reservedStock: 1 },
  ],
  luz: [{ id: 'm', attributes: { color: 'Azul', talla: 'M' }, stock: 1 }],
  dia: [{ id: 'l', name: 'Rojo / L', stock: 0 }],
  old: [{ id: 'm', stock: 8 }],
  perfume: [{ id: 'ml', name: '100 ml', stock: 10 }],
};
const rows = intent => chatRows(products, variants, brands, intent);
const find = query => findVariants(rows('purchase'), query, categories);

test('comparte el grupo de prendas entre líneas y permite buscar por SKU en el inventario completo', () => {
  const items = [{ query: 'licras M' }, { query: 'top azul' }, { query: 'licras XS' }];
  const { selected, all } = chatProducts(products, categories, items);
  assert.deepEqual(selected.map(p => p.id), ['sol', 'luz']);
  assert.ok(!all.some(p => p.deleted));
  for (const extra of [{ query: 'DEP-01' }, {}]) {
    assert.deepEqual(chatProducts(products, categories, [...items, extra]).selected, all);
  }
});

test('separa físico y libre, conserva prendas sin publicar y excluye eliminados, encargos y datos inválidos', () => {
  assert.deepEqual(rows('sale').map(rowKey), ['sol/m', 'sol/xs', 'luz/m']);
  assert.equal(rows('sale')[0].free, 3);
  for (const intent of ['purchase', 'adjust']) {
    assert.deepEqual(rows(intent).map(rowKey), ['sol/m', 'sol/xs', 'sol/s', 'luz/m', 'dia/l']);
  }
});

test('compara modelo, color, marca, prenda y talla en la misma variante', () => {
  for (const text of ['licras negras talla M', 'lycra negra M', 'leggings SOL M Ámbar', 'Licra Sol · Negra / M']) {
    assert.equal(rowKey(find(text).match), 'sol/m', text);
  }
  assert.equal(rowKey(find('Tops azules talla M').match), 'luz/m');
  assert.equal(rowKey(find('Licras cortas rojas L').match), 'dia/l');
  assert.equal(find('Negra S').options.length, 0);
  assert.equal(find('Licra azul M').options.length, 0);
  assert.equal(findVariants(rows('sale'), 'S').options.length, 0);
});

test('SKU completo sí, fragmento, consulta vacía, coincidencias múltiples y SKU repetido requieren elegir', () => {
  assert.equal(rowKey(find('SKU: dep-01').match), 'sol/m');
  assert.equal(rowKey(find('DEP-02').match), 'sol/s');
  assert.equal(find('SKU Sol').options.length, 0);
  assert.equal(find('licra negra').options.length, 2);
  for (const text of ['licra negra', 'DEP-X', 'Ámb', undefined, 'talla']) assert.equal(find(text).match, null);
  const [first] = rows('sale');
  assert.equal(findVariants([first], '').match, null);
  assert.equal(findVariants([first, { ...first, product: products[1] }], 'DEP-01').match, null);
});

const contacts = [
  { id: 'uno', displayName: 'Ana María', phone: '+506 8888-1234' },
  { id: 'dos', displayName: 'Ana Rita', email: 'rita@example.invalid' },
];
test('los contactos y proveedores se identifican por sus datos locales, nunca por un ID del mensaje', () => {
  assert.equal(findPeople(contacts, 'Ana').match, null);
  assert.equal(findPeople(contacts, 'Rit').match, null);
  assert.equal(findPeople(contacts, 'uno').options.length, 0);
  assert.equal(findPeople(contacts, 'maria').match, contacts[0]);
  assert.equal(findPeople(contacts, '88881234').match, contacts[0]);
  assert.equal(findPeople(contacts, '8888').match, null);
  assert.equal(findPeople([{ id: 'local', phone: '8765 4321' }], '+506 8765-4321').match.id, 'local');
  assert.equal(findPeople(contacts, 'rita@example.invalid').match, contacts[1]);
  assert.equal(findPeople([{ id: 'local', name: 'Ropa Sol' }], 'Ropa Sol').match.id, 'local');
});

test('la propuesta conserva cifras y usa los IDs elegidos, solo el ajuste lleva la ficha física', () => {
  const item = { query: 'DEP-01', quantity: 2, unitPrice: 12.5, productId: 'otro', variantId: 'otra' };
  const plan = { intent: 'purchase', items: [item], currency: 'USD', supplierId: 'falso', contactId: 'falso', row: {} };
  const selected = [find('DEP-01').match];
  const purchase = resolvePlan(plan, selected, { id: 'local' });
  assert.deepEqual(purchase, {
    intent: 'purchase', currency: 'USD', supplierId: 'local',
    items: [{ ...item, productId: 'sol', variantId: 'm' }],
  });
  const sale = { ...plan, intent: 'sale' };
  assert.ok(!('contactId' in resolvePlan(sale, selected)));
  assert.equal(resolvePlan(sale, selected, contacts[1]).contactId, 'dos');
  assert.equal(resolvePlan({ ...plan, intent: 'adjust' }, selected).row, selected[0]);
  assert.equal(item.variantId, 'otra');
});

// Renderizar el componente real con lecturas en memoria. No se carga Firebase.
const require = createRequire(import.meta.url);
const file = new URL('../src/components/admin/ChatMatch.jsx', import.meta.url);
const { code } = await transformWithEsbuild(await readFile(file, 'utf8'), file.pathname,
  { loader: 'jsx', jsx: 'automatic', format: 'cjs', target: 'es2022' });
function render(plan, extra = {}) {
  const db = { products, categories, brands, ...extra };
  const module = {};
  const imports = {
    '../../utils/chatMatch': matching,
    '../../hooks/useCollection': { useCollection: name => {
      assert.ok(Object.hasOwn(db, name), 'Lectura inesperada de ' + name);
      return { data: db[name] };
    } },
    '../../hooks/useInventory': () => ({ variants }),
  };
  new Function('require', 'module', code)(id => {
    if (Object.hasOwn(imports, id)) return imports[id];
    assert.ok(['react', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'].includes(id), 'Importación inesperada de ' + id);
    return require(id);
  }, module);
  return renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(module.exports.default, { plan, onResolved: assert.fail, onCancel: assert.fail })));
}
const blocked = /<button[^>]* disabled=""[^>]*>Revisar datos/;

test('la ficha muestra la selección, permite cambiar y bloquea variantes faltantes, repetidas y ambiguas', () => {
  const item = { query: 'licras negras talla M' };
  const sale = { intent: 'sale', items: [item] };
  const html = render(sale);
  assert.match(html, /Licra Sol · Negra \/ M/);
  assert.match(html, /3 libres · DEP-01 · Sin publicar/);
  assert.match(html, /Cambiar/);
  assert.doesNotMatch(html, blocked);
  for (const items of [[{}], [item, item], [{ query: 'licras' }]]) assert.match(render({ ...sale, items }), blocked);
  const unavailable = render({ ...sale, items: [{ query: 'DEP-02' }] });
  assert.match(unavailable, blocked);
  assert.match(unavailable, /href="\/admin\/inventario"/);
});

test('el CRM solo se consulta si corresponde, permite omitir cliente y orienta para crear proveedor', () => {
  const items = [{ query: 'DEP-01' }];
  const html = render({ intent: 'sale', client: 'Ana', items }, { crm_contacts: contacts });
  assert.match(html, /Omitir cliente/);
  assert.match(html, blocked);
  const purchase = { intent: 'purchase', items };
  const empty = render(purchase, { admin_suppliers: [] });
  assert.match(empty, /href="\/admin\/compras"/);
  assert.match(empty, blocked);
  const ready = render(purchase, { admin_suppliers: [{ id: 'ok', name: 'Mayorista' }] });
  assert.doesNotMatch(ready, blocked);
  assert.match(ready, /elegir el proveedor/);
});

test('el modo guiado empieza por prendas, permite ampliar la búsqueda y exige elegir una variante', () => {
  const items = [{ query: '' }];
  const { selected, all } = chatProducts(products, categories, items);
  assert.deepEqual(selected.map(p => p.id).sort(), ['dia', 'luz', 'sol']);
  assert.ok(all.some(p => p.id === 'perfume'));
  const html = render({ intent: 'sale', items });
  assert.match(html, /Buscar en todo el inventario/);
  assert.match(html, blocked);
});
