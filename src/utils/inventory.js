import { matchesCategory } from './storeCategories.js';

export const normalize = value => String(value ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export const defaultView = {
  scope: 'licras', brand: '', visibility: '', stock: '', showPrice: true, showSku: true,
};

export function inventoryView(saved, categories, brands) {
  const result = { ...defaultView };
  if (!saved) return result;
  if (saved.scope === 'all' || categories.some(c => 'cat:' + c.id === saved.scope)) result.scope = saved.scope;
  if (brands.some(b => b.id === saved.brand)) result.brand = saved.brand;
  if (['published', 'hidden'].includes(saved.visibility)) result.visibility = saved.visibility;
  if (['free', 'empty', 'reserved', 'order', 'missing'].includes(saved.stock)) result.stock = saved.stock;
  for (const key of ['showPrice', 'showSku']) {
    if (typeof saved[key] === 'boolean') result[key] = saved[key];
  }
  return result;
}

export function isLegging(name) {
  return /\b(l[yi]cras?|legg?ings?)\b/.test(normalize(name));
}

export function selectProducts(products, categories, view) {
  const byId = Object.fromEntries(categories.map(c => [c.id, c]));
  const leggings = categories.filter(c => isLegging(c.name) || isLegging(c.slug));
  return products.filter(p => {
    if (p.deleted) return false;
    if (view.brand && (p.brandRef?.id ?? p.brandId) !== view.brand) return false;
    if (view.visibility && (p.active && !p.unlisted ? 'published' : 'hidden') !== view.visibility) return false;
    if (view.scope === 'all') return true;
    const product = { categoryRefs: [...(p.categoryRefs || []), ...(p.categoryIds || [])] };
    if (view.scope === 'licras') {
      return p.inventoryGroup === 'licras' || isLegging(p.name)
        || leggings.some(c => matchesCategory(product, c.id, byId));
    }
    return matchesCategory(product, view.scope.slice(4), byId);
  }).sort((a, b) => (a.name || '').localeCompare(b.name, 'es', { numeric: true }));
}

// Las unidades libres son físicas menos reservadas, independientemente de la publicación.
// No usar el límite de compra por cliente ni el cupo virtual de productos bajo pedido.
export function quantities(product, variant) {
  if (!variant) return { kind: 'missing' };
  if ((variant.supplyType ?? product.supplyType) === 'bajo_pedido') return { kind: 'order' };
  const physical = variant.stock ?? 0;
  const reserved = variant.reservedStock ?? 0;
  if (![physical, reserved].every(n => Number.isSafeInteger(n) && n >= 0) || reserved > physical) {
    return { kind: 'invalid' };
  }
  return { kind: physical > reserved ? 'free' : 'empty', physical, reserved, free: physical - reserved };
}

export function inventoryRows(products, variants, brands, { stock, search = '' }) {
  const terms = normalize(search).split(/\s+/).filter(Boolean);
  const names = new Map(brands.map(b => [b.id, b.name]));
  return products.flatMap(product => {
    const brand = names.get(product.brandRef?.id ?? product.brandId);
    const rows = (variants[product.id] || []).filter(v => !v.deleted);
    if (!rows.length) rows.push(null);
    return rows.flatMap(variant => {
      const counts = quantities(product, variant);
      if (stock && !(stock === 'reserved' ? counts.reserved > 0 : counts.kind === stock)) return [];
      const details = [product.name, brand, variant?.name, variant?.sku, ...Object.values(variant?.attributes || {})];
      const text = normalize(details.join(' '));
      const words = text.split(/[^a-z0-9]+/);
      if (!terms.every(t => /^(?:.|x+[sl]|[2-9]xl)$/.test(t) ? words.includes(t) : text.includes(t))) return [];
      return [{ product, brand, variant, ...counts }];
    });
  });
}

export function buildLeggingDraft({ name, price, image, variants }) {
  const basePrice = Number(price);
  if (!name.trim() || !variants.length) throw new Error('Ingresá el modelo y al menos una talla.');
  if (price !== '' && (!Number.isSafeInteger(basePrice) || basePrice < 1000)) {
    throw new Error('El precio debe ser de al menos ₡1 000. Podés dejarlo en blanco.');
  }
  if (image.trim() && !/^https:\/\//i.test(image.trim())) throw new Error('Usá una foto con enlace HTTPS.');
  const combinations = new Set();
  const options = variants.map(({ color, size, stock }, order) => {
    const label = [color.trim(), size.trim().toUpperCase()].join(' / ');
    if (!color.trim() || !size.trim()) throw new Error('Completá el color y la talla.');
    if (combinations.has(normalize(label))) throw new Error('Hay una talla repetida para el mismo color.');
    combinations.add(normalize(label));
    if (stock === '' || !Number.isSafeInteger(Number(stock)) || Number(stock) < 0) {
      throw new Error('Ingresá cantidades enteras de cero en adelante.');
    }
    return {
      name: label, stock: Number(stock), reservedStock: 0, price: null, order,
      commercialStatus: 'disponible', supplyType: 'stock_propio', active: true,
      // El nombre se edita en Productos. No duplicar la talla y el color.
      imageUrl: '', attributes: {},
    };
  });
  return {
    product: {
      name: name.trim(), description: '', basePrice, images: image.trim() ? [image.trim()] : [],
      active: false, deleted: false, inventoryGroup: 'licras',
    },
    variants: options,
  };
}

export function validateAdjustment(row, product, variant, next) {
  if (!product || product.deleted || !variant || variant.deleted) {
    throw new Error('El producto o la variante ya no existe.');
  }
  const current = quantities(product, variant);
  if (current.physical == null || row.physical !== current.physical || row.reserved !== current.reserved
      || row.product.active !== product.active || row.variant.name !== variant.name) {
    throw new Error('La ficha o las existencias cambiaron. Cerrá y revisá la cantidad actual antes de ajustar.');
  }
  if (!Number.isSafeInteger(next) || next < current.reserved) {
    throw new Error('La cantidad física debe ser un entero que cubra todas las reservas.');
  }
  return { stock: next };
}
