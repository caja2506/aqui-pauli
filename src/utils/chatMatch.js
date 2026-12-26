import { inventoryRows, normalize, selectProducts } from './inventory.js';
import { sportswearType, sportswearTypes } from './sportswear.js';

const categoryIndex = categories => Object.fromEntries(categories.map(c => [c.id, c]));
const garment = query => /^(?:sku\b|\S+[-_]\S+$)/i.test(query?.trim() || '') ? '' : sportswearType({ name: query });

// Cada producto requiere una escucha de variantes. Compartirlas entre líneas y
// acotarlas por prenda cuando todas las consultas tienen categoría conocida.
export function chatProducts(products, categories, items) {
  const all = products.filter(p => !p.deleted);
  // En el modo guiado, empezar por la ropa deportiva y permitir ampliar la búsqueda.
  if (items.length === 1 && items[0].query === '') {
    return { all, selected: selectProducts(all, categories, { scope: 'licras' }) };
  }
  const types = new Set(items.map(item => garment(item.query)));
  if (!types.size || types.has('')) return { all, selected: all };
  const byId = categoryIndex(categories);
  return { all, selected: all.filter(p => types.has(sportswearType(p, byId))) };
}

export const rowKey = row => row.product.id + '/' + row.variant.id;

export function chatRows(products, variants, brands, intent) {
  return inventoryRows(products, variants, brands, { stock: intent === 'sale' ? 'free' : '' })
    .filter(({ product, variant, physical }) => !product.deleted && physical != null
      && (variant.supplyType ?? product.supplyType ?? 'stock_propio') === 'stock_propio');
}

// Equiparar género y plural de colores sin recortar palabras de modelos o tallas.
function singular(word) {
  return word.replace(/^(negr|blanc|roj|amarill|morad|rosad|dorad|platead|anaranjad|clar|oscur|larg|cort)[ao]s?$/, '$1o')
    .replace(/^(azul|gris|marron)es$/, '$1')
    .replace(/^(verde|rosa|violeta|lila|celeste|cafe|beige|turquesa|fucsia)s$/, '$1');
}

const words = value => (normalize(value).match(/[a-z0-9]+/g) || []).map(singular);
const stop = /^(?:de|del|el|la|las|los|en|color|tallas?|tamano|modelo|sku|y)$/;
const size = /^(?:[sml]|x+[sl]|[2-9]xl)$/;
const single = options => ({ options, match: options.length === 1 ? options[0] : null });

export function findVariants(rows, query, categories = []) {
  const text = normalize(query);
  const code = text.replace(/^sku[\s:#]+/, '');
  const bySku = code ? rows.filter(r => normalize(r.variant?.sku) === code) : [];
  if (bySku.length) return single(bySku);
  const partialSku = row => code.length > 1 && !size.test(code) && normalize(row.variant?.sku).includes(code);
  if (text !== code) return { options: rows.filter(partialSku), match: null };

  const type = garment(query);
  const terms = words(query).filter(t => {
    if (stop.test(t)) return false;
    if (!type) return true;
    if (['shorts', 'capris'].includes(type) && garment(t) === 'leggings') return false;
    return garment(t) !== type;
  });
  if (!type && !terms.length) return { options: rows, match: null };
  const label = sportswearTypes.find(t => t.id === type)?.label;
  const alias = { shorts: 'corto', capris: '3/4' }[type];
  const byId = categoryIndex(categories);
  const exact = [];
  const partial = [];
  for (const row of rows) {
    const { product, variant, brand } = row;
    if (type && sportswearType(product, byId) !== type) continue;
    const details = words([variant?.name, ...Object.values(variant?.attributes || {})].join(' '));
    const tokens = [...details, ...words([label, alias, product.name, brand].join(' '))];
    // Una S no debe salir de un SKU ni ser parte de XS.
    const matches = terms.every(t => (size.test(t) ? details : tokens).includes(t));
    if (matches) exact.push(row);
    else if (partialSku(row) || terms.every(t => size.test(t) ? details.includes(t)
      : t.length > 1 ? tokens.some(token => token.startsWith(t)) : tokens.includes(t))) partial.push(row);
  }
  // Las coincidencias parciales solo se ofrecen para selección manual.
  return exact.length ? single(exact) : { options: partial, match: null };
}

const phoneDigits = value => String(value || '').replace(/\D/g, '').replace(/^506(?=\d{8}$)/, '');

export function findPeople(people, query) {
  const text = normalize(query);
  const phone = phoneDigits(text);
  const numeric = phone && /^[+\d()\s-]+$/.test(text);
  const terms = text.split(/\s+/);
  const options = people.filter(person => {
    if (person.deleted) return false;
    if (numeric) return phoneDigits(person.phone).includes(phone);
    const fields = normalize([person.displayName, person.name, person.phone, person.email].join(' '));
    return terms.every(t => fields.includes(t));
  });
  // Un fragmento de teléfono, de correo o de apellido no identifica al cliente.
  if (text && options.length === 1) {
    const [person] = options;
    const name = normalize(person.displayName || person.name).split(/\s+/);
    if (terms.every(t => name.includes(t)) || text === normalize(person.email)
      || (numeric && phone.length >= 8 && phoneDigits(person.phone) === phone)) return single(options);
  }
  return { options, match: null };
}

// Solo las fichas de las colecciones locales pueden aportar identificadores.
export function resolvePlan(plan, rows, person) {
  const result = { ...plan };
  delete result.contactId;
  delete result.supplierId;
  delete result.row;
  result.items = plan.items.map((item, i) => ({
    ...item, productId: rows[i].product.id, variantId: rows[i].variant.id,
  }));
  if (plan.intent === 'sale' && person) result.contactId = person.id;
  if (plan.intent === 'purchase' && person) result.supplierId = person.id;
  if (plan.intent === 'adjust') result.row = rows[0];
  return result;
}
