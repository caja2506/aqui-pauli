import { collection, doc, runTransaction, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { validSportswearType } from '../utils/sportswear';
import { slugify } from '../utils/formatters';
import { buildLeggingDraft, validateAdjustment } from '../utils/inventory';

// Solo guardar las opciones de vista,
// nunca las búsquedas, el inventario ni los permisos del administrador.
export function saveInventoryView(uid, view) {
  const { scope, subcategory = '', brand, visibility, stock, showPrice, showSku } = view;
  return updateDoc(doc(db, 'users_roles', uid), {
    inventoryView: { scope, subcategory, brand, visibility, stock, showPrice, showSku },
  });
}

export function setProductSubcategory(product, id) {
  if (id !== '' && id !== 'none' && !validSportswearType(id)) throw new Error('Revisá la subcategoría.');
  const ref = doc(db, 'products', product.id);
  return runTransaction(db, async tx => {
    const current = (await tx.get(ref)).data();
    if (!current || current.deleted || current.inventorySubcategory !== product.inventorySubcategory) {
      throw new Error('El producto cambió. Cerrá esta ventana y revisá el modelo.');
    }
    tx.update(ref, { inventorySubcategory: id });
  });
}

export async function createLeggingDraft(data) {
  const { product, variants } = buildLeggingDraft(data);
  const ref = doc(collection(db, 'products'));
  const now = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(ref, {
    ...product, slug: slugify(product.name), createdAt: now, updatedAt: now,
    brandRef: data.brand ? doc(db, 'brands', data.brand) : null,
    categoryRefs: data.category ? [doc(db, 'categories', data.category)] : [],
  });
  for (const variant of variants) {
    const option = doc(collection(ref, 'variants'));
    batch.set(option, { ...variant, sku: 'LIC-' + option.id.slice(0, 10).toUpperCase() });
  }
  await batch.commit();
}

export function adjustStock(row, next) {
  const parent = doc(db, 'products', row.product.id);
  const option = doc(parent, 'variants', row.variant.id);
  return runTransaction(db, async tx => {
    const product = await tx.get(parent);
    const variant = await tx.get(option);
    const change = validateAdjustment(row, product.data(), variant.data(), next);
    if (product.data().name !== row.product.name || variant.data().sku !== row.variant.sku
        || (variant.data().supplyType ?? product.data().supplyType ?? 'stock_propio') !== 'stock_propio') {
      throw new Error('La variante cambió. Volvé a revisar el inventario.');
    }
    tx.update(option, change);
  });
}

// Conservar las referencias hasta resolver el envío. Al reintentar después
// de una pérdida de conexión, nunca reemplazar un borrador ya registrado.
export function chatDraftRefs() {
  const product = doc(collection(db, 'products'));
  return { product, variant: doc(collection(product, 'variants')) };
}

export async function saveChatDraft(refs, data) {
  const { product, variants: [variant] } = buildLeggingDraft(data);
  const now = new Date().toISOString();
  return runTransaction(db, async tx => {
    const [oldProduct, oldVariant] = await Promise.all([tx.get(refs.product), tx.get(refs.variant)]);
    if (oldProduct.exists() || oldVariant.exists()) {
      throw new Error('Esta solicitud ya se procesó. Revisá la prenda en Inventario.');
    }
    tx.set(refs.product, {
      ...product, slug: slugify(product.name), createdAt: now, updatedAt: now, brandRef: null, categoryRefs: [],
    });
    tx.set(refs.variant, { ...variant, sku: 'LIC-' + refs.variant.id.slice(0, 10).toUpperCase() });
  });
}
