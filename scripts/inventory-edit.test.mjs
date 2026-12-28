import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithEsbuild } from 'vite';
import * as sportswear from '../src/utils/sportswear.js';
import * as fields from '../functions/lib/inventoryFields.mjs';

// Se ejecuta el servicio y el validador compartido sin SDK ni credenciales de Firebase.
const file = new URL('../src/services/inventoryEditService.js', import.meta.url);
const { code } = await transformWithEsbuild(await readFile(file, 'utf8'), file.pathname,
  { loader: 'js', format: 'cjs', target: 'es2022' });
const load = new Function('require', 'module', code);
const cover = 'https://example.invalid/sol.jpg';
const image = name => new Blob([name], { type: 'image/jpeg' });
const uploaded = name => 'https://example.invalid/' + name + '.jpg';
const option = { id: 'blue', name: 'Azul / M', sku: 'SOL-M', price: null, stock: 3, reservedStock: 1,
  imageUrl: '', commercialStatus: 'disponible', supplyType: 'stock_propio', active: true, archived: false, cost: 5700.125 };
const original = {
  productId: 'sol', version: 'v1',
  product: { name: 'Licra Sol', description: '', basePrice: 12500, productKind: '', inventoryGroup: 'licras',
    brandId: '', categoryIds: [], subcategory: 'leggings', images: [cover], visibility: 'hidden' },
  variants: [option, { ...option, id: 'red', name: 'Roja / L', sku: 'SOL-L', stock: 0, reservedStock: 0, cost: null }],
};
const receipt = { productId: 'sol', name: 'Licra Sol', visibility: 'hidden', subcategory: 'leggings' };
const testPin = '0582';
const deleted = { id: original.productId, inventoryDeletedAt: '2026-12-12T12:00:00.000Z', deleted: true, name: 'Licra Sol' };

function setup({ onUpload, onSave } = {}) {
  const auth = { currentUser: { uid: 'admin', isAnonymous: false } };
  const functions = {};
  const calls = [];
  const uploads = [];
  const imports = {
    '../firebase': { auth, functions }, '../utils/sportswear': sportswear,
    '../../functions/lib/inventoryFields.mjs': fields,
    'firebase/functions': {
      httpsCallable(instance, name) {
        assert.equal(instance, functions);
        assert.equal(name, 'manageInventoryItem');
        return async data => {
          calls.push(structuredClone(data));
          if (data.action === 'get') return { data: structuredClone(original) };
          assert.ok(['save', 'deleteProduct', 'deleteVariant', 'restoreProduct'].includes(data.action));
          await onSave?.(data);
          return { data: receipt };
        };
      },
    },
    './productPhotoService': { photoUrl: async photo => {
      assert.ok(photo instanceof Blob, 'Los enlaces existentes no necesitan otra subida');
      uploads.push(photo);
      await onUpload?.(auth);
      return uploaded(await photo.text());
    } },
  };
  const module = {};
  load(path => {
    const key = path.replace(/\.js$/, '');
    assert.ok(Object.hasOwn(imports, key), 'Importación inesperada de ' + path);
    return imports[key];
  }, module);
  return { ...module.exports, auth, calls, uploads };
}

test('revisar el borrador muestra los cambios sin subir fotos ni guardar en el servidor', async () => {
  const app = setup();
  const current = await app.loadInventoryItem('sol');
  assert.deepEqual(current, original);
  const draft = structuredClone(current);
  draft.product.basePrice = '12500';
  draft.variants[0].stock = '3';
  assert.deepEqual(app.reviewInventoryEdit(current, draft), []);
  Object.assign(draft.product, { name: 'Conjunto Luna', brandId: 'luna', categoryIds: ['sport'],
    subcategory: 'conjuntos', images: [image('frente'), cover] });
  Object.assign(draft.variants[0], { stock: '4', cost: '6075.25', imageUrl: image('azul') });
  const changes = app.reviewInventoryEdit(current, draft, {
    brands: [{ id: 'luna', name: 'Luna Fit' }], categories: [{ id: 'sport', name: 'Deportes' }],
  });
  assert.ok(changes.every(line => typeof line === 'string'));
  for (const detail of [/Conjunto Luna/, /Luna Fit/, /Deportes/, /Conjuntos/i, /foto/i, /costo/i, /existencias|stock|físicas/i]) {
    assert.match(changes.join('\n'), detail);
  }
  assert.deepEqual(app.calls, [{ action: 'get', productId: 'sol' }]);
  assert.deepEqual(app.uploads, []);
  assert.deepEqual(current, original);
});

