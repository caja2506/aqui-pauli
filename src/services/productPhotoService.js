import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../firebase';
import { PHOTO_MAX_BYTES } from '../utils/productPhoto';

// Los reintentos de la misma ficha pueden volver a usar la foto ya subida.
// Un nuevo inicio de sesión no hereda la caché de otra persona.
const uploads = new WeakMap();
const bucketPrefix = 'https://firebasestorage.googleapis.com/v0/b/aqui-pauli.firebasestorage.app/o/product-images%2F';

function readJpeg(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reader.onabort = () => reject(new Error('No se pudo leer la foto. Elegila otra vez.'));
    reader.readAsDataURL(blob);
  });
}

async function upload(photo, user) {
  const jpeg = await readJpeg(photo);
  if (auth.currentUser !== user) throw new Error('La sesión cambió. Volvé a abrir la ficha.');
  const send = httpsCallable(functions, 'uploadProductPhoto', { timeout: 60000 });
  let result;
  try {
    result = await send({ jpeg });
  } catch (e) {
    if (['functions/unauthenticated', 'functions/permission-denied'].includes(e.code)) {
      throw new Error('Necesitás una sesión de administración para subir fotos.');
    }
    if (e.code === 'functions/invalid-argument') throw new Error('No se pudo validar la foto. Probá con otra imagen.');
    if (e.code === 'functions/resource-exhausted') throw new Error('Se alcanzó el límite de fotos. Podés usar un enlace o guardar sin foto.');
    throw new Error('No se pudo subir la foto. Revisá la conexión y volvé a intentar o usá un enlace.');
  }
  const url = result?.data?.url;
  if (typeof url !== 'string' || !url.startsWith(bucketPrefix)) throw new Error('No se pudo verificar el enlace de la foto.');
  return url;
}

export async function photoUrl(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'string') {
    const url = value.trim();
    if (!url) return '';
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password) return url;
    } catch {
      // Mostrar una indicación legible en lugar del error del navegador.
    }
    throw new Error('Usá un enlace de foto HTTPS válido.');
  }
  if (!(value instanceof Blob) || value.type !== 'image/jpeg' || !value.size || value.size > PHOTO_MAX_BYTES) {
    throw new Error('Volvé a seleccionar la foto para reducirla antes de guardar.');
  }
  const user = auth.currentUser;
  if (!user || user.isAnonymous) throw new Error('Iniciá sesión para subir una foto.');
  let entry = uploads.get(value);
  if (!entry || entry.user !== user) {
    entry = { user, task: upload(value, user) };
    uploads.set(value, entry);
  }
  try {
    const url = await entry.task;
    if (auth.currentUser !== user) throw new Error('La sesión cambió. Volvé a abrir la ficha.');
    return url;
  } catch (error) {
    if (uploads.get(value) === entry) uploads.delete(value);
    throw error;
  }
}

// Conservar los enlaces anteriores de la galería, incluso en fichas antiguas.
export function galleryUrls(images) {
  return Promise.all(images.map(value => typeof value === 'string' ? value : photoUrl(value)));
}
