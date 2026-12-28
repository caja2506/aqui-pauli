"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryFirestore } = require("./helpers/memoryFirestore");
const { manageSale } = require("../lib/adminSales");

const id = "abc1234567890XYZ1234";
const path = "admin_sales/" + id;
const variant = "products/p/variants/v";
const customer = "crm_contacts/c";
const line = { productId: "p", variantId: "v", quantity: 2, price: 17000, unitCost: 8000 };
const sale = {
  action: "create", saleId: id, date: "2026-12-25", channel: "whatsapp", paymentMethod: "sinpe",
  items: [line], notes: "  Entrega en persona  ",
};
const cancel = { action: "void", saleId: id };
function setup(seed) {
  const memory = createMemoryFirestore({
    "users_roles/admin": { role: "admin" }, "users_roles/client": { role: "cliente" },
    "products/p": { name: "Licra", active: false },
    [variant]: { name: "Azul / M", sku: "AZ-M", stock: 5, reservedStock: 2, active: false },
    [customer]: { displayName: "Ana", totalOrders: 1, totalSpent: 100.25, funnelStage: "comprador",
      lastOrderDate: "2026-12-24T16:00:00.000Z", sourceChannels: ["web"], notes: "Conservar" },
    ...seed,
  });
  const run = (data, uid = "admin") => manageSale({ db: memory.db, request: { data, auth: uid && { uid } },
    clock: () => new Date("2026-12-26T05:59:59Z") });
  return { ...memory, run };
}

test("el rol se comprueba en la transacción y también al anular", async () => {
  const h = setup();
  await assert.rejects(h.run(sale, null), { code: "unauthenticated" });
  for (const uid of ["client", "missing"]) {
    await assert.rejects(h.run(sale, uid), { code: "permission-denied" });
    await assert.rejects(h.run(cancel, uid), { code: "permission-denied" });
  }
  h.db.beforeCommit = async ({ attempt }) => {
    if (!attempt) await h.set("users_roles/admin", { role: "cliente" });
  };
  await assert.rejects(h.run(sale), { code: "permission-denied" });
  assert.equal(h.get(path), undefined);
  assert.equal(h.get(variant).stock, 5);
});

test("venta de borrador sin cliente usa datos de catálogo y costos opcionales, sin afectar pedidos", async () => {
  const h = setup({ "products/p/variants/m": { stock: 3, name: "Negro / S" } });
  const data = { ...sale, total: 99, createdBy: "client", status: "voided", customerName: "Falso",
    items: [{ ...line, productName: "Falso", sku: "Falso" }, { ...line, variantId: "m", unitCost: null, quantity: 1 }] };
  const result = await h.run(data);
  assert.deepEqual(result, { saleId: id, status: "completed", total: 51000 });
  const saved = h.get(path);
  assert.equal(saved.createdBy, "admin");
  assert.equal(saved.notes, "Entrega en persona");
  assert.equal(saved.customerName, "");
  assert.deepEqual(saved.items[0], { ...line, productName: "Licra", variantName: "Azul / M", sku: "AZ-M" });
  assert.equal(saved.items[1].unitCost, null);
  assert.equal(h.get(variant).stock, 3);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.equal(h.get("products/p/variants/m").stock, 2);
  assert.equal(Object.keys(h.store).some(key => key.startsWith("orders/")), false);
  assert.equal(Object.keys(h.store).filter(key => key.startsWith("crm_contacts/")).length, 1);
});

test("fecha local de Costa Rica y datos inválidos no producen ninguna escritura", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  const invalidLines = [{ quantity: 0 }, { quantity: -1 }, { quantity: 0.5 }, { price: 0 }, { price: "5" },
    { unitCost: -1 }, { unitCost: 0.5 }, { productId: "../otro" }, { variantId: ".." }];
  for (const extra of [{ saleId: "bad" }, { action: "delete" }, { date: "2026-12-26" }, { date: "2026-02-30" },
    { channel: "web" }, { paymentMethod: "paypal" }, { items: [] }, { items: [line, line] },
    ...invalidLines.map(patch => ({ items: [{ ...line, ...patch }] })), { contactId: "a/b" },
    { newContact: { displayName: " " } }, { newContact: { displayName: "A", email: "mal" } },
    { contactId: "c", newContact: { displayName: "Ana" } }]) {
    await assert.rejects(h.run({ ...sale, ...extra }), { code: "invalid-argument" });
  }
  assert.deepEqual(h.store, before);
});