test('confirmar resuelve las fotos nuevas y guarda una sola edición normalizada del modelo original', async () => {
  const app = setup();
  const current = await app.loadInventoryItem('sol');
  const draft = structuredClone(current);
  const front = image('frente');
  const blue = image('azul');
  Object.assign(draft, { productId: 'otro', version: 'v2' });
  Object.assign(draft.product, { images: [front, cover], basePrice: '15300', cost: 99 });
  Object.assign(draft.variants[0], { stock: '2', cost: '6523.4567', price: '15500', imageUrl: blue, key: 'solo-local' });
  draft.variants[1].imageUrl = cover;
  app.reviewInventoryEdit(current, draft);
  assert.deepEqual(await app.saveInventoryItem(current, draft), receipt);
  assert.equal(app.uploads.length, 2);
  assert.ok(app.uploads.includes(front) && app.uploads.includes(blue));
  assert.deepEqual(app.calls, [{ action: 'get', productId: 'sol' }, {
    action: 'save', productId: 'sol', version: 'v1',
    product: { ...original.product, images: [uploaded('frente'), cover], basePrice: 15300 },
    variants: [{ ...option, stock: 2, cost: 6523.4567, price: 15500, imageUrl: uploaded('azul') },
      { ...original.variants[1], imageUrl: cover }],
  }]);
  assert.deepEqual(current, original);
  assert.equal(draft.product.images[0], front);
  assert.equal(draft.variants[0].imageUrl, blue);
});

test('la revisión distingue publicar, archivar, añadir y reordenar variantes', () => {
  const app = setup();
  const changes = [
    [d => { d.product.visibility = 'published'; }, /publica|tienda/i],
    [d => { Object.assign(d.variants[1], { archived: true, active: false }); }, /archiv/i],
    [d => d.variants.push({ ...d.variants[1], id: null, sku: '', name: 'Negra / S' }), /Negra \/ S/],
    [d => d.variants.reverse(), /orden/i],
  ];
  for (const [change, expected] of changes) {
    const draft = structuredClone(original);
    change(draft);
    assert.match(app.reviewInventoryEdit(original, draft).join('\n'), expected);
  }
  assert.deepEqual(app.calls, []);
});

test('rechaza reservas, costos y fotos inválidas antes de consumir almacenamiento o escribir', async () => {
  const app = setup();
  const current = await app.loadInventoryItem('sol');
  for (const patch of [{ stock: '0' }, { reservedStock: 0 }, { commercialStatus: 'agotado' },
    { cost: '' }, { cost: '6000.00001' }, { imageUrl: 'http://example.invalid/azul.jpg' }]) {
    const draft = structuredClone(current);
    draft.product.images.push(image('nueva'));
    Object.assign(draft.variants[0], patch);
    assert.throws(() => app.reviewInventoryEdit(current, draft));
    await assert.rejects(app.saveInventoryItem(current, draft));
  }
  assert.deepEqual(app.uploads, []);
  assert.deepEqual(app.calls, [{ action: 'get', productId: 'sol' }]);
});

test('sin sesión o con una cuenta anónima no se leen costos, suben archivos ni guardan ediciones', async () => {
  for (const user of [null, { uid: 'cliente', isAnonymous: true }]) {
    const app = setup();
    app.auth.currentUser = user;
    const draft = structuredClone(original);
    draft.product.images.push(image('foto'));
    await assert.rejects(app.loadInventoryItem('sol'));
    await assert.rejects(app.saveInventoryItem(original, draft));
    await assert.rejects(async () => app.deleteInventoryItem(original, testPin));
    await assert.rejects(async () => app.deleteInventoryItem(original, testPin, 'red'));
    await assert.rejects(async () => app.restoreInventoryItem(deleted));
    assert.deepEqual(app.calls, []);
    assert.deepEqual(app.uploads, []);
  }
});

test('si la sesión cambia antes de recibir la ficha, descarta los datos privados de la respuesta', async () => {
  const app = setup();
  const pending = app.loadInventoryItem('sol');
  app.auth.currentUser = { uid: 'otra' };
  await assert.rejects(pending, /sesión/i);
  assert.deepEqual(app.calls, [{ action: 'get', productId: 'sol' }]);
});

test('los errores de permisos o fallos de conexión no exponen detalles internos del servidor', () => {
  const app = setup();
  for (const [code, message] of [['functions/permission-denied', /administradora/i],
    ['functions/not-found', /inventario/i], ['functions/unavailable', /conexión|reintentar/i]]) {
    const result = app.inventoryEditError({ code, message: 'INTERNAL' });
    assert.match(result, message);
    assert.doesNotMatch(result, /INTERNAL/);
  }
});

for (const [cause, onUpload] of [
  ['si falla la subida', () => { throw new Error('No se pudo subir la foto.'); }],
  ['si cambia la sesión durante la subida', auth => { auth.currentUser = { uid: 'otra' }; }],
]) {
  test('no guarda cambios parciales ' + cause, async () => {
    const app = setup({ onUpload });
    const current = await app.loadInventoryItem('sol');
    const draft = structuredClone(current);
    draft.variants[0].imageUrl = image('azul');
    draft.variants[0].cost = '6200';
    await assert.rejects(app.saveInventoryItem(current, draft));
    assert.equal(app.uploads.length, 1);
    assert.deepEqual(app.calls, [{ action: 'get', productId: 'sol' }]);
  });
}

