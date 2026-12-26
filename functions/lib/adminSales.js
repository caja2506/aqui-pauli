"use strict";

const { createHash } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { parseMinorCRC, minorToCRC } = require("./paymentMoney");

const invalid = message => { throw new HttpsError("invalid-argument", message); };
const conflict = message => { throw new HttpsError("failed-precondition", message); };
const validId = value => typeof value === "string" && /^[^/\u0000-\u001f]{1,128}$/.test(value)
  && !/^(?:\.{1,2}|__.*__)$/.test(value) && value.trim() === value;
const whole = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const localDate = now => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Costa_Rica" }).format(now);
const dayStart = date => date + "T06:00:00.000Z"; // Medianoche en Costa Rica.
const receipt = (saleId, { status, total }) => ({ saleId, status, total });

function text(value, limit) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > limit) invalid("Revisá los datos del cliente y la nota.");
  return value.trim();
}

function contactInput(input) {
  const displayName = text(input.displayName, 120);
  const email = text(input.email, 254).toLowerCase();
  const phoneText = text(input.phone, 40);
  const digits = phoneText.replace(/[\s()-]/g, "").replace(/^\+/, "");
  if (!displayName) invalid("Indicá el nombre del cliente.");
  if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) invalid("Revisá el correo del cliente.");
  if (phoneText && !/^\d{8,15}$/.test(digits)) invalid("Revisá el teléfono del cliente.");
  return { displayName, email, phone: digits.length === 8 ? "506" + digits : digits };
}

function inputForSale(data, today) {
  const { date, channel, paymentMethod, items } = data;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today
      || !Number.isFinite(Date.parse(dayStart(date))) || new Date(dayStart(date)).toISOString() !== dayStart(date)) {
    invalid("Elegí una fecha válida hasta hoy en Costa Rica.");
  }
  if (!["whatsapp", "instagram", "facebook", "presencial", "otro"].includes(channel)
      || !["sinpe", "efectivo", "transferencia", "tarjeta", "otro"].includes(paymentMethod)) {
    invalid("Revisá el canal y la forma de pago.");
  }
  const contactId = data.contactId ?? "";
  if ((contactId !== "" && !validId(contactId)) || (contactId && data.newContact != null)) {
    invalid("Elegí un solo cliente.");
  }
  const newContact = data.newContact == null ? null : contactInput(data.newContact);
  if (!Array.isArray(items) || !whole(items.length, 1, 50)) invalid("Agregá de 1 a 50 variantes.");
  const seen = new Set();
  const lines = items.map(item => {
    const { productId, variantId, quantity, price, unitCost = null } = item || {};
    if (!validId(productId) || !validId(variantId) || !whole(quantity, 1, 9999)
        || !whole(price, 1, 1e9) || (unitCost !== null && !whole(unitCost, 0, 1e9))) {
      invalid("Revisá la variante, cantidad, precio o costo de cada línea.");
    }
    const key = productId + "/" + variantId;
    if (seen.has(key)) invalid("Agrupá las unidades de cada variante en una sola línea.");
    seen.add(key);
    const { expectedStock, expectedReserved } = item;
    const reviewed = expectedStock !== undefined || expectedReserved !== undefined;
    if (reviewed && (!whole(expectedStock, 0, Number.MAX_SAFE_INTEGER) || !whole(expectedReserved, 0, expectedStock))) {
      invalid("Revisá las cantidades de la vista previa.");
    }
    return { productId, variantId, quantity, price, unitCost, ...(reviewed ? { expectedStock, expectedReserved } : {}) };
  });
  const total = lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
  if (!Number.isSafeInteger(total * 100)) invalid("El total es demasiado grande.");
  return { date, channel, paymentMethod, items: lines, total, notes: text(data.notes, 500), contactId, newContact };
}

async function checkDuplicate(tx, contacts, { email, phone }) {
  const values = [];
  if (email) values.push(["email", email]);
  if (phone) {
    values.push(["phone", phone], ["phone", "+" + phone]);
    if (/^506\d{8}$/.test(phone)) {
      const cr = phone.slice(3);
      values.push(["phone", cr], ["phone", cr.slice(0, 4) + "-" + cr.slice(4)]);
    }
  }
  const matches = await Promise.all(values.map(([key, value]) => tx.get(contacts.where(key, "==", value).limit(1))));
  if (matches.some(result => !result.empty)) {
    throw new HttpsError("already-exists", "Ese teléfono o correo ya está en el CRM. Seleccioná el contacto existente.");
  }
}