test("inventario insuficiente, borrado o bajo pedido revierte la venta completa", async () => {
  for (const option of [{ stock: 3, reservedStock: 2 }, { stock: 4, reservedStock: -1 }, { stock: 4, reservedStock: "2" },
    { stock: 5, supplyType: "bajo_pedido" }, { stock: 5, deleted: true }, undefined]) {
    const h = setup({ "products/p/variants/b": option });
    const before = structuredClone(h.store);
    await assert.rejects(h.run({ ...sale, contactId: "c", items: [line, { ...line, variantId: "b" }] }),
      { code: "failed-precondition" });
    assert.deepEqual(h.store, before);
  }
});

test("reintentos simultáneos y anulación única mantienen reservas, acumulados e historial", async () => {
  const h = setup();
  const data = { ...sale, contactId: "c" };
  const results = await Promise.all([h.run(data), h.run(data)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(h.get(variant).stock, 3);
  assert.equal(h.get(customer).totalSpent, 34100.25);
  assert.equal(h.get(customer).totalOrders, 2);
  assert.equal(h.get(customer).funnelStage, "recurrente");
  assert.deepEqual(h.get(customer).sourceChannels, ["web", "whatsapp"]);
  assert.equal(h.get(path).customerName, "Ana");
  await assert.rejects(h.run({ ...data, notes: "Otra" }), { code: "already-exists" });
  const voided = await h.run({ ...cancel, items: [{ ...line, quantity: 999 }], total: 123 });
  assert.equal(voided.status, "voided");
  assert.deepEqual(await h.run(cancel), voided);
  assert.deepEqual(await h.run(data), voided);
  assert.equal(h.get(path).status, "voided");
  assert.equal(h.get(path).items[0].quantity, 2);
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.equal(h.get(customer).totalSpent, 100.25);
  assert.equal(h.get(customer).totalOrders, 1);
  assert.equal(h.get(customer).lastOrderDate, "2026-12-24T16:00:00.000Z");
  assert.equal(h.get(customer).notes, "Conservar");
  assert.equal(h.get(customer).funnelStage, "comprador");
  assert.equal(Object.keys(h.store).filter(k => k.includes("/interactions/")).length, 2);
});

test("crea clientes opcionales y rechaza coincidencias en lugar de fusionar contactos", async () => {
  const h = setup({ [variant]: { stock: 50, reservedStock: 0 } });
  const newContact = { displayName: " Bea ", phone: "+506 8888-7777", email: "BEA@example.invalid" };
  const data = { ...sale, newContact };
  await h.run(data);
  await h.run(data);
  const contactId = h.get(path).contactId;
  const crm = "crm_contacts/" + contactId;
  assert.equal(h.get(crm).displayName, "Bea");
  assert.equal(h.get(crm).phone, "50688887777");
  assert.equal(h.get(crm).email, "bea@example.invalid");
  assert.equal(h.get(crm).totalSpent, 34000);
  for (const duplicate of [{ phone: "88887777" }, { email: "bea@example.invalid" }]) {
    await assert.rejects(h.run({ ...sale, saleId: "Z".repeat(20), newContact: { displayName: "Otra", ...duplicate } }),
      { code: "already-exists" });
  }
  assert.equal(h.get(variant).stock, 48);
  await h.run(cancel);
  assert.equal(h.get(crm).totalOrders, 0);
  assert.equal(h.get(crm).totalSpent, 0);
  assert.equal(h.get(crm).lastOrderDate, "");
});

test("una reserva simultánea hace revalidar las unidades libres antes de descontar", async () => {
  const h = setup();
  h.db.beforeCommit = async ({ attempt }) => {
    if (!attempt) await h.set(variant, { ...h.get(variant), reservedStock: 5 });
  };
  await assert.rejects(h.run({ ...sale, contactId: "c" }), { code: "failed-precondition" });
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 5);
  assert.equal(h.get(path), undefined);
  assert.equal(h.get(customer).totalOrders, 1);
});

test("anular en otro orden no resucita la fecha de una venta anulada ni desplaza una venta web", async () => {
  const h = setup({ [variant]: { stock: 30 } });
  const data = { ...sale, contactId: "c" };
  await h.run(data);
  await h.run({ ...data, date: "2026-12-23", saleId: "Z".repeat(20) });
  assert.equal(h.get(customer).lastOrderDate, "2026-12-25T06:00:00.000Z");
  await h.run(cancel);
  assert.equal(h.get(customer).lastOrderDate, "2026-12-24T16:00:00.000Z");
  await h.run({ ...cancel, saleId: "Z".repeat(20) });
  assert.equal(h.get(customer).lastOrderDate, "2026-12-24T16:00:00.000Z");
});

test("venta revisada en el chat exige el mismo saldo y reservas incluso si todavía alcanza", async () => {
  const reviewed = { ...line, expectedStock: 5, expectedReserved: 2 };
  for (const patch of [{ expectedStock: 6 }, { expectedReserved: 1 }, { expectedReserved: undefined }]) {
    const h = setup();
    const before = structuredClone(h.store);
    await assert.rejects(h.run({ ...sale, items: [{ ...reviewed, ...patch }] }), {
      code: patch.expectedReserved === undefined && "expectedReserved" in patch ? "invalid-argument" : "failed-precondition",
    });
    assert.deepEqual(h.store, before);
  }
  const h = setup();
  const first = await h.run({ ...sale, items: [reviewed] });
  assert.deepEqual(await h.run({ ...sale, items: [reviewed] }), first);
  assert.equal(h.get(variant).stock, 3);
  await h.run(cancel);
  assert.equal(h.get(variant).stock, 5);
});

const reserve = { ...sale, action: "reserve", date: "2026-11-30", contactId: "c",
  items: [{ ...line, expectedStock: 5, expectedReserved: 2 }] };
const collect = { action: "collect", saleId: id, date: sale.date, paymentMethod: "efectivo" };
const release = { action: "cancel", saleId: id };
const stage = (expectedOrderStatus, orderStatus) => ({ action: "stage", saleId: id, expectedOrderStatus, orderStatus });

test("reservar vincula el contacto sin facturar y cobrar conserva un único pedido, costo y fecha original", async () => {
  const h = setup();
  const original = h.get(customer);
  const results = await Promise.all([h.run(reserve), h.run(reserve)]);
  assert.deepEqual(results[0], { saleId: id, status: "pending", total: 34000 });
  assert.deepEqual(results[1], results[0]);
  const pending = h.get(path);
  assert.equal(pending.customerName, "Ana");
  assert.equal(pending.orderDate, reserve.date);
  assert.equal(pending.orderStatus, "pendiente_pago");
  assert.equal(pending.notes, "Entrega en persona");
  assert.deepEqual(h.get(customer), original);
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 4);
  assert.equal(Object.keys(h.store).filter(k => k.includes("/interactions/")).length, 0);
  await assert.rejects(h.run({ ...reserve, action: "create" }), { code: "already-exists" });
  await assert.rejects(h.run({ ...sale, saleId: "Y".repeat(20) }), { code: "failed-precondition" });

  await h.run(stage("pendiente_pago", "revision_manual"));
  const paid = await Promise.all([h.run(collect), h.run({ ...collect, total: 8, items: [], contactId: "Falso" })]);
  assert.deepEqual(paid[0], { saleId: id, status: "completed", total: 34000 });
  assert.deepEqual(paid[0], paid[1]);
  assert.deepEqual(await h.run(reserve), paid[0]);
  const saved = h.get(path);
  assert.equal(saved.orderDate, reserve.date);
  assert.equal(saved.date, collect.date);
  assert.equal(saved.orderStatus, "por_preparar");
  assert.equal(saved.paymentMethod, "efectivo");
  assert.deepEqual(saved.items, pending.items);
  assert.equal(saved.items[0].unitCost, 8000);
  assert.equal(h.get(variant).stock, 3);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.equal(h.get(customer).totalSpent, 34100.25);
  assert.equal(h.get(customer).lastOrderDate, "2026-12-25T06:00:00.000Z");
  assert.equal(h.get(customer).totalOrders, 2);
  assert.equal(Object.keys(h.store).filter(k => k.includes("/interactions/")).length, 1);
  assert.deepEqual(Object.keys(h.store).filter(k => k.startsWith("admin_sales/") || k.startsWith("orders/")), [path]);
  await assert.rejects(h.run({ ...collect, paymentMethod: "otro" }), { code: "failed-precondition" });
  await assert.rejects(h.run(release), { code: "failed-precondition" });

  const voidPayment = { ...cancel, expectedPaymentRevision: 1 };
  await Promise.all([h.run(voidPayment), h.run(voidPayment)]);
  assert.equal(h.get(path).orderStatus, "cancelado");
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.equal(h.get(customer).totalOrders, 1);
  assert.equal(h.get(customer).totalSpent, 100.25);
  assert.equal(h.get(customer).lastOrderDate, original.lastOrderDate);
  await assert.rejects(h.run(collect), { code: "failed-precondition" });
});

