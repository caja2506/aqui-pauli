"use strict";

const { createHash } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { calculatePurchase, costId, averageCost } = require("./purchaseMath.mjs");

const invalid = message => { throw new HttpsError("invalid-argument", message); };
const conflict = message => { throw new HttpsError("failed-precondition", message); };
const duplicate = message => { throw new HttpsError("already-exists", message); };
const validId = value => typeof value === "string" && /^[^/\u0000-\u001f]{1,128}$/.test(value)
  && !/^(?:\.{1,2}|__.*__)$/.test(value) && value.trim() === value;
const autoId = value => typeof value === "string" && /^[A-Za-z0-9]{20}$/.test(value);
const stockCount = value => Number.isSafeInteger(value) && value >= 0;
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const receipt = (purchaseId, { status, totalCRC }) => ({ purchaseId, status, totalCRC });
const localDate = now => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Costa_Rica" }).format(now);

function text(value, limit) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > limit) invalid("Revisá el texto y la longitud de los campos.");
  return value.trim();
}

async function saveSupplier({ db, tx, data, now, uid }) {
  const { supplierId } = data;
  if (!autoId(supplierId)) invalid("Revisá el identificador del proveedor.");
  const name = text(data.name, 120).replace(/\s+/gu, " ");
  const nameKey = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const email = text(data.email, 254).toLowerCase();
  const phoneText = text(data.phone, 40);
  const phone = phoneText.replace(/[\s()-]/g, "");
  if (!nameKey) invalid("Escribí el nombre del proveedor.");
  if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) invalid("Revisá el correo del proveedor.");
  if (phoneText && !/^\+?\d{8,15}$/.test(phone)) invalid("Revisá el teléfono del proveedor.");
  const fields = { name, nameKey, email, phone, notes: text(data.notes, 500) };
  const suppliers = db.collection("admin_suppliers");
  const ref = suppliers.doc(supplierId);
  const [current, matches] = await Promise.all([
    tx.get(ref), tx.get(suppliers.where("nameKey", "==", nameKey).limit(2)),
  ]);
  if (matches.docs.some(doc => doc.id !== supplierId)) duplicate("Ya existe un proveedor con ese nombre.");
  const old = current.data();
  if (!old || Object.keys(fields).some(key => fields[key] !== old[key])) {
    const patch = { ...fields, updatedAt: now, updatedBy: uid };
    if (old) tx.update(ref, patch);
    else tx.create(ref, { ...patch, createdAt: now, createdBy: uid });
  }
  return { supplierId };
}

function openingCost(value) {
  if (value == null || value === "") return null;
  if (!["number", "string"].includes(typeof value) || String(value).length > 22
      || !/^\d+(\.\d{1,2})?$/.test(String(value).trim()) || Number(value) <= 0 || Number(value) > 1e9) {
    invalid("El costo inicial debe ser positivo y tener hasta dos decimales.");
  }
  return Number(value);
}

function purchaseInput(data, today) {
  const { supplierId, date, items, currency, exchangeRate, expensesCRC, charges } = data;
  if (!autoId(supplierId)) invalid("Elegí un proveedor.");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today
      || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    invalid("Elegí una fecha válida hasta hoy en Costa Rica.");
  }
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) invalid("Agregá de 1 a 50 variantes.");
  const seen = new Set();
  const lines = items.map(item => {
    const { productId, variantId, expectedStock, openingCostCRC = null } = item || {};
    if (!validId(productId) || !validId(variantId) || !stockCount(expectedStock)) {
      invalid("Revisá la variante y las existencias de cada línea.");
    }
    const key = productId + "/" + variantId;
    if (seen.has(key)) invalid("Agrupá las unidades de cada variante en una sola línea.");
    seen.add(key);
    return { productId, variantId, expectedStock, openingCostCRC: openingCost(openingCostCRC) };
  });
  let calculated;
  try {
    calculated = calculatePurchase({ currency, exchangeRate, expensesCRC, charges, items });
  } catch (error) {
    invalid(error.message);
  }
  return { supplierId, date, invoice: text(data.invoice, 100), notes: text(data.notes, 500), ...calculated,
    items: lines.map((line, i) => ({ ...line, ...calculated.items[i] })) };
}