// Solo modificar el total de compras, el importe y los datos de actividad.
// La fecha de una venta atrasada nunca desplaza una compra más reciente.
async function contactChange({ db, tx, sale, saleId, newContact, voiding, now, crmDefaults }) {
  if (!sale.contactId) return null;
  const contacts = db.collection("crm_contacts");
  const ref = contacts.doc(sale.contactId);
  const existing = await tx.get(ref);
  if (newContact) {
    if (existing.exists) conflict("Este contacto ya existe.");
    await checkDuplicate(tx, contacts, newContact);
  } else if (!existing.exists) {
    if (voiding) return null; // No recrear un contacto eliminado por el administrador.
    conflict("El cliente ya no está en el CRM. Volvé a seleccionarlo.");
  }

  const old = existing.data() || { ...crmDefaults, ...newContact, source: sale.channel, createdAt: now };
  const delta = voiding ? -1 : 1;
  const count = (old.totalOrders ?? 0) + delta;
  let spent;
  try {
    const minor = parseMinorCRC(old.totalSpent ?? 0, { allowZero: true });
    spent = minorToCRC(minor + delta * sale.total * 100);
  } catch { conflict("Revisá el importe acumulado del cliente en CRM."); }
  if (!Number.isSafeInteger(count) || count < 0) conflict("Revisá el contador de compras del cliente en CRM.");

  const update = {
    totalOrders: count, totalSpent: spent, updatedAt: now, lastInteractionAt: now,
    sourceChannels: [...new Set([...(Array.isArray(old.sourceChannels) ? old.sourceChannels : []), sale.channel])],
  };
  if (!voiding || ["comprador", "recurrente"].includes(old.funnelStage)) {
    if (count === 1 && !voiding) update.stageBeforeSales = old.funnelStage || "visitante";
    update.funnelStage = count > 1 ? "recurrente" : count ? "comprador" : old.stageBeforeSales || "visitante";
  }

  const latest = old.lastOrderDate || "";
  if (!voiding && dayStart(sale.date) > latest) {
    // Guardar la fecha anterior al primer registro externo para poder anular en cualquier orden.
    if (old.lastExternalOrderDate !== latest) update.previousWebOrderDate = latest;
    update.lastExternalOrderDate = update.lastOrderDate = dayStart(sale.date);
  } else if (voiding && dayStart(sale.date) === latest && old.lastExternalOrderDate === latest) {
    const others = await tx.get(db.collection("admin_sales").where("contactId", "==", sale.contactId));
    let last = old.previousWebOrderDate || "";
    for (const other of others.docs) {
      const data = other.data();
      if (other.id !== saleId && data.status === "completed" && dayStart(data.date) > last) last = dayStart(data.date);
    }
    update.lastOrderDate = last;
    update.lastExternalOrderDate = last === old.previousWebOrderDate ? "" : last;
  }

  const interaction = ref.collection("interactions").doc("sale_" + saleId + (voiding ? "_void" : "_paid"));
  return {
    ref, interaction, patch: newContact ? { ...old, ...update } : update,
    customerName: String(old.displayName || old.phone || old.email || "").slice(0, 254),
    event: { type: voiding ? "anulacion" : "compra", saleId, channel: sale.channel, createdAt: now,
      amount: delta * sale.total, description: voiding ? "Venta externa anulada" : "Venta externa registrada",
      metadata: { date: sale.date, paymentMethod: sale.paymentMethod } },
  };
}

