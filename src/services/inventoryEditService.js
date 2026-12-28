import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../firebase';
import { photoUrl } from './productPhotoService';
import { sportswearTypes } from '../utils/sportswear';
import { normalizeInventoryEdit } from '../../functions/lib/inventoryFields.mjs';

const money = n => '₡' + Number(n).toLocaleString('es-CR', { maximumFractionDigits: 4 });
const price = n => n == null ? 'Precio base' : money(n);
const cost = n => n == null ? 'Sin costo registrado' : money(n);
const visibility = { hidden: 'Sin publicar', published: 'Publicado', unlisted: 'Solo con enlace' };
const status = { stock_propio: 'Stock propio', bajo_pedido: 'Bajo pedido', agotado: 'Agotado', disponible: 'Disponible' };
const subcategory = id => !id ? 'Automática' : sportswearTypes.find(t => t.id === id)?.label || 'Fuera de ropa deportiva';
const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const nameOf = (list, id) => list.find(x => x.id === id)?.name || id;

// La vista previa valida el mismo borrador que el servidor sin enviar fotos ni datos.
export function reviewInventoryEdit(original, draft, { brands = [], categories = [] } = {}) {
  const { product, variants } = normalizeInventoryEdit(original, draft, { local: true });
  const old = original.product;
  const changes = [];
  const change = (label, a, b, fmt = String) => {
    if (a !== b) changes.push(label + ' · ' + fmt(a) + ' → ' + fmt(b));
  };
  change('Nombre', old.name, product.name);
  change('Visibilidad', old.visibility, product.visibility, v => visibility[v]);
  change('Precio base', old.basePrice, product.basePrice, n => n ? money(n) : 'Sin precio');
  change('Subcategoría', old.subcategory, product.subcategory, subcategory);
  change('Marca', old.brandId, product.brandId, id => nameOf(brands, id) || 'Sin marca');
  if (!sameList(old.categoryIds, product.categoryIds)) {
    changes.push('Categorías · ' + (product.categoryIds.map(id => nameOf(categories, id)).join(', ') || 'Sin categoría'));
  }
  if (old.description !== product.description) changes.push(product.description ? 'Descripción actualizada' : 'Se quitará la descripción');
  if (!sameList(old.images, product.images)) {
    changes.push('Fotos del modelo · ' + old.images.length + ' → ' + product.images.length +
      (old.images[0] !== product.images[0] ? (product.images.length ? ' · Nueva portada' : ' · Sin portada') : ' · Galería actualizada'));
  }
  const previous = new Map(original.variants.map(row => [row.id, row]));
  if (original.variants.some((row, i) => row.id !== variants[i].id)) changes.push('Nuevo orden de las variantes');
  for (const row of variants) {
    const was = previous.get(row.id);
    const title = row.name || row.sku || 'Única';
    if (!was) {
      const details = [row.sku || 'SKU automático', row.supplyType === 'bajo_pedido' ? 'Bajo pedido' : 'Existencias ' + row.stock,
        price(row.price), row.cost != null && 'Costo ' + cost(row.cost), row.imageUrl && 'Con foto',
        !row.active && 'Inactiva', row.commercialStatus !== 'disponible' && status[row.commercialStatus]];
      changes.push('Nueva variante · ' + title + ' · ' + details.filter(Boolean).join(' · '));
      continue;
    }
    if (was.archived !== row.archived) changes.push((row.archived ? 'Archivar ' : 'Restaurar ') + title);
    if (row.archived) continue;
    change('Variante', was.name, row.name, n => n || 'Única');
    change(title + ' · SKU', was.sku, row.sku, s => s || 'Sin código');
    change(title + ' · Existencias', was.stock, row.stock);
    change(title + ' · Precio', was.price, row.price, price);
    change(title + ' · Costo privado', was.cost, row.cost, cost);
    change(title + ' · Abastecimiento', was.supplyType, row.supplyType, s => status[s] || s);
    change(title + ' · Estado', was.commercialStatus, row.commercialStatus, s => status[s] || s);
    change(title + ' · Tienda', was.active, row.active, active => active ? 'Activa' : 'Inactiva');
    if (was.imageUrl !== row.imageUrl) changes.push(title + (row.imageUrl ? ' · Nueva foto' : ' · Quitar foto'));
  }
  return changes;
}

function checkSession(user) {
  if (!user || user.isAnonymous || auth.currentUser !== user) throw new Error('Revisá tu sesión de administración y volvé a abrir la ficha.');
}

async function send(payload, user) {
  checkSession(user);
  const call = httpsCallable(functions, 'manageInventoryItem', { timeout: 65000 });
  const result = await call(payload);
  checkSession(user);
  return result.data;
}

export function loadInventoryItem(productId) {
  return send({ action: 'get', productId }, auth.currentUser);
}

function confirmation(pin) {
  if (typeof pin !== 'string' || !/^[0-9]{4}$/.test(pin)) throw new Error('Ingresá los 4 dígitos de la contraseña.');
  return { pin };
}

export function archivesVariants(original, draft) {
  const archived = new Set(original.variants.filter(v => v.archived).map(v => v.id));
  return draft.variants.some(v => v.archived && !archived.has(v.id));
}

export async function deleteInventoryItem(original, pin, variantId) {
  if (variantId !== undefined && (typeof variantId !== 'string' || !variantId.trim() ||
      !original.variants.some(row => row.id === variantId))) throw new Error('Revisá la variante seleccionada.');
  const target = variantId === undefined ? { action: 'deleteProduct' } : { action: 'deleteVariant', variantId };
  return send({ ...target, productId: original.productId, version: original.version, ...confirmation(pin) }, auth.currentUser);
}

export function restoreInventoryItem(product) {
  return send({ action: 'restoreProduct', productId: product.id, deletedAt: product.inventoryDeletedAt }, auth.currentUser);
}

export async function saveInventoryItem(original, draft, pin) {
  const user = auth.currentUser;
  checkSession(user);
  const { product, variants } = normalizeInventoryEdit(original, draft, { local: true });
  const approval = archivesVariants(original, { variants }) ? confirmation(pin) : {};
  // Subir en serie para no saturar la conexión del celular. Se reutilizan los enlaces anteriores.
  for (const [i, value] of product.images.entries()) {
    if (typeof value !== 'string') {
      checkSession(user);
      product.images[i] = await photoUrl(value);
    }
  }
  for (const row of variants) {
    if (typeof row.imageUrl !== 'string') {
      checkSession(user);
      row.imageUrl = await photoUrl(row.imageUrl);
    }
  }
  return send({ action: 'save', productId: original.productId, version: original.version, product, variants, ...approval }, user);
}

export function inventoryEditError(error) {
  const code = error?.code?.replace(/^functions\//, '');
  if (code === 'unauthenticated' || code === 'permission-denied') return 'Iniciá sesión con una cuenta administradora.';
  if (code === 'not-found') return 'El modelo ya no está disponible. Volvé a abrir Inventario.';
  if ((!code || ['invalid-argument', 'failed-precondition'].includes(code)) && error?.message) return error.message;
  return 'No se pudo comprobar el resultado. Revisá la conexión y volvé a abrir la ficha antes de reintentar.';
}
