import { availableQuantity } from '../functions/lib/catalogSafety.mjs';
import { getVariantPrice } from '../functions/lib/catalogPrice.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLeggingDraft, validateAdjustment, defaultView, inventoryRows, inventoryView, isLegging, normalize, quantities, selectProducts,
} from '../src/utils/inventory.js';

const brands = [{ id: 'sol', name: 'Sol' }];
const categories = [
  { id: 'ropa', name: 'Ropa' },
  { id: 'licras', name: 'Licras deportivas', parentId: 'ropa' },
  { id: 'cortas', name: 'Cortas', parentId: { id: 'licras' } },
  { id: 'tenis', name: 'Tenis' },
];
const products = [
  { id: 'a', name: 'Ajuste alto', categoryRefs: [{ id: 'cortas' }], active: true, brandRef: { id: 'sol' } },
  { id: 'b', name: 'Básica', inventoryGroup: 'licras', active: false, brandId: 'sol' },
  { id: 'c', name: 'Clásica', categoryIds: ['licras'], active: true, unlisted: true },
  { id: 'd', name: 'Deportiva / Lycra', active: true },
  { id: 'e', name: 'Eau de parfum', active: true },
  { id: 'f', name: 'Flex', categoryRefs: [{ id: 'tenis' }], active: true },
  { id: 'g', name: 'Licra retirada', deleted: true },
];
const selected = view => selectProducts(products, categories, { ...defaultView, ...view }).map(p => p.id).sort();

test('reconoce licras por palabra completa, sin depender de mayúsculas ni tildes', () => {
  assert.equal(normalize('  AZÚL   '), 'azul');
  for (const value of ['Licra', 'LÍCRAS', 'Lycra / M', 'Legging', 'high-waist leggings']) {
    assert.equal(isLegging(value), true, value);
  }
  for (const value of [undefined, '', 'Perfume', 'Policra', 'Tenis']) assert.equal(isLegging(value), false);
});

test('Licras combina nombre, grupo interno, categorías y subcategorías, sin incluir eliminados', () => {
  assert.deepEqual(selected(), ['a', 'b', 'c', 'd']);
  assert.deepEqual(selected({ scope: 'cat:ropa' }), ['a', 'c']);
  assert.deepEqual(selected({ scope: 'all' }), ['a', 'b', 'c', 'd', 'e', 'f']);
});

test('la marca se combina con visibilidad y las licras sin publicar se pueden localizar', () => {
  assert.deepEqual(selected({ visibility: 'published' }), ['a', 'd']);
  assert.deepEqual(selected({ visibility: 'hidden' }), ['b', 'c']);
  assert.deepEqual(selected({ brand: 'sol', visibility: 'hidden' }), ['b']);
  assert.deepEqual(selected({ brand: 'sol', visibility: 'published' }), ['a']);
});

test('la configuración conserva preferencias válidas y descarta filtros obsoletos', () => {
  const saved = { scope: 'cat:cortas', brand: 'sol', stock: 'reserved', visibility: 'hidden', showPrice: false };
  assert.deepEqual(inventoryView(saved, categories, brands), { ...defaultView, ...saved });
  assert.equal(inventoryView({ scope: 'all' }, [], []).scope, 'all');
  assert.deepEqual(inventoryView({ ...saved, stock: 'otro', visibility: '?', showPrice: 'no' }, [], []), defaultView);
  assert.equal(inventoryView(null, [], []).scope, 'licras');
});

test('las cantidades físicas incluyen las reservas aunque la licra no esté publicada', () => {
  assert.deepEqual(quantities({ active: false }, { stock: 120, reservedStock: 3 }),
    { kind: 'free', physical: 120, reserved: 3, free: 117 });
  assert.deepEqual(quantities({}, { stock: 3, reservedStock: 3 }),
    { kind: 'empty', physical: 3, reserved: 3, free: 0 });
  assert.equal(quantities({}, { stock: 0 }).free, 0);
  assert.equal(quantities({ supplyType: 'bajo_pedido' }, {}).kind, 'order');
  assert.equal(quantities({}, { supplyType: 'bajo_pedido' }).free, undefined);
});

test('no contabiliza disponibilidades inventadas con datos inválidos', () => {
  for (const variant of [{ stock: -1 }, { stock: 1.5 }, { stock: 1, reservedStock: 2 },
    { stock: 3, reservedStock: -1 }, { stock: 2, reservedStock: '1' }]) {
    const result = quantities({}, variant);
    assert.equal(result.kind, 'invalid');
    assert.equal(result.free, undefined);
  }
});