async function stockChange(db, tx, line, voiding) {
  const parent = db.collection("products").doc(line.productId);
  const ref = parent.collection("variants").doc(line.variantId);
  const [productDoc, optionDoc] = await Promise.all([tx.get(parent), tx.get(ref)]);
  const product = productDoc.data();
  const option = optionDoc.data();
  if (!product || !option || (!voiding && (product.deleted || option.deleted))) {
    conflict("Falta un producto o variante. Revisá el inventario antes de continuar.");
  }
  if (!voiding && (option.supplyType ?? product.supplyType ?? "stock_propio") !== "stock_propio") {
    conflict("Solo podés registrar ventas de inventario propio.");
  }
  const stock = option.stock;
  const reservedStock = option.reservedStock ?? 0;
  const after = voiding ? stock + line.quantity : stock - line.quantity;
  if (!Number.isSafeInteger(stock) || stock < 0 || !Number.isSafeInteger(reservedStock)
      || reservedStock < 0 || reservedStock > stock || !Number.isSafeInteger(after)) {
    conflict("Revisá las existencias y reservas de la variante.");
  }
  if (!voiding && line.expectedStock !== undefined && (line.expectedStock !== stock || line.expectedReserved !== reservedStock)) {
    conflict("Las existencias o las reservas cambiaron. Volvé a revisar la venta.");
  }
  if (after < reservedStock) conflict("No hay suficientes unidades libres. Revisá el inventario.");
  return { ref, after, item: { ...line, productName: String(product.name || "").slice(0, 300),
    variantName: String(option.name || "").slice(0, 200), sku: String(option.sku || "").slice(0, 128) } };
}

async function manageSale({ db, request, crmDefaults = {}, clock = () => new Date() }) {
  const uid = request.auth?.uid;
  if (!validId(uid) || request.auth.token?.firebase?.sign_in_provider === "anonymous") {
    throw new HttpsError("unauthenticated", "Iniciá sesión con tu cuenta de administración.");
  }
  const { action, saleId } = request.data || {};
  if (!["create", "void"].includes(action) || typeof saleId !== "string" || !/^[A-Za-z0-9]{20}$/.test(saleId)) {
    invalid("La acción o el identificador de la venta no son válidos.");
  }
  const voiding = action === "void";
  const created = clock();
  const now = created.toISOString();
  const ref = db.collection("admin_sales").doc(saleId);

  return db.runTransaction(async tx => {
    const role = await tx.get(db.collection("users_roles").doc(uid));
    if (role.data()?.role !== "admin") throw new HttpsError("permission-denied", "Solo administradores pueden registrar o anular ventas.");
    const existing = (await tx.get(ref)).data();
    let sale;
    let newContact;
    if (voiding) {
      if (!existing) throw new HttpsError("not-found", "Venta no encontrada.");
      if (existing.status === "voided") return receipt(saleId, existing);
      if (existing.status !== "completed" || existing.version !== 1) conflict("Revisá el estado de esta venta.");
      sale = existing;
    } else {
      const input = inputForSale(request.data, localDate(created));
      const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      if (existing) {
        if (existing.fingerprint !== fingerprint || existing.createdBy !== uid) {
          throw new HttpsError("already-exists", "La venta ya se registró con otros datos. Revisá el historial.");
        }
        return receipt(saleId, existing);
      }
      newContact = input.newContact;
      const contactId = newContact ? db.collection("crm_contacts").doc().id : input.contactId;
      delete input.newContact;
      sale = { ...input, version: 1, status: "completed", contactId, fingerprint, createdAt: now, createdBy: uid };
    }

    // La anulación siempre usa la copia original del servidor. Primero se leen y
    // validan todas las líneas y el CRM, luego se aplican los cambios en conjunto.
    const changes = await Promise.all(sale.items.map(line => stockChange(db, tx, line, voiding)));
    const crm = await contactChange({ db, tx, sale, saleId, newContact, voiding, now, crmDefaults });
    for (const change of changes) tx.update(change.ref, { stock: change.after });
    if (crm) {
      tx.set(crm.ref, crm.patch, { merge: true });
      tx.create(crm.interaction, crm.event);
    }
    if (voiding) {
      tx.update(ref, { status: "voided", voidedAt: now, voidedBy: uid });
      return receipt(saleId, { ...sale, status: "voided" });
    }
    tx.create(ref, { ...sale, items: changes.map(change => change.item), customerName: crm?.customerName || "" });
    return receipt(saleId, sale);
  });
}

module.exports = { manageSale };