test("cancelar una reserva con cliente nuevo conserva su ficha e historial sin registrar compras ni duplicados", async () => {
  const h = setup();
  const data = { ...reserve, contactId: "", newContact: { displayName: "Luz", phone: "8888-7777", email: "LUZ@example.com" } };
  await h.run(data);
  const order = h.get(path);
  const key = "crm_contacts/" + order.contactId;
  const contact = h.get(key);
  assert.equal(order.customerName, "Luz");
  assert.equal(order.customerPhone, "50688887777");
  assert.equal(order.customerEmail, "luz@example.com");
  assert.equal(contact.totalOrders, 0);
  assert.equal(contact.totalSpent, 0);
  await assert.rejects(h.run({ ...data, items: [line], saleId: "D".repeat(20), action: "reserve", newContact: {
    displayName: "Luz", phone: "8888-7777" } }), { code: "failed-precondition" }); // Solo queda una unidad libre.
  await assert.rejects(h.run({ ...data, items: [{ ...line, quantity: 1 }], saleId: "D".repeat(20) }), { code: "already-exists" });
  await assert.rejects(h.run(cancel), { code: "failed-precondition" });
  const result = await Promise.all([h.run(release), h.run(release)]);
  assert.deepEqual(result[0], { saleId: id, status: "cancelled", total: 34000 });
  assert.deepEqual(result[1], result[0]);
  assert.equal(h.get(path).orderStatus, "cancelado");
  assert.deepEqual(h.get(key), contact);
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 2);
  await assert.rejects(h.run(collect), { code: "failed-precondition" });
  await assert.rejects(h.run(stage("cancelado", "enviado")), { code: "failed-precondition" });
});

