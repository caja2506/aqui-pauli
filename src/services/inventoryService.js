import { collection, doc, runTransaction, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { slugify } from '../utils/formatters';
import { buildLeggingDraft, validateAdjustment } from '../utils/inventory';

// Solo guardar las opciones de vista,
// nunca las búsquedas, el inventario ni los permisos del administrador.
export function saveInventoryView(uid, view) {
  const { scope, brand, visibility, stock, showPrice, showSku } = view;
  return updateDoc(doc(db, 'users_roles', uid), {
    inventoryView: { scope, brand, visibility, stock, showPrice, showSku },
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
    tx.update(option, validateAdjustment(row, product.data(), variant.data(), next));
  });
}
