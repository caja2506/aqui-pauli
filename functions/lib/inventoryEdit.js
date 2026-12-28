"use strict";

const { createHash } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { costId } = require("./purchaseMath.mjs");
const { normalizeInventoryEdit, validInventoryId } = require("./inventoryFields.mjs");

const invalid = message => { throw new HttpsError("invalid-argument", message); };
const conflict = message => { throw new HttpsError("failed-precondition", message); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const idOf = ref => ref?.id || (typeof ref === "string" ? ref.split("/").at(-1) : "");
const slug = name => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const stamp = doc => doc.updateTime ? [doc.updateTime.seconds, doc.updateTime.nanoseconds] : null;

function modelFields(product) {
  return {
    name: String(product.name || "").trim(), description: String(product.description || "").trim(),
    basePrice: product.basePrice == null || product.basePrice === "" ? 0 : product.basePrice,
    brandId: idOf(product.brandRef) || product.brandId || "",
    categoryIds: [...new Set([...(product.categoryRefs || []), ...(product.categoryIds || [])].map(idOf).filter(Boolean))],
    inventoryGroup: product.inventoryGroup || "", subcategory: product.inventorySubcategory || "", productKind: product.productKind || "",
    visibility: !product.active ? "hidden" : product.unlisted ? "unlisted" : "published",
    images: Array.isArray(product.images) ? product.images.filter(x => x && typeof x === "string") : [],
  };
}

function variantFields(id, data, product, cost) {
  return {
    id, name: String(data.name || Object.values(data.attributes || {}).join(" / ")).trim(),
    sku: String(data.sku || "").trim(), price: data.price === "" ? null : data.price ?? null,
    stock: data.stock ?? 0, reservedStock: data.reservedStock ?? 0,
    imageUrl: data.imageUrl || "", commercialStatus: data.commercialStatus || "disponible",
    supplyType: data.supplyType ?? product.supplyType ?? "stock_propio",
    active: data.active !== false && !data.deleted, archived: !!data.deleted,
    cost: cost?.averageCostCRC ?? null,
  };
}

async function readModel(db, tx, parent) {
  const snapshot = await tx.get(parent);
  const stored = snapshot.data();
  if (!stored || stored.deleted) throw new HttpsError("not-found", "Este modelo ya no está en Inventario.");
  // Usar toda la subcolección, incluso si la administradora filtró por talla.
  const list = await tx.get(parent.collection("variants"));
  const rows = list.docs.map(doc => ({ doc, data: doc.data() })).sort((a, b) =>
    (a.data.order || 0) - (b.data.order || 0) || a.doc.id.localeCompare(b.doc.id, "en"));
  const costs = await Promise.all(rows.map(({ doc }) => tx.get(db.collection("admin_inventory_costs").doc(costId(parent.id, doc.id)))));
  const variants = rows.map(({ doc, data }, i) => {
    const cost = costs[i].data();
    if (cost && (cost.productId !== parent.id || cost.variantId !== doc.id)) conflict("Revisá el costo de esta variante en Compras.");
    return variantFields(doc.id, data, stored, cost);
  });
  const item = { productId: parent.id, product: modelFields(stored), variants };
  const revisions = [stamp(snapshot), rows.map(r => stamp(r.doc)), costs.map(stamp)];
  item.version = createHash("sha256").update(JSON.stringify([item, revisions])).digest("hex");
  return { item, stored, records: new Map(rows.map(({ doc, data }) => [doc.id, data])) };
}

async function productChanges(db, tx, stored, before, after) {
  const patch = {};
  for (const key of ["name", "description", "basePrice", "images"]) {
    if (!same(before[key], after[key])) patch[key] = after[key];
  }
  if (patch.name) patch.slug = slug(patch.name);
  if (before.subcategory !== after.subcategory) patch.inventorySubcategory = after.subcategory;
  if (before.visibility !== after.visibility) {
    patch.active = after.visibility !== "hidden";
    patch.unlisted = after.visibility === "unlisted";
  }
  const refs = [];
  if (before.brandId !== after.brandId) {
    patch.brandRef = after.brandId ? db.collection("brands").doc(after.brandId) : null;
    if (patch.brandRef) refs.push(patch.brandRef);
    if (Object.hasOwn(stored, "brandId")) patch.brandId = after.brandId;
  }
  if (!same(before.categoryIds, after.categoryIds)) {
    patch.categoryRefs = after.categoryIds.map(id => db.collection("categories").doc(id));
    refs.push(...patch.categoryRefs.filter(ref => !before.categoryIds.includes(ref.id)));
    if (Object.hasOwn(stored, "categoryIds")) patch.categoryIds = after.categoryIds;
  }
  const docs = await Promise.all(refs.map(ref => tx.get(ref)));
  if (docs.some(doc => !doc.exists || doc.data().deleted)) conflict("La marca o alguna categoría ya no está disponible.");
  return patch;
}

// Algunas fichas antiguas además de un nombre tienen color/talla estructurados.
// Actualizar solo esas claves al renombrar sin borrar material u otros atributos.
function attributesAfterRename(stored, name) {
  const values = { ...stored };
  const parts = name.split(/\s*\/\s*/);
  for (const key of Object.keys(values)) {
    if (!/^(color|colour|size|talla)$/i.test(key)) continue;
    if (parts.length !== 2) delete values[key];
    else values[key] = /^(color|colour)$/i.test(key) ? parts[0] : parts[1];
  }
  return values;
}

function writeVariant({ tx, db, parent, records, uid, now, reordered, offset }, row, index, old) {
  const ref = old ? parent.collection("variants").doc(old.id) : parent.collection("variants").doc();
  const patch = {};
  for (const key of ["name", "sku", "price", "stock", "imageUrl", "commercialStatus", "supplyType", "active"]) {
    if (!old || row[key] !== old[key]) patch[key] = row[key];
  }
  if (!old) {
    patch.reservedStock = 0;
    patch.attributes = {};
    if (!patch.sku) patch.sku = "INV-" + ref.id.slice(0, 12).toUpperCase();
  } else {
    const data = records.get(old.id);
    if (row.name !== old.name && data.attributes) patch.attributes = attributesAfterRename(data.attributes, row.name);
    if (old.archived !== row.archived) patch.deleted = row.archived;
  }
  if (!old) patch.order = reordered ? index : index + offset;
  else if (reordered && records.get(old.id).order !== index) patch.order = index;
  if (!old) tx.create(ref, patch);
  else if (Object.keys(patch).length) tx.update(ref, patch);

  // Nunca poner costos en la ficha pública ni reescribir las operaciones pasadas.
  // Una corrección manual ya no se puede deshacer anulando una compra anterior.
  if (row.cost !== (old?.cost ?? null)) {
    const costRef = db.collection("admin_inventory_costs").doc(costId(parent.id, ref.id));
    tx.set(costRef, { productId: parent.id, variantId: ref.id, averageCostCRC: row.cost,
      lastPurchaseId: null, source: "inventory", updatedAt: now, updatedBy: uid }, { merge: true });
  }
}

async function manageInventoryItem({ db, request, clock = () => new Date() }) {
  const uid = request.auth?.uid;
  if (!validInventoryId(uid) || request.auth.token?.firebase?.sign_in_provider === "anonymous") {
    throw new HttpsError("unauthenticated", "Iniciá sesión con tu cuenta administradora.");
  }
  const data = request.data || {};
  if (!validInventoryId(data.productId) || !["get", "save"].includes(data.action)) invalid("Revisá el modelo.");
  const parent = db.collection("products").doc(data.productId);
  const now = clock().toISOString();
  return db.runTransaction(async tx => {
    const role = await tx.get(db.collection("users_roles").doc(uid));
    if (role.data()?.role !== "admin") throw new HttpsError("permission-denied", "Solo administración puede editar Inventario.");
    const { item, stored, records } = await readModel(db, tx, parent);
    if (data.action === "get") return item;
    if (data.version !== item.version) conflict("El modelo, las existencias o los costos cambiaron. Cerrá y volvé a abrir la ficha antes de guardar.");
    let next;
    try { next = normalizeInventoryEdit(item, data); }
    catch (e) { invalid(e.message); }
    const patch = await productChanges(db, tx, stored, item.product, next.product);
    const existing = new Map(item.variants.map(v => [v.id, v]));
    const reordered = item.variants.some((v, i) => v.id !== next.variants[i]?.id);
    const lastOrder = Number(records.get(item.variants.at(-1)?.id)?.order) || 0;
    const offset = item.variants.length ? Math.max(0, lastOrder + 1 - item.variants.length) : 0;
    if (Object.keys(patch).length) tx.update(parent, { ...patch, updatedAt: now });
    const context = { tx, db, parent, records, uid, now, reordered, offset };
    next.variants.forEach((v, i) => writeVariant(context, v, i, existing.get(v.id)));
    return { productId: parent.id, name: next.product.name, visibility: next.product.visibility,
      subcategory: next.product.subcategory };
  });
}
module.exports = { manageInventoryItem };