// Una sola clave por factura y proveedor, aunque dos operaciones usen distintos ID de compra.
async function invoiceLock(db, tx, purchaseId, purchase, voiding) {
  if (!purchase.invoice) return null;
  const number = purchase.invoice.normalize("NFKC").toUpperCase().replace(/\s+/gu, "");
  const ref = db.collection("admin_purchase_invoices").doc(hash([purchase.supplierId, number]));
  const lock = await tx.get(ref);
  if (!voiding && lock.exists) duplicate("Esa factura ya está registrada para este proveedor.");
  if (voiding && lock.data()?.purchaseId !== purchaseId) conflict("Revisá la factura de esta compra.");
  return ref;
}

async function inventoryChange({ db, tx, purchaseId, date, line, voiding, uid, now }) {
  const { productId, variantId, quantity } = line;
  const parent = db.collection("products").doc(productId);
  const variantRef = parent.collection("variants").doc(variantId);
  const costRef = db.collection("admin_inventory_costs").doc(costId(productId, variantId));
  const [productDoc, variantDoc, costDoc] = await Promise.all([tx.get(parent), tx.get(variantRef), tx.get(costRef)]);
  const product = productDoc.data();
  const variant = variantDoc.data();
  const previousCost = costDoc.data() ?? null;
  if (!product || !variant || product.deleted || variant.deleted) {
    conflict("Falta un producto o variante. Revisá el inventario antes de continuar.");
  }
  if ((variant.supplyType ?? product.supplyType ?? "stock_propio") !== "stock_propio") {
    conflict("Solo podés recibir compras de inventario propio.");
  }
  const before = variant.stock ?? 0; // Mismo saldo inicial de las variantes antiguas en Inventario.
  const reserved = variant.reservedStock ?? 0;
  if (!stockCount(before) || !stockCount(reserved) || reserved > before) {
    conflict("Revisá las existencias y reservas de la variante.");
  }
  if (previousCost && (previousCost.productId !== productId || previousCost.variantId !== variantId
      || !Number.isFinite(previousCost.averageCostCRC) || previousCost.averageCostCRC <= 0)) {
    conflict("Revisá el costo promedio de la variante.");
  }

  if (voiding) {
    if (reserved > line.before) conflict("La anulación dejaría unidades reservadas sin existencias.");
    // Ambas escrituras comparten la hora de confirmación. Una edición posterior
    // podría ocultar una salida y una reposición que dejaron el mismo saldo.
    const changed = variantDoc.updateTime && costDoc.updateTime && !variantDoc.updateTime.isEqual(costDoc.updateTime);
    if (changed || !previousCost || previousCost.lastPurchaseId !== purchaseId || previousCost.averageCostCRC !== line.averageCostCRC
        || before !== line.after || !stockCount(line.before) || before - quantity !== line.before) {
      conflict("Solo se puede anular la última compra si las existencias y el costo siguen sin cambios.");
    }
    return { variantRef, costRef, stock: line.before, cost: line.previousCost };
  }

  const after = before + quantity;
  if (before !== line.expectedStock || !stockCount(after)) conflict("Las existencias cambiaron. Actualizá la compra.");
  const openingCostCRC = before > 0 ? previousCost?.averageCostCRC ?? line.openingCostCRC : null;
  if (before > 0 && openingCostCRC == null) conflict("Indicá el costo inicial de las unidades existentes.");
  let averageCostCRC;
  try {
    averageCostCRC = averageCost(before, openingCostCRC, quantity, line.lineTotalCRC);
  } catch (error) {
    conflict(error.message);
  }
  const variantName = variant.name || Object.values(variant.attributes || {}).join(" / ") || variant.sku || "Única";
  const item = { ...line, productName: String(product.name || "").slice(0, 300),
    variantName: String(variantName).slice(0, 200), sku: String(variant.sku || "").slice(0, 128),
    before, after, openingCostCRC, averageCostCRC, previousCost };
  const cost = { productId, variantId, averageCostCRC, lastUnitCostCRC: line.unitCostCRC,
    lastPurchaseId: purchaseId, date, updatedAt: now, updatedBy: uid };
  return { variantRef, costRef, stock: after, cost, item };
}

