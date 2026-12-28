import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithEsbuild } from 'vite';
import { createMemoryFirestore } from '../functions/test/helpers/memoryFirestore.js';
import * as inventory from '../src/utils/inventory.js';
import * as sportswear from '../src/utils/sportswear.js';
import * as formatters from '../src/utils/formatters.js';

// Ejecutar ambos servicios reales, sin cargar las credenciales ni los SDK de Firebase.
const services = await Promise.all(['inventoryService', 'productService'].map(async name => {
  const file = new URL('../src/services/' + name + '.js', import.meta.url);
  const { code } = await transformWithEsbuild(await readFile(file, 'utf8'), file.pathname,
    { loader: 'js', format: 'cjs', target: 'es2022' });
  return new Function('require', 'module', code);
}));

const file = new Blob(['foto'], { type: 'image/jpeg' });
const uploaded = 'https://example.invalid/foto.jpg';
const cover = 'https://example.invalid/principal.jpg';
const extra = 'https://example.invalid/dorso.jpg';
const draft = { name: 'Conjunto Sol', subcategory: 'conjuntos', price: 12500, image: file,
  variants: [{ size: 'M', color: 'Negro', stock: 3 }] };
const model = 'products/sol';
const option = model + '/variants/m';
const seed = {
  [model]: { name: draft.name, images: [cover, extra], active: false, deleted: false },
  [option]: { name: 'Negro / M', imageUrl: cover, stock: 3, reservedStock: 1 },
};

function setup(initial = {}, fail = false) {
  const memory = createMemoryFirestore(initial);
  const uploads = [];
  const photoUrl = async value => {
    if (!(value instanceof Blob)) return value || '';
    uploads.push(value);
    if (fail) throw new Error('No se pudo subir la foto');
    return uploaded;
  };
  const imports = {
    '../utils/inventory': inventory, '../utils/sportswear': sportswear, '../utils/formatters': formatters,
    '../firebase': { db: memory.db },
    './productPhotoService': { photoUrl, galleryUrls: images => Promise.all(images.map(photoUrl)) },
    'firebase/firestore': {
      collection: (parent, ...parts) => parent.collection(parts.join('/')),
      doc: (parent, ...parts) => parent.doc(parts.length ? parts.join('/') : undefined),
      setDoc: (ref, data) => ref.set(data),
      updateDoc: (ref, data) => ref.update(data),
      writeBatch: db => db.batch(),
      runTransaction: (db, callback) => db.runTransaction(tx => callback({
        ...tx, get: async ref => {
          const snap = await tx.get(ref);
          return { ...snap, exists: () => snap.exists };
        },
      })),
    },
  };
  const api = {};
  for (const load of services) {
    const module = {};
    load(path => {
      const key = path.replace(/\.js$/, '');
      assert.ok(Object.hasOwn(imports, key), 'Importación inesperada de ' + path);
      return imports[key];
    }, module);
    Object.assign(api, module.exports);
  }
  return { ...memory, ...api, uploads };
}

for (const [source, save] of [
  ['Inventario', app => app.createLeggingDraft(draft)],
  ['Asistente', app => app.saveChatDraft(app.chatDraftRefs(), draft)],
]) {
  test(source + ' guarda una URL en el borrador y conserva la prenda sin publicar', async () => {
    const app = setup();
    await save(app);
    assert.deepEqual(app.uploads, [file]);
    const [path] = Object.keys(app.store).filter(key => /^products\/[^/]+$/.test(key));
    assert.equal(Object.keys(app.store).length, 2);
    assert.deepEqual(app.get(path).images, [uploaded]);
    assert.equal(app.get(path).active, false);
    assert.equal(app.get(path).inventorySubcategory, 'conjuntos');
    const variant = Object.keys(app.store).find(key => key.startsWith(path + '/variants/'));
    assert.equal(app.get(variant).stock, 3);
  });

  test(source + ' no crea ni el modelo ni sus tallas si falla la subida', async () => {
    const app = setup({}, true);
    await assert.rejects(save(app), /subir la foto/);
    assert.deepEqual(app.store, {});
  });
}

