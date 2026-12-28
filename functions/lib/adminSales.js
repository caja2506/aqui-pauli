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
const deliveryStages = ["por_preparar", "preparando", "enviado", "entregado"];
const unpaidStages = ["pendiente_pago", "revision_manual", ...deliveryStages];
const paidStages = ["pagado", ...deliveryStages];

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

function validatePayment({ date, paymentMethod }, today) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today
      || !Number.isFinite(Date.parse(dayStart(date))) || new Date(dayStart(date)).toISOString() !== dayStart(date)) {
    invalid("Elegí una fecha válida hasta hoy en Costa Rica.");
  }
  if (!["sinpe", "efectivo", "transferencia", "tarjeta", "otro"].includes(paymentMethod)) {
    invalid("Revisá la forma de pago.");
  }
}

function inputForSale(data, today) {
  const { date, channel, paymentMethod, items } = data;
  validatePayment(data, today);
  if (!["whatsapp", "instagram", "facebook", "presencial", "otro"].includes(channel)) {
    invalid("Revisá el canal del pedido.");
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
async function contactChange({ db, tx, sale, saleId, newContact, action, now, crmDefaults }) {
  if (!sale.contactId || action === "cancel") return null;
  const correcting = action === "reopen";
  const voiding = action === "void" || correcting;
  const contacts = db.collection("crm_contacts");
  const ref = contacts.doc(sale.contactId);
  const existing = await tx.get(ref);
  if (newContact) {
    if (existing.exists) conflict("Este contacto ya existe.");
    await checkDuplicate(tx, contacts, newContact);
  } else if (!existing.exists) {
    if (voiding || (action === "collect" && sale.stockDeducted)) return null; // No recrear contactos eliminados.
    conflict("El cliente ya no está en el CRM. Volvé a seleccionarlo.");
  }

  const old = existing.data() || { totalOrders: 0, totalSpent: 0, ...crmDefaults, ...newContact,
    source: sale.channel, createdAt: now, updatedAt: now };
  const customer = {
    customerName: String(old.displayName || old.phone || old.email || "").slice(0, 254),
    customerPhone: String(old.phone || "").slice(0, 40),
    customerEmail: String(old.email || "").slice(0, 254),
  };
  // Un pedido pendiente vincula al cliente sin modificar compras ni actividad de pago.
  if (action === "reserve") return { ref, customer, patch: newContact ? old : null };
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

  // Cada nuevo cobro o corrección tiene un asiento propio. Los reintentos
  // de la misma revisión no pueden sumar compras ni sobrescribir el historial.
  const suffix = correcting ? "_pending" : voiding ? "_void" : "_paid";
  const revision = sale.paymentRevision ?? 0;
  const interaction = ref.collection("interactions").doc("sale_" + saleId + suffix + (revision ? "_" + revision : ""));
  return {
    ref, interaction, customer, patch: newContact ? { ...old, ...update } : update,
    event: { type: correcting ? "correccion_pago" : voiding ? "anulacion" : "compra", saleId, channel: sale.channel, createdAt: now,
      amount: delta * sale.total, description: correcting ? "Pago corregido a pendiente" : voiding ? "Venta externa anulada" : "Venta externa registrada",
      metadata: { date: sale.date, paymentMethod: sale.paymentMethod } },
  };
}

async function stockChange(db, tx, line, action) {
  const returning = action === "void" || action === "cancel";
  const parent = db.collection("products").doc(line.productId);
  const ref = parent.collection("variants").doc(line.variantId);
  const [productDoc, optionDoc] = await Promise.all([tx.get(parent), tx.get(ref)]);
  const product = productDoc.data();
  const option = optionDoc.data();
  if (!product || !option || (!returning && (product.deleted || option.deleted))) {
    conflict("Falta un producto o variante. Revisá el inventario antes de continuar.");
  }
  if (!returning && (option.supplyType ?? product.supplyType ?? "stock_propio") !== "stock_propio") {
    conflict("Solo podés registrar ventas de inventario propio.");
  }
  const stock = option.stock;
  const reservedStock = option.reservedStock ?? 0;
  if (!whole(stock, 0, Number.MAX_SAFE_INTEGER) || !whole(reservedStock, 0, stock)
      || !whole(line.quantity, 1, 9999)) {
    conflict("Revisá las existencias y reservas de la variante.");
  }
  if (["create", "reserve"].includes(action) && line.expectedStock !== undefined
      && (line.expectedStock !== stock || line.expectedReserved !== reservedStock)) {
    conflict("Las existencias o las reservas cambiaron. Volvé a revisar la venta.");
  }
  const patch = {};
  if (action === "reserve") patch.reservedStock = reservedStock + line.quantity;
  if (action === "collect" || action === "cancel") patch.reservedStock = reservedStock - line.quantity;
  if (action === "create" || action === "collect") patch.stock = stock - line.quantity;
  if (action === "void") patch.stock = stock + line.quantity;
  if (!whole(patch.stock ?? stock, 0, Number.MAX_SAFE_INTEGER) || !whole(patch.reservedStock ?? reservedStock, 0, patch.stock ?? stock)) {
    conflict("No hay suficientes unidades libres o la reserva cambió. Revisá el inventario.");
  }
  return { ref, patch, item: { ...line, productName: String(product.name || "").slice(0, 300),
    variantName: String(option.name || "").slice(0, 200), sku: String(option.sku || "").slice(0, 128) } };
}

// Las etapas de preparación y entrega nunca acreditan dinero. El estado financiero
// solo cambia por cobro, corrección, cancelación o anulación.
function transition(sale, data, today, now, uid) {
  const { action, orderStatus, expectedOrderStatus, paymentMethod, date } = data;
  if (!sale) throw new HttpsError("not-found", "Pedido no encontrado.");
  if (sale.version !== 1 || sale.archivedAsTest || sale.channel === "web") conflict("Este pedido no admite cambios manuales.");
  const paid = sale.status === "completed";
  const pending = sale.status === "pending";
  const current = sale.orderStatus ?? (paid ? "pagado" : "pendiente_pago");
  if (action === "stage") {
    if (!pending && !paid) conflict("Este pedido ya está cerrado.");
    const allowed = paid ? paidStages : unpaidStages;
    if (!allowed.includes(orderStatus) || !allowed.includes(expectedOrderStatus)) {
      invalid("El estado no corresponde al pago de este pedido.");
    }
    if (current === orderStatus) return null;
    if (current !== expectedOrderStatus) conflict("El estado del pedido cambió. Actualizá la lista.");
    return { orderStatus, stageUpdatedBy: uid, stageUpdatedAt: now };
  }
  // Los registros anteriores a esta funcionalidad comienzan en la revisión cero.
  // Solo los clientes antiguos pueden omitirla al operar sobre esa primera versión.
  const revision = sale.paymentRevision ?? 0;
  const expected = data.expectedPaymentRevision === undefined && action !== "reopen" ? 0 : data.expectedPaymentRevision;
  if (!whole(expected, 0, Number.MAX_SAFE_INTEGER - 1)) invalid("Revisá la versión del pago.");
  if (!whole(revision, 0, Number.MAX_SAFE_INTEGER - 1)) conflict("Revisá la versión de este pedido.");
  if (action === "void" && sale.status === "voided") return null;
  if (action === "cancel" && sale.status === "cancelled") return null;
  if (action === "reopen" && pending && sale.stockDeducted && expected + 1 === revision) return null;
  if (action === "collect" && paid && sale.collectedAt && sale.date === date && sale.paymentMethod === paymentMethod
      && (expected + 1 === revision || (expected === 0 && revision === 0))) return null;
  if (expected !== revision) conflict("El pago cambió en otra sesión. Revisá el pedido antes de continuar.");
  if (action === "void") {
    if (!paid) conflict("Solo se puede anular una venta cobrada.");
    return { status: "voided", orderStatus: "cancelado", voidedAt: now, voidedBy: uid };
  }
  if (action === "reopen") {
    if (!paid || !paidStages.includes(current)) conflict("Solo se puede corregir un pedido manual pagado.");
    const orderDate = sale.orderDate || sale.date;
    validatePayment({ date: orderDate, paymentMethod: sale.paymentMethod }, today);
    // Corregir el pago no devuelve mercadería ni altera el envío. No convertir
    // en reserva una unidad ya descontada, incluso si el pedido fue entregado.
    return { status: "pending", orderDate, date: orderDate, stockDeducted: true,
      orderStatus: deliveryStages.includes(current) ? current : "pendiente_pago",
      paymentRevision: revision + 1, reopenedAt: now, reopenedBy: uid,
      collectedAt: null, collectedBy: null };
  }
  if (!pending || !unpaidStages.includes(current) || !sale.orderDate || sale.orderDate !== sale.date) {
    conflict("El pedido ya no está pendiente de pago. Revisá su estado.");
  }
  if (action === "cancel") {
    return { status: "cancelled", orderStatus: "cancelado", cancelledAt: now, cancelledBy: uid };
  }
  validatePayment(data, today);
  if (date < sale.orderDate) invalid("El cobro no puede ser anterior al pedido.");
  return { status: "completed", date, paymentMethod, collectedAt: now, collectedBy: uid, paymentRevision: revision + 1,
    orderStatus: deliveryStages.includes(current) ? current : sale.stockDeducted ? "pagado" : "por_preparar" };
}

async function manageSale({ db, request, crmDefaults = {}, clock = () => new Date() }) {
  const uid = request.auth?.uid;
  if (!validId(uid) || request.auth.token?.firebase?.sign_in_provider === "anonymous") {
    throw new HttpsError("unauthenticated", "Iniciá sesión con tu cuenta de administración.");
  }
  const { action, saleId } = request.data || {};
  if (!["create", "reserve", "collect", "reopen", "cancel", "void", "stage"].includes(action)
      || typeof saleId !== "string" || !/^[A-Za-z0-9]{20}$/.test(saleId)) {
    invalid("La acción o el identificador del pedido no son válidos.");
  }
  const creating = action === "create" || action === "reserve";
  const created = clock();
  const now = created.toISOString();
  const today = localDate(created);
  const ref = db.collection("admin_sales").doc(saleId);

  return db.runTransaction(async tx => {
    const role = await tx.get(db.collection("users_roles").doc(uid));
    if (role.data()?.role !== "admin") throw new HttpsError("permission-denied", "Solo administradores pueden gestionar estos pedidos.");
    const existing = (await tx.get(ref)).data();
    let sale;
    let newContact;
    let patch;
    if (creating) {
      const input = inputForSale(request.data, today);
      // Mantener la huella histórica de create. Reutilizar el ID con otra acción
      // nunca puede convertir una reserva en una compra por un doble envío.
      const payload = action === "reserve" ? { action, input } : input;
      const fingerprint = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      if (existing) {
        if (existing.fingerprint !== fingerprint || existing.createdBy !== uid) {
          throw new HttpsError("already-exists", "La venta ya se registró con otros datos. Revisá el historial.");
        }
        return receipt(saleId, existing);
      }
      newContact = input.newContact;
      const contactId = newContact ? db.collection("crm_contacts").doc().id : input.contactId;
      delete input.newContact;
      sale = { ...input, version: 1, contactId, fingerprint, createdAt: now, createdBy: uid,
        orderDate: input.date, status: action === "reserve" ? "pending" : "completed",
        orderStatus: action === "reserve" ? "pendiente_pago" : "pagado" };
    } else {
      patch = transition(existing, request.data, today, now, uid);
      if (!patch) return receipt(saleId, existing);
      if (action === "stage") {
        tx.update(ref, patch);
        return receipt(saleId, existing);
      }
      sale = { ...existing, ...patch };
    }

    // Leer todas las líneas y el CRM antes de escribir. Después de la creación
    // se usan siempre los precios, cantidades y cliente originales del servidor.
    const deducted = existing?.stockDeducted === true;
    const paymentOnly = action === "reopen" || (action === "collect" && deducted);
    const movement = action === "cancel" && deducted ? "void" : action;
    const changes = paymentOnly ? [] : await Promise.all(sale.items.map(line => stockChange(db, tx, line, movement)));
    // Recalcular la última compra del CRM con la fecha del cobro que se retira.
    const crm = await contactChange({ db, tx, sale: action === "reopen" ? existing : sale,
      saleId, newContact, action, now, crmDefaults });
    if (action === "reopen") {
      // Conservar también los pagos de pedidos que no tienen un contacto.
      tx.create(ref.collection("paymentCorrections").doc(String(patch.paymentRevision)), {
        previousDate: existing.date, previousMethod: existing.paymentMethod, amount: existing.total,
        previousCollectedAt: existing.collectedAt || existing.createdAt || null,
        previousCollectedBy: existing.collectedBy || existing.createdBy || null,
        correctedAt: now, correctedBy: uid,
      });
    }
    for (const change of changes) tx.update(change.ref, change.patch);
    if (crm?.patch) tx.set(crm.ref, crm.patch, { merge: true });
    if (crm?.event) tx.create(crm.interaction, crm.event);
    if (creating) {
      tx.create(ref, { ...sale, items: changes.map(change => change.item), customerName: "", ...crm?.customer });
    } else tx.update(ref, patch);
    return receipt(saleId, sale);
  });
}

module.exports = { manageSale };