test("el estado logístico no cobra ni cancela y respeta la entrega y revisiones concurrentes", async () => {
  const h = setup();
  await h.run(reserve);
  const stock = h.get(variant);
  const crm = h.get(customer);
  for (const target of ["pagado", "cancelado", "incorrecto"]) {
    await assert.rejects(h.run(stage("pendiente_pago", target)), { code: "invalid-argument" });
  }
  await h.run(stage("pendiente_pago", "por_preparar"));
  const edits = await Promise.allSettled([h.run(stage("por_preparar", "preparando")), h.run(stage("por_preparar", "enviado"))]);
  assert.equal(edits.filter(edit => edit.status === "fulfilled").length, 1);
  assert.equal(edits.find(edit => edit.status === "rejected").reason.code, "failed-precondition");
  const sent = stage(h.get(path).orderStatus, "entregado");
  await h.run(sent);
  await h.run(sent);
  assert.equal(h.get(path).status, "pending");
  assert.deepEqual(h.get(variant), stock);
  assert.deepEqual(h.get(customer), crm);
  await h.run(collect);
  assert.equal(h.get(path).orderStatus, "entregado");
  await assert.rejects(h.run(stage("entregado", "pendiente_pago")), { code: "invalid-argument" });
  assert.equal(h.get(path).status, "completed");
});