async function managePurchase({ db, request, clock = () => new Date() }) {
  const uid = request.auth?.uid;
  if (!validId(uid) || request.auth.token?.firebase?.sign_in_provider === "anonymous") {
    throw new HttpsError("unauthenticated", "Iniciá sesión con tu cuenta de administración.");
  }
  const data = request.data || {};
  const { action, purchaseId } = data;
  const created = clock();
  const now = created.toISOString();
  return db.runTransaction(async tx => {
    const role = await tx.get(db.collection("users_roles").doc(uid));
    if (role.data()?.role !== "admin") throw new HttpsError("permission-denied", "Solo administradores pueden gestionar compras y proveedores.");
    if (action === "supplier") return saveSupplier({ db, tx, data, now, uid });
    if (!["receive", "void"].includes(action) || !autoId(purchaseId)) invalid("Revisá la acción y el identificador de la compra.");
    const ref = db.collection("admin_purchases").doc(purchaseId);
    const existing = (await tx.get(ref)).data();
    const voiding = action === "void";
    let purchase;
    let voidReason;
    if (voiding) {
      voidReason = text(data.reason, 500);
      if (!voidReason) invalid("Escribí el motivo de la anulación.");
      if (!existing) throw new HttpsError("not-found", "Compra no encontrada.");
      if (existing.status === "voided") return receipt(purchaseId, existing);
      if (existing.status !== "received" || existing.version !== 1) conflict("Revisá el estado de la compra.");
      purchase = existing;
    } else {
      const input = purchaseInput(data, localDate(created));
      const fingerprint = hash(input);
      if (existing) {
        if (existing.fingerprint !== fingerprint || existing.createdBy !== uid) {
          duplicate("La compra ya se registró con otros datos. Revisá el historial.");
        }
        return receipt(purchaseId, existing);
      }
      const supplier = (await tx.get(db.collection("admin_suppliers").doc(input.supplierId))).data();
      if (!supplier?.name) conflict("El proveedor ya no existe. Volvé a seleccionarlo.");
      purchase = { ...input, version: 1, status: "received", supplierName: supplier.name,
        fingerprint, createdAt: now, createdBy: uid };
    }

    // Primero se leen y validan todas las líneas. En el catálogo público solo cambia el stock.
    const invoiceRef = await invoiceLock(db, tx, purchaseId, purchase, voiding);
    const changes = await Promise.all(purchase.items.map(line =>
      inventoryChange({ db, tx, purchaseId, date: purchase.date, line, voiding, uid, now })));
    for (const { variantRef, stock, costRef, cost } of changes) {
      tx.update(variantRef, { stock });
      if (cost) tx.set(costRef, cost);
      else tx.delete(costRef);
    }
    if (voiding) {
      if (invoiceRef) tx.delete(invoiceRef);
      tx.update(ref, { status: "voided", voidedBy: uid, voidedAt: now, voidReason });
      return receipt(purchaseId, { ...purchase, status: "voided" });
    }
    if (invoiceRef) tx.create(invoiceRef, { purchaseId, supplierId: purchase.supplierId });
    tx.create(ref, { ...purchase, items: changes.map(change => change.item) });
    return receipt(purchaseId, purchase);
  });
}

module.exports = { managePurchase };
