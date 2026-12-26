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