test('un conflicto de versión se comunica a la administradora sin reintentar la escritura', async () => {
  const conflict = Object.assign(new Error('Las existencias cambiaron. Volvé a abrir la ficha.'),
    { code: 'functions/failed-precondition' });
  const app = setup({ onSave: () => { throw conflict; } });
  const current = await app.loadInventoryItem('sol');
  const draft = structuredClone(current);
  draft.variants[0].stock = 2;
  await assert.rejects(app.saveInventoryItem(current, draft), error => {
    assert.match(app.inventoryEditError(error), /cambi|abrir|revis/i);
    return true;
  });
  assert.deepEqual(app.calls.map(c => c.action), ['get', 'save']);
});

test('eliminar distingue el producto de una sola variante y solo envía la identificación, versión y PIN', async () => {
  for (const variantId of [undefined, 'red']) {
    const app = setup();
    const current = await app.loadInventoryItem('sol');
    if (variantId === undefined) current.variants[0].reservedStock = 0;
    assert.deepEqual(await app.deleteInventoryItem(current, testPin, variantId), receipt);
    const target = variantId === undefined ? { action: 'deleteProduct' } : { action: 'deleteVariant', variantId };
    assert.deepEqual(app.calls, [{ action: 'get', productId: 'sol' },
      { ...target, productId: 'sol', version: 'v1', pin: testPin }]);
    assert.deepEqual(app.uploads, []);
  }
});

test('restaurar usa la marca de tiempo de la eliminación sin reenviar la ficha ni el PIN', async () => {
  const app = setup();
  await app.restoreInventoryItem(deleted);
  assert.deepEqual(app.calls, [{ action: 'restoreProduct', productId: 'sol', deletedAt: deleted.inventoryDeletedAt }]);
});

test('un identificador de variante inválido jamás se interpreta como eliminar todo el producto', async () => {
  const app = setup();
  const current = structuredClone(original);
  current.variants[0].reservedStock = 0;
  for (const id of ['', ' ', 'desconocida', null, false, 0, ['red']]) {
    await assert.rejects(async () => app.deleteInventoryItem(current, testPin, id));
  }
  assert.deepEqual(app.calls, []);
});

test('eliminar o archivar exige un PIN de cuatro dígitos antes de enviar datos o subir fotos', async () => {
  const app = setup();
  const current = structuredClone(original);
  current.variants[0].reservedStock = 0;
  const draft = structuredClone(current);
  Object.assign(draft.variants[1], { archived: true, active: false });
  draft.product.images.push(image('nueva'));
  for (const pin of [undefined, null, '', 5858, ['5858'], '582', '05820', ' 0582', '0582\n', 'O582']) {
    await assert.rejects(async () => app.deleteInventoryItem(current, pin));
    await assert.rejects(async () => app.deleteInventoryItem(current, pin, 'red'));
    await assert.rejects(async () => app.saveInventoryItem(current, draft, pin));
  }
  assert.deepEqual(app.calls, []);
  assert.deepEqual(app.uploads, []);
});

test('una confirmación cubre el archivado de varias tallas aun si se reordenan', async () => {
  const app = setup();
  const current = structuredClone(original);
  current.variants.push({ ...current.variants[1], id: 'green', name: 'Verde / S', sku: 'SOL-S' });
  const draft = structuredClone(current);
  for (const row of draft.variants.slice(1)) Object.assign(row, { archived: true, active: false });
  draft.variants.reverse();
  await app.saveInventoryItem(current, draft, testPin);
  assert.deepEqual(app.calls, [{ action: 'save', ...draft, pin: testPin }]);
});

test('editar, reordenar o restaurar una talla ya archivada nunca envía el PIN', async () => {
  const app = setup();
  const current = structuredClone(original);
  Object.assign(current.variants[1], { archived: true, active: false });
  const draft = structuredClone(current);
  draft.product.name = 'Sol nuevo';
  draft.variants.reverse();
  await app.saveInventoryItem(current, draft);
  Object.assign(draft.variants[0], { archived: false, active: true });
  await app.saveInventoryItem(current, draft, testPin);
  assert.equal(app.calls.length, 2);
  for (const call of app.calls) {
    assert.equal(call.action, 'save');
    assert.ok(!Object.hasOwn(call, 'pin'));
  }
});

test('si el servidor rechaza el PIN no reintenta la eliminación ni muestra el valor enviado', async () => {
  const denied = Object.assign(new Error('PIN incorrecto.'), { code: 'functions/invalid-argument' });
  const app = setup({ onSave: () => { throw denied; } });
  await assert.rejects(async () => app.deleteInventoryItem(original, testPin, 'red'), error => {
    assert.equal(app.inventoryEditError(error), denied.message);
    return true;
  });
  assert.equal(app.calls.length, 1);
});
