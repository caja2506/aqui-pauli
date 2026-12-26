// Clasificación del administrador. No crea categorías en el escaparate ni modifica
// los productos por inferencia. Los identificadores se guardan en los borradores.
export const sportswearTypes = [
  { id: 'leggings', label: 'Licras largas' },
  { id: 'conjuntos', label: 'Conjuntos' },
  { id: 'shorts', label: 'Shorts y bikers' },
  { id: 'camisetas', label: 'Camisas y camisetas' },
  { id: 'tops', label: 'Tops y bras' },
  { id: 'capris', label: 'Capris y ¾' },
  { id: 'enterizos', label: 'Enterizos' },
  { id: 'faldas', label: 'Faldas y enaguas' },
  { id: 'vestidos', label: 'Vestidos' },
  { id: 'joggers', label: 'Joggers y pantalones' },
  { id: 'chaquetas', label: 'Chaquetas y sudaderas' },
  { id: 'otras', label: 'Otras prendas' },
];

export const validSportswearType = id => sportswearTypes.some(type => type.id === id);
export const normalize = value => String(value ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

const leggings = /\b(l[yi]cras?|legg?ings?|mallas?)\b/;
export const isLegging = name => leggings.test(normalize(name));
const otherGoods = /\b(decants?|perfumes?|parfums?|edp|edt|eau de|fragancias?|colonias?|colognes?|tenis|zapatos?|calzado|sneakers?|bolsos?|carteras?)\b/;
const athletic = /\b(ropa deportiva|activewear|sportswear|gym|fitness|deportiv[ao]s?)\b/;
const sets = /\bsets?\b/;
const isOtherGoods = text => otherGoods.test(text.replace(/\bde tenis\b/g, ''));

function garment(text, inGroup) {
  if (/\b(conjuntos?|outfits?)\b/.test(text)) return 'conjuntos';
  if (/\b(enterizos?|monos?|jumpsuits?|rompers?|bodysuits?)\b/.test(text)) return 'enterizos';
  if (/\b(faldas?|enaguas?|skorts?|falda ?shorts?|faldashorts?)\b/.test(text)) return 'faldas';
  if (/\bvestidos?\b/.test(text)) return 'vestidos';
  if (/\b(camisas?|camisetas?|blusas?|franelas?|camisillas?|t[- ]?shirts?|tanks?)\b/.test(text)) return 'camisetas';
  if (/\b(tops?|bras?|brasieres?|brazieres?|brassieres?|sostenes|sosten)\b/.test(text)) return 'tops';
  if (/\b(shorts?|bikers?|ciclistas?|pantalon(?:es)? cortos?)\b/.test(text)
      || (inGroup && /\bcortas?\b/.test(text))) return 'shorts';
  if (/\bcapris?\b/.test(text) || (inGroup && /\b3[ /]4\b|¾/.test(text))) return 'capris';
  if (/\b(joggers?|pantalon(?:es)?|buzos?|pants?)\b/.test(text)) return 'joggers';
  if (/\b(hoodies?|chaquetas?|suetas?|sudaderas?|jackets?|abrigos?)\b/.test(text)) return 'chaquetas';
  if (leggings.test(text)) return 'leggings';
  return '';
}

// La selección manual tiene prioridad. Para modelos anteriores se usan el nombre
// y la jerarquía de tienda, incluidas las referencias antiguas guardadas como IDs.
export function sportswearType(product, categories = []) {
  const explicit = product.inventorySubcategory;
  if (explicit === 'none') return '';
  if (validSportswearType(explicit)) return explicit;
  const byId = Array.isArray(categories) ? Object.fromEntries(categories.map(c => [c.id, c])) : categories;
  const labels = [];
  const visited = new Set();
  for (const ref of [...(product.categoryRefs || []), ...(product.categoryIds || [])]) {
    let id = ref?.id || ref;
    while (id && !visited.has(id)) {
      visited.add(id);
      const category = byId[id];
      if (!category || category.deleted) break;
      labels.push(normalize([category.name, category.slug].join(' ')));
      id = category.parentId?.id || category.parentId;
    }
  }
  const name = normalize(product.name);
  const family = labels.join(' ');
  if (isOtherGoods(name) || isOtherGoods(family)) return '';
  const legacy = product.inventoryGroup === 'licras';
  const inGroup = legacy || leggings.test(name + ' ' + family) || athletic.test(family);
  const fromName = garment(name, inGroup);
  const fromCategories = labels.map(text => garment(text, inGroup)).filter(Boolean);
  // Un set de perfume sin etiqueta de ropa no equivale a un conjunto deportivo.
  if (sets.test(name + ' ' + family) && (inGroup || athletic.test(name) || fromName || fromCategories.length)) return 'conjuntos';
  if (fromName === 'conjuntos' || fromCategories.includes('conjuntos')) return 'conjuntos';
  if (fromName && fromName !== 'leggings') return fromName;
  return fromCategories.find(id => id !== 'leggings') || fromName || fromCategories[0]
    || (legacy ? 'leggings' : inGroup ? 'otras' : '');
}
