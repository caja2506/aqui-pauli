import { matchesCategory } from './storeCategories.js';
import { normalize, sportswearType, sportswearTypes, validSportswearType } from './sportswear.js';
export { normalize, isLegging } from './sportswear.js';

export const defaultView = {
  scope: 'licras', subcategory: '', brand: '', visibility: '', stock: '', showPrice: true, showSku: true,
};

export function inventoryView(saved, categories, brands) {
  const result = { ...defaultView };
  if (!saved) return result;
  if (saved.scope === 'all' || categories.some(c => 'cat:' + c.id === saved.scope)) result.scope = saved.scope;
  if (result.scope === 'licras' && validSportswearType(saved.subcategory)) result.subcategory = saved.subcategory;
  if (brands.some(b => b.id === saved.brand)) result.brand = saved.brand;
  if (['published', 'hidden'].includes(saved.visibility)) result.visibility = saved.visibility;
  if (['free', 'empty', 'reserved', 'order', 'missing'].includes(saved.stock)) result.stock = saved.stock;
  for (const key of ['showPrice', 'showSku']) {
    if (typeof saved[key] === 'boolean') result[key] = saved[key];
  }
  return result;
}

// Mantener la opción de ropa incluso si todavía no se ha creado ninguna prenda.
// Las demás opciones respetan el árbol de categorías que ya utiliza la tienda.
export function saleGroups(categories, filter) {
  const tree = categories.filter(c => c.name && !c.deleted).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const byId = Object.fromEntries(tree.map(c => [c.id, c]));
  const parent = c => c.parentId?.id || c.parentId;
  const option = c => ({
    id: 'cat:' + c.id,
    label: ['ropa deportiva', 'todo el inventario'].includes(normalize(c.name)) ? c.name + ' (tienda)' : c.name,
  });
  const roots = tree.filter(c => !byId[parent(c)]).map(option);
  const groups = [{ id: 'licras', label: 'Ropa deportiva' }, { id: 'all', label: 'Todo el inventario' }, ...roots];
  const group = groups.some(g => g.id === filter.group) ? filter.group : 'licras';
  let children = [];
  if (group === 'licras') children = sportswearTypes;
  else if (group.startsWith('cat:')) {
    children = tree.filter(c => matchesCategory({ categoryRefs: [parent(c)] }, group.slice(4), byId)).map(option);
  }
  const subcategory = children.some(c => c.id === filter.subcategory) ? filter.subcategory : '';
  const scope = group === 'licras' ? group : subcategory || group;
  return { groups, group, children, subcategory, scope };
}

export function selectProducts(products, categories, view) {
  const byId = Object.fromEntries(categories.map(c => [c.id, c]));
  return products.filter(p => {
    if (p.deleted) return false;
    if (view.brand && (p.brandRef?.id ?? p.brandId) !== view.brand) return false;
    if (view.visibility && (p.active && !p.unlisted ? 'published' : 'hidden') !== view.visibility) return false;
    if (view.scope === 'all') return true;
    if (view.scope === 'licras') {
      const type = sportswearType(p, byId);
      return type && (!view.subcategory || type === view.subcategory);
    }
    const product = { categoryRefs: [...(p.categoryRefs || []), ...(p.categoryIds || [])] };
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

export function matchesInventorySearch({ product, brand, variant }, search) {
  if (!search) return true;
  const terms = normalize(search).split(/\s+/).filter(Boolean);
  const details = [product.name, brand, variant?.name, variant?.sku, ...Object.values(variant?.attributes || {})];
  const text = normalize(details.join(' '));
  const words = text.split(/[^a-z0-9]+/);
  return terms.every(t => /^(?:.|x+[sl]|[2-9]xl)$/.test(t) ? words.includes(t) : text.includes(t));
}

export function inventoryRows(products, variants, brands, { stock, search = '' }) {
  const names = new Map(brands.map(b => [b.id, b.name]));
  return products.flatMap(product => {
    const brand = names.get(product.brandRef?.id ?? product.brandId);
    const rows = (variants[product.id] || []).filter(v => !v.deleted);
    if (!rows.length) rows.push(null);
    return rows.flatMap(variant => {
      const counts = quantities(product, variant);
      if (stock && !(stock === 'reserved' ? counts.reserved > 0 : counts.kind === stock)) return [];
      if (!matchesInventorySearch({ product, brand, variant }, search)) return [];
      return [{ product, brand, variant, ...counts }];
    });
  });
}

export function buildLeggingDraft({ name, price, image, variants, subcategory = 'leggings' }) {
  if (!validSportswearType(subcategory)) throw new Error('Elegí una subcategoría de ropa deportiva.');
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
      active: false, deleted: false, inventoryGroup: 'licras', inventorySubcategory: subcategory,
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