test('las tallas se validan antes de subir la foto y un borrador sin foto sigue siendo válido', async () => {
  const app = setup();
  await assert.rejects(app.createLeggingDraft({ ...draft, variants: [...draft.variants, ...draft.variants] }), /repetida/);
  assert.deepEqual(app.store, {});
  const refs = app.chatDraftRefs();
  await app.saveChatDraft(refs, { ...draft, image: null });
  assert.deepEqual(app.get(refs.product.path).images, []);
  assert.deepEqual(app.uploads, []);
});

test('la foto principal se puede reemplazar o quitar sin afectar la galería, la publicación ni las reservas', async () => {
  const app = setup(seed);
  const current = () => ({ id: 'sol', ...app.get(model) });
  await app.saveMainPhoto(current(), file);
  assert.deepEqual(app.get(model).images, [uploaded, extra]);
  await app.saveMainPhoto(current(), null);
  assert.deepEqual(app.get(model).images, [extra]);
  assert.deepEqual(app.uploads, [file]);
  assert.equal(app.get(model).active, false);
  assert.deepEqual(app.get(option), seed[option]);
});

test('si la prenda se publica mientras se edita la foto en Inventario, pide revisarla de nuevo', async () => {
  const app = setup(seed);
  const published = { ...seed[model], active: true };
  await app.set(model, published);
  await assert.rejects(app.saveMainPhoto({ id: 'sol', ...seed[model] }, file), /cambi/);
  assert.deepEqual(app.get(model), published);
});

test('Productos conserva enlaces adicionales y guarda la foto de la variante por separado', async () => {
  const app = setup();
  const id = await app.createProduct({ name: draft.name, images: [file, extra] });
  const variantId = await app.createVariant(id, { name: 'Negro / M', imageUrl: file, stock: 1 });
  assert.deepEqual(app.get('products/' + id).images, [uploaded, extra]);
  assert.equal(app.get('products/' + id + '/variants/' + variantId).imageUrl, uploaded);
});

test('editar producto y variante conserva el estado de publicación, las existencias y las reservas', async () => {
  const app = setup(seed);
  await app.updateProduct('sol', { images: [file, extra] }, seed[model].images);
  await app.updateVariant('sol', 'm', { imageUrl: file }, cover);
  assert.deepEqual(app.get(model).images, [uploaded, extra]);
  assert.equal(app.get(model).active, false);
  assert.deepEqual(app.get(option), { ...seed[option], imageUrl: uploaded });
});

for (const [source, target, change] of [
  ['Foto principal', model, app => app.saveMainPhoto({ ...seed[model], id: 'sol' }, file)],
  ['Producto', model, app => app.updateProduct('sol', { images: [file], name: 'Otro' }, seed[model].images)],
  ['Variante', option, app => app.updateVariant('sol', 'm', { imageUrl: file, name: 'Otra' }, cover)],
]) {
  test(source + ' deja los datos intactos si falla la subida', async () => {
    const app = setup(seed, true);
    await assert.rejects(change(app), /subir la foto/);
    assert.deepEqual(app.store, seed);
  });

  test(source + ' detecta una edición concurrente sin sobrescribirla ni volver a subir la foto', async () => {
    const app = setup(seed);
    const changed = { ...seed[target], ...(target === model ? { images: [extra] } : { imageUrl: extra }) };
    app.db.beforeCommit = async ({ attempt }) => {
      if (attempt === 0) await app.set(target, changed);
    };
    await assert.rejects(change(app), /cambi|foto|imagen/i);
    assert.deepEqual(app.store, { ...seed, [target]: changed });
    assert.equal(app.stats.retries, 1);
    assert.deepEqual(app.uploads, [file]);
  });
}
