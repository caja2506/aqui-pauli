import { minimumCatalogPrice, isFullPerfume } from './catalogSafety.mjs';
import { isSaleDecant } from './decantSale.mjs';
import { getVariantPrice } from './catalogPrice.mjs';

const types = ['', 'none', 'leggings', 'conjuntos', 'shorts', 'camisetas', 'tops', 'capris', 'enterizos',
  'faldas', 'vestidos', 'joggers', 'chaquetas', 'otras'];
const fail = message => { throw new Error(message); };
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const folded = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s*\/\s*/g, '/')
  .replace(/\s+/g, ' ').trim().toLowerCase();
export const validInventoryId = v => typeof v === 'string' && /^[^/\u0000-\u001f]{1,256}$/.test(v)
  && v === v.trim() && !/^(?:\.{1,2}|__.*__)$/.test(v);
function text(value, label, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail('Revisá ' + label + '.');
  return value.trim();
}
function choice(value, options, label) {
  if (!options.includes(value)) fail('Revisá ' + label + '.');
  return value;
}
function amount(value, label, min = 0, decimals = 0, max = 1e9) {
  const raw = String(value).trim();
  if (!['string', 'number'].includes(typeof value) || !/^\d+(?:\.\d+)?$/.test(raw)
    || (raw.split('.')[1] || '').length > decimals || Number(raw) < min || Number(raw) > max) {
    fail('Revisá ' + label + (min >= 1000 ? '. Mínimo ₡' + min.toLocaleString('es-CR') : '') + '.');
  }
  return Number(raw);
}
const blank = value => value === '' || value === null;
function picture(value, previous, local) {
  if (local && typeof Blob !== 'undefined' && value instanceof Blob) return value;
  if (value === '' || value === null) return '';
  if (typeof value === 'string' && previous.includes(value)) return value;
  const url = text(value, 'el enlace de la foto', 4096);
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password) return url;
  } catch { /* El mismo aviso sirve para una dirección incompleta. */ }
  fail('Usá enlaces HTTPS válidos para las fotos.');
}

function header(previous, p, local) {
  if (!plain(p) || p.productKind !== previous.productKind || !Array.isArray(p.categoryIds)
      || p.categoryIds.some(id => !validInventoryId(id)) || (p.brandId !== '' && !validInventoryId(p.brandId))
      || !Array.isArray(p.images)) fail('Revisá los datos del modelo.');
  const images = p.images.map(value => picture(value, previous.images, local)).filter(Boolean);
  if (images.length > Math.max(12, previous.images.length)) fail('Seleccioná hasta 12 fotos para el modelo.');
  const categoryIds = [...new Set(p.categoryIds)];
  const min = minimumCatalogPrice({ productKind: previous.productKind, categoryRefs: categoryIds });
  const basePrice = blank(p.basePrice) || p.basePrice === 0 ? 0 :
    p.basePrice === previous.basePrice ? p.basePrice : amount(p.basePrice, 'el precio base', min, 2);
  return {
    name: text(p.name, 'el nombre del modelo', Math.max(300, previous.name.length), true),
    description: text(p.description, 'la descripción', Math.max(10000, previous.description.length)),
    basePrice, productKind: previous.productKind, inventoryGroup: previous.inventoryGroup || '', brandId: p.brandId, categoryIds, images,
    subcategory: choice(p.subcategory, types, 'la subcategoría'),
    visibility: choice(p.visibility, ['hidden', 'unlisted', 'published'], 'la publicación'),
  };
}