test("ventas históricas sin etapa se gestionan como pagadas sin alterar costos, CRM, stock ni referencias", async () => {
  const h = setup();
  await h.run(sale);
  const historic = h.get(path);
  delete historic.orderStatus;
  delete historic.orderDate;
  await h.set(path, historic);
  await h.set("admin_sale_costs/manual_" + id, { unitCosts: [7777] });
  const before = structuredClone(h.store);
  assert.deepEqual(await h.run(sale), { saleId: id, total: 34000, status: "completed" });
  assert.deepEqual(h.store, before);
  await h.run(stage("pagado", "enviado"));
  assert.deepEqual(h.store, { ...before, [path]: { ...historic, orderStatus: "enviado",
    stageUpdatedBy: "admin", stageUpdatedAt: "2026-12-26T05:59:59.000Z" } });
});

test("los cobros exigen fecha, medio válido, existencias reservadas y permisos de administración", async () => {
  const h = setup();
  await h.run(reserve);
  const before = structuredClone(h.store);
  for (const action of [reserve, collect, release, cancel, stage("pendiente_pago", "preparando")]) {
    await assert.rejects(h.run(action, "client"), { code: "permission-denied" });
  }
  for (const patch of [{ date: "2026-12-26" }, { date: "2026-11-29" }, { date: "2026-11-31" },
    { paymentMethod: "tilopay" }, { paymentMethod: undefined }]) {
    await assert.rejects(h.run({ ...collect, ...patch }), { code: "invalid-argument" });
  }
  assert.deepEqual(h.store, before);
  await h.set(variant, { ...h.get(variant), reservedStock: 1 });
  for (const action of [collect, release]) {
    await assert.rejects(h.run(action), { code: "failed-precondition" });
  }
  assert.deepEqual(h.get(path), before[path]);
  assert.equal(h.get(variant).stock, 5);
  assert.deepEqual(h.get(customer), before[customer]);
});

test("la carrera entre cobrar y cancelar se resuelve de forma atómica sin descontar dos veces", async () => {
  for (const first of [collect, release]) {
    const h = setup();
    await h.run(reserve);
    const second = first === collect ? release : collect;
    h.db.beforeCommit = async () => {
      h.db.beforeCommit = null;
      await h.run(first);
    };
    await assert.rejects(h.run(second), { code: "failed-precondition" });
    assert.ok(h.stats.retries > 0);
    const paid = first === collect;
    assert.equal(h.get(path).status, paid ? "completed" : "cancelled");
    assert.equal(h.get(variant).stock, paid ? 3 : 5);
    assert.equal(h.get(variant).reservedStock, 2);
    assert.equal(h.get(customer).totalOrders, paid ? 2 : 1);
    assert.equal(h.get(customer).totalSpent, paid ? 34100.25 : 100.25);
  }
});

const reopen = { action: "reopen", saleId: id, expectedPaymentRevision: 0 };
const paymentEvents = h => Object.entries(h.store)
  .filter(([key]) => key.startsWith(customer + "/interactions/")).map(([, event]) => event);