const variants = {
  a: [
    { id: 'm', name: 'Azul / M', sku: 'DEP-01', stock: 5, reservedStock: 1 },
    { id: 'xl', name: 'Rosa / XL', sku: 'DEP-02', stock: 2, reservedStock: 2 },
    { id: 'l', attributes: { talla: 'L', color: 'Morado' }, stock: 0 },
    { id: 'vieja', stock: 99, deleted: true },
  ],
  b: [{ id: 'pedido', supplyType: 'bajo_pedido' }],
  c: [{ id: 'borrada', deleted: true }],
};
const rows = filter => inventoryRows(products.slice(0, 4), variants, brands, filter);

test('búsqueda combina talla, nombre, marca, color y SKU de la misma variante', () => {
  const find = search => rows({ search }).map(r => r.variant?.id);
  assert.deepEqual(find('M azul SOL'), ['m']);
  assert.deepEqual(find('dep-02 ajuste'), ['xl']);
  assert.deepEqual(find('L'), ['l']);
  assert.deepEqual(find('Morádo L'), ['l']);
  assert.deepEqual(find('azul XL'), []);
});

test('las reservas parciales y completas aparecen en su filtro sin contar variantes eliminadas', () => {
  const ids = stock => rows({ stock }).map(r => r.variant?.id).sort();
  assert.deepEqual(ids('free'), ['m']);
  assert.deepEqual(ids('reserved'), ['m', 'xl']);
  assert.deepEqual(ids('empty'), ['l', 'xl']);
  assert.deepEqual(ids('order'), ['pedido']);
  assert.deepEqual(rows({ stock: 'missing' }).map(r => r.product.id).sort(), ['c', 'd']);
});

test('los borradores quedan fuera de la venta, con cantidades por talla', () => {
  const draft = buildLeggingDraft({
    name: ' Básica ', image: 'https://example.invalid/foto', price: '17500',
    variants: [{ color: 'Negro', size: 'm', stock: '4' }, { color: 'Negro', size: 'XL', stock: '2' }],
  });
  assert.equal(draft.product.active, false);
  assert.equal(draft.product.inventoryGroup, 'licras');
  assert.deepEqual(draft.variants.map(v => [v.name, v.stock, v.reservedStock]), [['Negro / M', 4, 0], ['Negro / XL', 2, 0]]);
  assert.equal(availableQuantity(draft.product, draft.variants[0]), 0);
  assert.equal(getVariantPrice(draft.product, draft.variants[0]), 17500);
  assert.equal(availableQuantity({ ...draft.product, active: true }, draft.variants[0]), 4);
  const items = inventoryRows([{ ...draft.product, id: 'x' }], { x: draft.variants }, [], { search: 'XL' });
  assert.equal(items.length, 1);
  assert.equal(items[0].free, 2);
});

test('rechaza tallas duplicadas, precios inválidos y cantidades fraccionarias', () => {
  const option = { color: 'azul', size: 'L', stock: '0' };
  const form = { name: 'Básica', price: '', image: '', variants: [option] };
  assert.equal(buildLeggingDraft(form).product.basePrice, 0);
  assert.throws(() => buildLeggingDraft({ ...form, variants: [option, { ...option, size: ' l ' }] }));
  assert.throws(() => buildLeggingDraft({ ...form, price: '9' }));
  assert.throws(() => buildLeggingDraft({ ...form, variants: [{ ...option, stock: '1.5' }] }));
  const found = inventoryRows([products[0]], { a: [{name: 'XXL'}, {name: 'XL'}] }, [], {search: 'XL'});
  assert.deepEqual(found.map(r => r.variant.name), ['XL']);
});

test('ajustar solo cambia stock y respeta las reservas y ediciones concurrentes', () => {
  const [row] = rows({ search: 'DEP-01' });
  const adjust = (n, changes = {}) => validateAdjustment(row, row.product, { ...row.variant, ...changes }, n);
  assert.deepEqual(adjust(1), { stock: 1 });
  assert.deepEqual(adjust(6), { stock: 6 });
  for (const n of [0, -1, 1.5, NaN, Infinity]) assert.throws(() => adjust(n));
  for (const changes of [{ stock: 4 }, { reservedStock: 3 }, { deleted: true }, { supplyType: 'bajo_pedido' }]) {
    assert.throws(() => adjust(6, changes));
  }
  assert.throws(() => validateAdjustment(row, { ...row.product, active: false }, row.variant, 6));
});

test('una variante renombrada se busca por su talla y color actuales', () => {
  const { product, variants } = buildLeggingDraft({
    name: 'Ajuste alto', price: '', image: '', variants: [{ color: 'Negro', size: 'M', stock: '3' }],
  });
  const options = { p: [{ ...variants[0], name: 'Rojo / L' }] };
  const matching = search => inventoryRows([{ ...product, id: 'p' }], options, [], { search });
  assert.equal(matching('Negro').length, 0);
  assert.equal(matching('M').length, 0);
  assert.equal(matching('Rojo L').length, 1);
});
