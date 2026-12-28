import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformWithEsbuild } from 'vite';
import * as photo from '../src/utils/productPhoto.js';

const { prepareProductPhoto, PHOTO_MAX_BYTES } = photo;
const source = new Blob([new Uint8Array([137]), 'PNG\r\n\x1a\n', 'EXIF-GPS'], { type: 'image/png' });
const jpeg = size => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });

function browser(t, { width = 3000, height = 4000, encode = () => jpeg(24000) } = {}) {
  const results = { draws: [], encodes: [], closed: false };
  const image = { width, height, close() { results.closed = true; } };
  const context = {
    fillRect(...rect) { results.white = [this.fillStyle, ...rect]; },
    drawImage(bitmap, ...rect) {
      assert.equal(bitmap, image);
      assert.deepEqual(results.white, ['#fff', ...rect]);
      results.draws.push(rect);
    },
  };
  const canvas = {
    getContext: type => type === '2d' && context,
    toBlob(done, type, quality) {
      assert.equal(type, 'image/jpeg');
      results.encodes.push(quality);
      done(encode(results.encodes.length));
    },
  };
  const original = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
  t.after(() => Object.assign(globalThis, original));
  globalThis.createImageBitmap = async (input, options) => {
    assert.equal(options.imageOrientation, 'from-image');
    assert.equal(input, source);
    return image;
  };
  globalThis.document = { createElement: name => name === 'canvas' && canvas };
  return results;
}

test('rechaza archivos enormes, vacíos, SVG, documentos y contenido con extensión engañosa antes de decodificar', async () => {
  for (const file of [null, new Blob(), new Blob(['<svg/>'], { type: 'image/jpeg' }),
    new Blob(['%PDF'], { type: 'application/pdf' }), new Blob(['<svg/>'], { type: 'image/svg+xml' })]) {
    await assert.rejects(prepareProductPhoto(file), /Elegí una foto/);
  }
  await assert.rejects(prepareProductPhoto(jpeg(15 * 1024 * 1024 + 1)), /15 MB/);
});

test('genera un JPEG nuevo en orientación vertical, con fondo blanco y sin superar los 400 KiB', async t => {
  const state = browser(t, { encode: n => jpeg(n < 3 ? PHOTO_MAX_BYTES + 1 : PHOTO_MAX_BYTES) });
  const result = await prepareProductPhoto(source);
  assert.equal(result.type, 'image/jpeg');
  assert.equal(result.size, 400 * 1024);
  assert.notEqual(source, result);
  assert.deepEqual(state.draws, [[0, 0, 960, 1280], [0, 0, 720, 960]]);
  assert.ok(state.encodes[1] < state.encodes[0]);
  assert.equal(state.closed, true);
});

test('conserva el tamaño de las fotos pequeñas y rechaza una codificación inválida', async t => {
  const state = browser(t, { width: 350, height: 200, encode: n => n === 1 ? jpeg(1000) : null });
  await prepareProductPhoto(source);
  assert.deepEqual(state.draws, [[0, 0, 350, 200]]);
  await assert.rejects(prepareProductPhoto(source), /reducir/);
  assert.equal(state.closed, true);
});

test('evita dibujar imágenes de más de 50 megapíxeles y libera el bitmap', async t => {
  const state = browser(t, { width: 12000, height: 6000 });
  await assert.rejects(prepareProductPhoto(source), /megapíxeles/);
  assert.deepEqual(state.draws, []);
  assert.equal(state.closed, true);
});

test('una preparación ya cancelada no reemplaza la nueva foto', async t => {
  const controller = new AbortController();
  const state = browser(t, { encode: () => { controller.abort(); return jpeg(5000); } });
  await assert.rejects(prepareProductPhoto(source, controller.signal), { name: 'AbortError' });
  assert.equal(state.closed, true);
});