test("la venta histórica se puede marcar pendiente y recobrar sin repetir inventario, costos o CRM", async () => {
  const h = setup();
  const original = h.get(customer);
  await h.run({ ...sale, contactId: "c" });
  const historic = h.get(path);
  delete historic.orderStatus;
  delete historic.orderDate;
  delete historic.paymentRevision;
  await h.set(path, historic);
  const costs = "admin_sale_costs/manual_" + id;
  await h.set(costs, { unitCosts: [7777] });
  const stock = h.get(variant);
  const pending = await Promise.all([h.run(reopen), h.run({ ...reopen, items: [], total: 1, contactId: "otro" })]);
  assert.deepEqual(pending[0], { saleId: id, status: "pending", total: 34000 });
  assert.deepEqual(pending[1], pending[0]);
  const corrected = h.get(path);
  const backup = path + "/paymentCorrections/1";
  const previousPayment = h.get(backup);
  assert.deepEqual(previousPayment, {
    previousDate: historic.date, previousMethod: historic.paymentMethod, amount: historic.total,
    previousCollectedAt: historic.createdAt, previousCollectedBy: historic.createdBy,
    correctedAt: "2026-12-26T05:59:59.000Z", correctedBy: "admin",
  });
  assert.equal(corrected.status, "pending");
  assert.equal(corrected.stockDeducted, true);
  assert.equal(corrected.paymentRevision, 1);
  assert.equal(corrected.orderStatus, "pendiente_pago");
  assert.equal(corrected.orderDate, historic.date);
  assert.equal(corrected.date, historic.date);
  assert.deepEqual(h.get(variant), stock);
  assert.equal(h.get(customer).totalSpent, original.totalSpent);
  assert.equal(h.get(customer).totalOrders, original.totalOrders);
  assert.equal(h.get(customer).lastOrderDate, original.lastOrderDate);
  assert.equal(h.get(customer).funnelStage, original.funnelStage);
  assert.deepEqual(paymentEvents(h).map(event => event.amount), [34000, -34000]);

  const repay = { ...collect, expectedPaymentRevision: 1 };
  const paid = await Promise.all([h.run(repay), h.run(repay)]);
  assert.deepEqual(paid[0], { saleId: id, status: "completed", total: 34000 });
  assert.deepEqual(paid[1], paid[0]);
  assert.equal(h.get(path).paymentRevision, 2);
  assert.equal(h.get(path).orderStatus, "pagado"); // Sin etapa de entrega definida antes de la corrección.
  assert.equal(h.get(path).paymentMethod, "efectivo");
  assert.equal(h.get(customer).totalSpent, 34100.25);
  assert.equal(h.get(customer).totalOrders, 2);
  assert.deepEqual(h.get(variant), stock);
  assert.deepEqual(paymentEvents(h).map(event => event.amount), [34000, -34000, 34000]);
  for (const field of ["version", "items", "contactId", "customerName", "notes", "createdAt", "createdBy", "fingerprint"]) {
    assert.deepEqual(h.get(path)[field], historic[field]);
  }
  assert.deepEqual(h.get(costs), { unitCosts: [7777] });
  assert.deepEqual(h.get(backup), previousPayment);
  assert.deepEqual(Object.keys(h.store).filter(k => k.startsWith("admin_sales/") || k.startsWith("orders/")), [path, backup]);
});

test("la corrección conserva la etapa de entrega y retira del CRM el pago, no la fecha anterior del pedido", async () => {
  for (const delivery of ["por_preparar", "preparando", "enviado", "entregado"]) {
    const h = setup({ "users_roles/cajera": { role: "admin" } });
    const before = h.get(customer);
    await h.run(reserve);
    await h.run(stage("pendiente_pago", delivery));
    await h.run({ ...collect, expectedPaymentRevision: 0 }, "cajera");
    const stock = h.get(variant);
    await h.run({ ...reopen, expectedPaymentRevision: 1 });
    const backup = h.get(path + "/paymentCorrections/2");
    assert.equal(backup.previousDate, collect.date);
    assert.equal(backup.previousCollectedBy, "cajera");
    assert.equal(backup.correctedBy, "admin");
    assert.equal(h.get(path).orderStatus, delivery);
    assert.equal(h.get(path).orderDate, reserve.date);
    assert.equal(h.get(path).date, reserve.date);
    assert.equal(h.get(customer).lastOrderDate, before.lastOrderDate);
    assert.equal(h.get(customer).totalSpent, before.totalSpent);
    assert.equal(paymentEvents(h).at(-1).metadata.date, collect.date);
    assert.equal(paymentEvents(h).at(-1).metadata.paymentMethod, collect.paymentMethod);
    assert.deepEqual(h.get(variant), stock);
    await h.run({ ...collect, expectedPaymentRevision: 2, date: "2026-12-20" });
    assert.equal(h.get(path).orderStatus, delivery);
    assert.equal(h.get(path).date, "2026-12-20");
    assert.equal(h.get(path).orderDate, reserve.date);
    assert.equal(h.get(customer).lastOrderDate, before.lastOrderDate);
    assert.deepEqual(h.get(variant), stock);
  }
});