function variantRow(input, old, product, index, local) {
  const label = 'la variante ' + (index + 1);
  if (typeof input.active !== 'boolean' || typeof input.archived !== 'boolean'
      || input.reservedStock !== (old?.reservedStock ?? 0)) fail('Las reservas solo se cambian desde los pedidos.');
  const reservedStock = old?.reservedStock ?? 0;
  const name = text(input.name, 'el nombre de ' + label, 200, !old || old.name !== '');
  if (name !== old?.name && (/^\/|\/$/.test(name))) fail('Completá el color y la talla de ' + label + '.');
  const sku = text(input.sku, 'el SKU de ' + label, 128);
  const stock = amount(input.stock, 'las existencias de ' + label, 0, 0, 999999999);
  if (!Number.isSafeInteger(reservedStock) || reservedStock < 0 || stock < reservedStock) {
    fail('Las existencias de ' + label + ' deben cubrir las unidades reservadas.');
  }
  const status = input.commercialStatus === old?.commercialStatus && old ? old.commercialStatus :
    choice(input.commercialStatus, ['disponible', 'agotado', 'bajo_pedido'], 'el estado de ' + label);
  const supply = choice(input.supplyType, ['stock_propio', 'bajo_pedido'], 'el abastecimiento de ' + label);
  if (input.archived && (!old || (!old.archived && (old.stock || stock || reservedStock)))) {
    fail('Solo podés archivar una variante sin existencias ni reservas. Ajustá el inventario primero.');
  }
  if (reservedStock && (old.name !== name || old.sku !== sku || old.supplyType !== supply ||
      old.active !== input.active || old.commercialStatus !== status || old.archived !== input.archived)) {
    fail('Hay reservas en ' + label + '. Conservá su identificación y disponibilidad hasta resolverlas.');
  }
  if (supply === 'bajo_pedido' && (!old || old.supplyType !== supply || old.stock !== stock || (!old.active && input.active))) {
    if (isFullPerfume(product) || isSaleDecant(product)) fail('Perfumes y decants necesitan existencias propias.');
    if (stock || (old && old.supplyType !== supply && old.stock)) fail('Revisá las existencias antes de cambiar a bajo pedido.');
  }
  if ((isFullPerfume(product) || isSaleDecant(product)) && status === 'bajo_pedido' && old?.commercialStatus !== status) {
    fail('Perfumes y decants necesitan existencias propias.');
  }
  const price = blank(input.price) ? null : old && input.price === old.price ? old.price :
    amount(input.price, 'el precio de ' + label, minimumCatalogPrice(product), 2);
  const cost = blank(input.cost) ? null : amount(input.cost, 'el costo de ' + label, 0.0001, 4);
  if (old?.cost != null && cost === null) fail('El costo registrado de ' + label + ' se puede corregir, pero no borrar.');
  const variant = { id: input.id, name, sku, price, stock, reservedStock,
    imageUrl: picture(input.imageUrl, [old?.imageUrl ?? ''], local), commercialStatus: status,
    supplyType: supply, active: input.archived ? false : input.active, archived: input.archived, cost };
  if (input.archived && old && Object.keys(variant).some(k => !['active', 'archived'].includes(k) && variant[k] !== old[k])) {
    fail('Restaurá ' + label + ' antes de editarla o descartá sus cambios para archivarla.');
  }
  return variant;
}

// Misma validación antes de subir fotos y dentro de la transacción del servidor.
// Solo la representación local admite blobs. El servidor recibe enlaces ya resueltos.
export function normalizeInventoryEdit(original, draft, { local = false } = {}) {
  const product = header(original.product, draft?.product, local);
  if (!Array.isArray(draft.variants) || draft.variants.length > Math.max(150, original.variants.length)) {
    fail('Podés guardar hasta 150 variantes por modelo.');
  }
  const catalog = { ...product, categoryRefs: product.categoryIds };
  const prior = { ...original.product, categoryRefs: original.product.categoryIds };
  if (isFullPerfume(prior) !== isFullPerfume(catalog) || isSaleDecant(prior) !== isSaleDecant(catalog)) {
    fail('Conservá el tipo de producto. Las categorías de perfumes y decants tienen reglas de venta propias.');
  }
  if (product.visibility === 'hidden' && prior.visibility !== 'hidden' && original.variants.some(v => v.reservedStock)) {
    fail('Hay unidades reservadas. Usá Solo con enlace hasta resolver los pedidos.');
  }
  const previous = new Map(original.variants.map(row => [row.id, row]));
  const seen = new Set();
  const names = new Map();
  const codes = new Map();
  const variants = draft.variants.map((input, i) => {
    if (!plain(input) || (input.id !== null && (!previous.has(input.id) || seen.has(input.id)))) {
      fail('Hay una variante desconocida o repetida. Volvé a abrir el modelo.');
    }
    const old = previous.get(input.id);
    if (old) seen.add(input.id);
    const row = variantRow(input, old, catalog, i, local);
    if (row.archived) return row;
    for (const [map, key, label] of [[names, 'name', 'variante'], [codes, 'sku', 'código SKU']]) {
      const value = folded(row[key]);
      if (!value) continue;
      const changed = !old || old.archived || folded(old[key]) !== value;
      if (map.has(value) && (changed || map.get(value))) fail('Hay un valor repetido de ' + label + ' en este modelo.');
      map.set(value, changed);
    }
    return row;
  });
  if (seen.size !== previous.size) fail('Faltan variantes. Usá Archivar para retirar una variante.');
  const visible = variants.filter(v => !v.archived && v.active);
  const publishing = product.visibility !== 'hidden' && product.visibility !== original.product.visibility;
  if (product.visibility !== 'hidden') {
    if (publishing && !visible.length) fail('Para publicar, agregá al menos una variante activa.');
    if (!visible.length && original.variants.some(v => v.active && !v.archived)) {
      fail('Dejá una variante activa o elegí Sin publicar para el modelo.');
    }
    const garment = product.subcategory ? product.subcategory !== 'none' : product.inventoryGroup === 'licras';
    if (publishing && garment && product.basePrice < minimumCatalogPrice(catalog)) {
      fail('Agregá un precio base válido para publicar la prenda.');
    }
    for (const row of visible) {
      const old = previous.get(row.id);
      if (!getVariantPrice(catalog, row) && (publishing || !old?.active || old.archived ||
          row.price !== old.price || product.basePrice !== original.product.basePrice ||
          minimumCatalogPrice(catalog) !== minimumCatalogPrice(prior))) {
        fail('Revisá el precio de «' + (row.name || row.sku || 'Única') + '» antes de publicar.');
      }
    }
  }
  return { product, variants };
}