test('el campo permite elegir una foto, conservar enlaces y previsualizar sin subir nada', async () => {
  const file = new URL('../src/components/admin/ProductPhotoField.jsx', import.meta.url);
  const { code } = await transformWithEsbuild(await readFile(file, 'utf8'), file.pathname,
    { loader: 'jsx', jsx: 'automatic', format: 'cjs', target: 'es2022' });
  const require = createRequire(import.meta.url);
  const module = {};
  new Function('require', 'module', code)(id => {
    if (id === '../../utils/productPhoto') return photo;
    assert.ok(['react', 'react/jsx-runtime', 'lucide-react'].includes(id));
    return require(id);
  }, module);
  const render = props => renderToStaticMarkup(createElement(module.exports.default, { onChange: assert.fail, ...props }));
  const empty = render({ value: null });
  assert.match(empty, /type="file" accept="image\/\*"/);
  assert.doesNotMatch(empty, /capture=|type="submit"/);
  assert.match(empty, /Pegar enlace/);
  const existing = render({ value: 'https://example.org/foto.jpg' });
  assert.match(existing, /<img[^>]+src="https:\/\/example.org\/foto.jpg"/);
  assert.match(existing, /Cambiar foto/);
  assert.match(existing, /Quitar foto/);
  const local = render({ value: jpeg(5120), allowUrl: false });
  assert.match(local, /5 KB/);
  assert.doesNotMatch(local, /Pegar enlace/);
});

async function photoClient(t) {
  const path = new URL('../src/services/productPhotoService.js', import.meta.url);
  const { code } = await transformWithEsbuild(await readFile(path, 'utf8'), path.pathname, { format: 'cjs', target: 'es2022' });
  const original = globalThis.FileReader;
  t.after(() => { globalThis.FileReader = original; });
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = 'data:image/jpeg;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  };
  const url = 'https://firebasestorage.googleapis.com/v0/b/aqui-pauli.firebasestorage.app/o/product-images%2Ff.jpg?alt=media&token=test';
  const state = { auth: { currentUser: { uid: 'admin' } }, calls: [], url, send: () => ({ data: { url } }) };
  const module = {};
  new Function('require', 'module', code)(id => {
    if (id === '../utils/productPhoto') return photo;
    if (id === '../firebase') return state;
    assert.equal(id, 'firebase/functions');
    return { httpsCallable: (_, name) => {
      assert.equal(name, 'uploadProductPhoto');
      return async data => { state.calls.push(data); return state.send(); };
    } };
  }, module);
  return { state, ...module.exports };
}

test('el cliente acepta solo enlaces HTTPS nuevos o fotos preparadas y comparte el envío entre reintentos', async t => {
  const { state, photoUrl, galleryUrls } = await photoClient(t);
  const image = jpeg(12);
  assert.equal(await photoUrl(null), '');
  assert.equal(await photoUrl(' https://example.org/1 '), 'https://example.org/1');
  for (const invalid of ['data:image/jpeg', 'http://inseguro', jpeg(PHOTO_MAX_BYTES + 1), source]) {
    await assert.rejects(photoUrl(invalid));
  }
  assert.deepEqual(state.calls, []);
  const [a, b] = await Promise.all([photoUrl(image), photoUrl(image)]);
  assert.equal(a, state.url);
  assert.equal(a, b);
  assert.deepEqual(await galleryUrls([image, 'https://example.org/2']), [a, 'https://example.org/2']);
  assert.deepEqual(state.calls, [{ jpeg: Buffer.alloc(12).toString('base64') }]);
});

test('no envía fotos sin sesión, permite reintentar con conexión y rechaza otros destinos', async t => {
  const { state, photoUrl } = await photoClient(t);
  const image = jpeg(14);
  state.auth.currentUser = null;
  await assert.rejects(photoUrl(image), /sesión/);
  assert.equal(state.calls.length, 0);
  state.auth.currentUser = { uid: 'admin' };
  state.send = () => { throw { code: 'functions/unavailable' }; };
  await assert.rejects(photoUrl(image), /conexión/);
  state.send = () => ({ data: { url: 'https://example.org/otro' } });
  await assert.rejects(photoUrl(image), /verificar/);
  state.send = () => ({ data: { url: state.url } });
  assert.equal(await photoUrl(image), state.url);
  assert.equal(state.calls.length, 3);
  state.auth.currentUser = { uid: 'otro' };
  state.send = () => { state.auth.currentUser = null; return { data: { url: state.url } }; };
  await assert.rejects(photoUrl(image), /sesión cambió/);
});