test("varios ciclos de pago rechazan acciones atrasadas incluso al volver al mismo estado", async () => {
  const h = setup();
  await h.run({ ...sale, contactId: "c" });
  await h.run(reopen);
  const stale = { ...collect, expectedPaymentRevision: 1 };
  await h.run(stale);
  const paid = structuredClone(h.store);
  for (const input of [reopen, cancel, { ...cancel, expectedPaymentRevision: 0 }]) {
    await assert.rejects(h.run(input));
    assert.deepEqual(h.store, paid);
  }
  await h.run({ ...reopen, expectedPaymentRevision: 2 });
  const pending = structuredClone(h.store);
  for (const input of [stale, collect, release, { ...release, expectedPaymentRevision: 1 }]) {
    await assert.rejects(h.run(input));
    assert.deepEqual(h.store, pending);
  }
  await h.run({ ...collect, expectedPaymentRevision: 3 });
  assert.equal(h.get(path).paymentRevision, 4);
  const prefix = path + "/paymentCorrections/";
  assert.deepEqual(Object.keys(h.store).filter(key => key.startsWith(prefix)), [prefix + "1", prefix + "3"]);
  assert.equal(h.get(prefix + "1").previousMethod, sale.paymentMethod);
  assert.equal(h.get(prefix + "3").previousMethod, collect.paymentMethod);
  assert.equal(h.get(customer).totalOrders, 2);
  assert.equal(h.get(customer).totalSpent, 34100.25);
  assert.equal(h.get(variant).stock, 3);
  const voidPayment = { ...cancel, expectedPaymentRevision: 4 };
  await Promise.all([h.run(voidPayment), h.run(voidPayment)]);
  assert.equal(h.get(path).status, "voided");
  assert.equal(h.get(customer).totalOrders, 1);
  assert.equal(h.get(customer).totalSpent, 100.25);
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.deepEqual(paymentEvents(h).map(event => event.amount), [34000, -34000, 34000, -34000, 34000, -34000]);
  await assert.rejects(h.run({ ...reopen, expectedPaymentRevision: h.get(path).paymentRevision }));
});

test("cancelar tras quitar un pago devuelve las unidades una vez y conserva el CRM ya corregido", async () => {
  const h = setup();
  await h.run({ ...sale, contactId: "c" });
  await h.run(reopen);
  const corrected = h.get(customer);
  const events = paymentEvents(h);
  const releasePayment = { ...release, expectedPaymentRevision: 1 };
  await Promise.all([h.run(releasePayment), h.run(releasePayment)]);
  assert.equal(h.get(path).status, "cancelled");
  assert.equal(h.get(path).orderStatus, "cancelado");
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.deepEqual(h.get(customer), corrected);
  assert.deepEqual(paymentEvents(h), events);
  await assert.rejects(h.run({ ...collect, expectedPaymentRevision: h.get(path).paymentRevision }));
});

test("reabrir exige permisos y la revisión actual, incluso sin cliente", async () => {
  const h = setup();
  await h.run(sale);
  const before = structuredClone(h.store);
  await assert.rejects(h.run(reopen, null), { code: "unauthenticated" });
  await assert.rejects(h.run(reopen, "client"), { code: "permission-denied" });
  for (const value of [undefined, null, "0", false, -1, 0.5, 1]) {
    await assert.rejects(h.run({ ...reopen, expectedPaymentRevision: value }));
  }
  assert.deepEqual(h.store, before);
  await h.run(reopen);
  assert.equal(h.get(path + "/paymentCorrections/1").amount, 34000);
  await h.run({ ...collect, expectedPaymentRevision: 1 });
  assert.deepEqual(h.get(variant), before[variant]);
  assert.deepEqual(h.get(customer), before[customer]);
  assert.deepEqual(paymentEvents(h), []);
});

test("una corrección simultánea con la anulación nunca resta dos compras ni repone stock por error", async () => {
  const voidPayment = { ...cancel, expectedPaymentRevision: 0 };
  for (const first of [reopen, voidPayment]) {
    const h = setup();
    await h.run({ ...sale, contactId: "c" });
    h.db.beforeCommit = async () => {
      h.db.beforeCommit = null;
      await h.run(first);
    };
    await assert.rejects(h.run(first === reopen ? voidPayment : reopen));
    assert.ok(h.stats.retries > 0);
    assert.equal(h.get(path).status, first === reopen ? "pending" : "voided");
    assert.equal(h.get(variant).stock, first === reopen ? 3 : 5);
    assert.equal(h.get(variant).reservedStock, 2);
    assert.equal(h.get(customer).totalOrders, 1);
    assert.equal(h.get(customer).totalSpent, 100.25);
    assert.deepEqual(paymentEvents(h).map(event => event.amount), [34000, -34000]);
  }
});
