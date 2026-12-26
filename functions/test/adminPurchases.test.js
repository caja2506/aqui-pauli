"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryFirestore } = require("./helpers/memoryFirestore");
const { managePurchase } = require("../lib/adminPurchases");
const { costId } = require("../lib/purchaseMath.mjs");

const purchaseId = "P".repeat(20);
const supplierId = "S".repeat(20);
const otherId = "B".repeat(20);
const supplierPath = "admin_suppliers/" + supplierId;
const path = "admin_purchases/" + purchaseId;
const variant = "products/p/variants/v";
const another = "products/p/variants/b";
const cost = "admin_inventory_costs/" + costId("p", "v");
const otherCost = "admin_inventory_costs/" + costId("p", "b");
const supplier = { action: "supplier", supplierId, name: "  La   Fábrica ", phone: "+1 (888) 777-1111",
  email: " Contacto@example.com ", notes: " Pedir por correo " };
const line = { productId: "p", variantId: "v", quantity: 2, unitCost: 5000, expectedStock: 5, openingCostCRC: 4000 };
const emptyLine = { productId: "p", variantId: "b", quantity: 1, unitCost: 2500, expectedStock: 0 };
const purchase = { action: "receive", supplierId, purchaseId, date: "2026-12-25", currency: "CRC",
  invoice: "  FA-01/A  ", notes: "  Bodega  ", expensesCRC: 0, items: [line] };
const cancel = { action: "void", purchaseId, reason: "  Factura incorrecta  " };
const now = "2026-12-26T05:59:59.000Z"; // Aún es 25 en Costa Rica.

function setup(seed) {
  const memory = createMemoryFirestore({
    "users_roles/admin": { role: "admin" }, "users_roles/client": { role: "cliente" },
    "users_roles/other": { role: "admin" },
    "products/p": { name: "Licra", active: false, unlisted: true },
    [variant]: { name: "Azul / M", sku: "AZ-M", price: 17000, stock: 5, reservedStock: 2, active: false },
    [another]: { name: "Roja / L", sku: "RO-L", stock: 0 },
    [supplierPath]: { name: "La Fábrica", nameKey: "la fabrica" },
    ...seed,
  });
  const run = (data, uid = "admin", provider = "password") => managePurchase({ db: memory.db,
    request: { data, auth: uid && { uid, token: { firebase: { sign_in_provider: provider } } } },
    clock: () => new Date(now) });
  return { ...memory, run };
}

test("proveedores, recepciones y anulaciones exigen el rol de administrador en cada intento", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  for (const data of [supplier, purchase, cancel]) {
    await assert.rejects(h.run(data, null), { code: "unauthenticated" });
    await assert.rejects(h.run(data, "admin", "anonymous"), { code: "unauthenticated" });
    for (const uid of ["client", "missing"]) await assert.rejects(h.run(data, uid), { code: "permission-denied" });
  }
  assert.deepEqual(h.store, before);
  h.db.beforeCommit = async ({ attempt }) => {
    if (!attempt) await h.set("users_roles/admin", { role: "cliente" });
  };
  await assert.rejects(h.run(purchase), { code: "permission-denied" });
  assert.deepEqual(h.store, { ...before, "users_roles/admin": { role: "cliente" } });
});

test("crea y edita proveedores sin duplicarlos ni sobrescribir la autoría original", async () => {
  const h = setup({ [supplierPath]: undefined });
  assert.deepEqual(await h.run({ ...supplier, createdBy: "falso" }), { supplierId });
  assert.deepEqual(h.get(supplierPath), { name: "La Fábrica", nameKey: "la fabrica", phone: "+18887771111",
    email: "contacto@example.com", notes: "Pedir por correo", createdBy: "admin", createdAt: now,
    updatedBy: "admin", updatedAt: now });
  await h.run(supplier, "other");
  assert.equal(h.get(supplierPath).updatedBy, "admin");
  await assert.rejects(h.run({ ...supplier, supplierId: otherId, name: "la fabrica" }), { code: "already-exists" });
  await h.run({ ...supplier, name: "Taller Dos" }, "other");
  assert.equal(h.get(supplierPath).updatedBy, "other");
  assert.equal(h.get(supplierPath).createdBy, "admin");
  await h.run({ ...supplier, supplierId: otherId });
  await assert.rejects(h.run(supplier), { code: "already-exists" });
  assert.equal(h.get(supplierPath).name, "Taller Dos");
});

test("dos altas concurrentes con un mismo nombre normalizado crean un proveedor", async () => {
  const h = setup({ [supplierPath]: undefined });
  const result = await Promise.allSettled([h.run(supplier), h.run({ ...supplier, name: "LA FABRICA", supplierId: otherId })]);
  assert.equal(result.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(result.find(r => r.status === "rejected").reason.code, "already-exists");
});

test("valida contacto, fecha local, identificadores, líneas, importes y motivo antes de escribir", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  for (const patch of [{ name: " " }, { name: "a".repeat(121) }, { phone: "-" }, { phone: "xyz" }, { phone: 12345678 },
    { email: "mal" }, { notes: [] }, { supplierId: "../x" }]) {
    await assert.rejects(h.run({ ...supplier, ...patch }), { code: "invalid-argument" });
  }
  const badLines = [{ productId: "a/b" }, { variantId: ".." }, { quantity: 0 }, { quantity: 1.2 }, { quantity: 10000 },
    { unitCost: -1 }, { unitCost: "1.234" }, { expectedStock: "5" }, { expectedStock: undefined }, { expectedStock: -1 },
    { openingCostCRC: "0" }, { openingCostCRC: -1 }, { openingCostCRC: 1.123 }, { openingCostCRC: 1e10 }];
  for (const patch of [{ action: "delete" }, { purchaseId: "invalido" }, { supplierId: " " }, { date: "2026-12-26" },
    { date: "2026-02-30" }, { date: "2026-2-3" }, { invoice: 12 }, { notes: "x".repeat(501) }, { currency: "EUR" },
    { currency: "USD", exchangeRate: 0 }, { expensesCRC: -1 }, { items: [] }, { items: [line, line] },
    { items: [null] }, { items: Array(51).fill(line) }, ...badLines.map(patch => ({ items: [{ ...line, ...patch }] }))]) {
    await assert.rejects(h.run({ ...purchase, ...patch }), { code: "invalid-argument" });
  }
  await assert.rejects(h.run({ ...cancel, reason: " " }), { code: "invalid-argument" });
  await assert.rejects(h.run(cancel), { code: "not-found" });
  assert.deepEqual(h.store, before);
});

test("recibe USD con gastos, existencias previas y un borrador agotado sin publicar costos", async () => {
  const h = setup();
  const before = h.get(variant);
  const result = await h.run({ ...purchase, supplierName: "Falso", createdBy: "client", status: "voided",
    totalCRC: 1, currency: "USD", exchangeRate: "500", expensesCRC: "1000", items: [
      { ...line, unitCost: "10.00", openingCostCRC: "4000", averageCostCRC: 1, productName: "Falso", sku: "Falso" },
      { ...emptyLine, unitCost: 5, openingCostCRC: "" },
    ] });
  assert.deepEqual(result, { purchaseId, status: "received", totalCRC: 13500 });
  assert.deepEqual(h.get(variant), { ...before, stock: 7 });
  assert.deepEqual(h.get(another), { name: "Roja / L", sku: "RO-L", stock: 1 });
  assert.deepEqual(h.get("products/p"), { name: "Licra", active: false, unlisted: true });
  const saved = h.get(path);
  assert.equal(saved.supplierName, "La Fábrica");
  assert.equal(saved.createdBy, "admin");
  assert.equal(saved.createdAt, now);
  assert.equal(saved.invoice, "FA-01/A");
  assert.equal(saved.notes, "Bodega");
  assert.equal(saved.subtotalCRC, 12500);
  assert.equal(saved.expensesCRC, 1000);
  assert.equal(saved.exchangeRate, 500);
  assert.deepEqual(saved.items[0], { ...line, unitCost: 10, productName: "Licra", variantName: "Azul / M", sku: "AZ-M",
    before: 5, after: 7, previousCost: null, unitCostCRC: 5400, lineTotalCRC: 10800, averageCostCRC: 4400 });
  assert.equal(saved.items[1].openingCostCRC, null);
  assert.deepEqual(h.get(cost), { productId: "p", variantId: "v", averageCostCRC: 4400, lastUnitCostCRC: 5400,
    lastPurchaseId: purchaseId, date: purchase.date, updatedAt: now, updatedBy: "admin" });
  assert.equal(h.get(otherCost).averageCostCRC, 2700);
});

test("rechaza compras incompletas, sin costo inicial, con stock obsoleto o inventario ajeno sin efectos parciales", async () => {
  for (const seed of [{ [supplierPath]: undefined }, { "products/p": { deleted: true } }, { "products/p": { supplyType: "bajo_pedido" } },
    { [another]: undefined }, { [another]: { stock: 0, deleted: true } }, { [another]: { stock: 0, supplyType: "bajo_pedido" } },
    { [another]: { stock: 1 } }, { [another]: { stock: -1 } }, { [another]: { stock: 0, reservedStock: 1 } },
    { [another]: { stock: 0, reservedStock: "0" } }, { [cost]: { productId: "p", variantId: "v", averageCostCRC: 0.12345 } }]) {
    const h = setup(seed);
    const before = structuredClone(h.store);
    await assert.rejects(h.run({ ...purchase, items: [line, emptyLine] }), { code: "failed-precondition" });
    assert.deepEqual(h.store, before);
  }
  const h = setup();
  for (const openingCostCRC of [null, "", undefined]) {
    await assert.rejects(h.run({ ...purchase, items: [{ ...line, openingCostCRC }] }), { code: "failed-precondition" });
  }
  assert.equal(h.get(path), undefined);
  assert.equal(h.get(cost), undefined);
  assert.equal(h.get(variant).stock, 5);
});

test("reintentos simultáneos no aplican dos veces la compra ni la anulación y conservan el historial", async () => {
  const h = setup();
  const results = await Promise.all([h.run(purchase), h.run(purchase)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(h.get(variant).stock, 7);
  assert.equal(h.get(cost).averageCostCRC, 4285.7143);
  await assert.rejects(h.run({ ...purchase, notes: "Distinta" }), { code: "already-exists" });
  await assert.rejects(h.run(purchase, "other"), { code: "already-exists" });
  const receipt = h.get(path);
  const action = { ...cancel, items: [{ ...line, quantity: 1 }], totalCRC: 1, voidedBy: "falso" };
  const responses = await Promise.all([h.run(action, "other"), h.run(action, "other")]);
  assert.deepEqual(responses[0], { purchaseId, status: "voided", totalCRC: 10000 });
  assert.deepEqual(responses[1], responses[0]);
  assert.deepEqual(await h.run(purchase), responses[0]);
  assert.deepEqual(h.get(path), { ...receipt, status: "voided", voidedBy: "other", voidedAt: now,
    voidReason: "Factura incorrecta" });
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.equal(h.get(cost), undefined);
});

test("una factura concurrente se registra una vez por proveedor y se puede corregir tras anular", async () => {
  const h = setup();
  const second = { ...purchase, purchaseId: otherId, invoice: "fa -01/a", items: [emptyLine] };
  const attempts = await Promise.allSettled([h.run(purchase), h.run(second)]);
  const winner = attempts.find(r => r.status === "fulfilled").value.purchaseId;
  assert.equal(attempts.find(r => r.status === "rejected").reason.code, "already-exists");
  assert.equal(Object.keys(h.store).filter(k => k.startsWith("admin_purchases/")).length, 1);
  await h.run({ ...cancel, purchaseId: winner });
  const corrected = winner === purchaseId ? second : purchase;
  await h.run(corrected);
  await h.run({ ...cancel, purchaseId: winner });
  await assert.rejects(h.run({ ...purchase, purchaseId: "C".repeat(20) }), { code: "already-exists" });
  await h.run({ ...supplier, name: "Otro", supplierId: otherId });
  const otherLine = winner === purchaseId ? line : emptyLine;
  await h.run({ ...purchase, purchaseId: "C".repeat(20), supplierId: otherId, items: [otherLine] });
  assert.equal(h.get(variant).stock, 7);
  assert.equal(h.get(another).stock, 1);
});

test("anula en orden inverso, recupera el promedio anterior completo y admite compras sin factura", async () => {
  const h = setup();
  await h.run({ ...purchase, invoice: "" });
  const firstCost = h.get(cost);
  await h.run({ ...purchase, purchaseId: otherId, invoice: undefined,
    items: [{ ...line, unitCost: 3000, expectedStock: 7, openingCostCRC: 1 }] });
  assert.equal(h.get(cost).averageCostCRC, 4000);
  const second = h.get("admin_purchases/" + otherId);
  assert.equal(second.items[0].openingCostCRC, firstCost.averageCostCRC);
  assert.deepEqual(second.items[0].previousCost, firstCost);
  await assert.rejects(h.run(cancel), { code: "failed-precondition" });
  await h.run({ ...cancel, purchaseId: otherId });
  assert.deepEqual(h.get(cost), firstCost);
  assert.equal(h.get(variant).stock, 7);
  await h.run(cancel);
  assert.equal(h.get(cost), undefined);
  assert.equal(h.get(variant).stock, 5);
});

test("una sola variante con movimientos, reservas o costos distintos impide anular la compra completa", async () => {
  for (const [key, patch] of [[variant, { stock: 6 }], [variant, { reservedStock: 6 }], [cost, { lastPurchaseId: otherId }],
    [cost, { averageCostCRC: 5000 }], [cost, null]]) {
    const h = setup();
    await h.run({ ...purchase, items: [line, emptyLine] });
    await h.set(key, patch ? { ...h.get(key), ...patch } : undefined);
    const before = structuredClone(h.store);
    await assert.rejects(h.run(cancel), { code: "failed-precondition" });
    assert.deepEqual(h.store, before);
  }
});

test("una edición posterior de la variante impide anular aunque el saldo vuelva al valor original", async () => {
  const h = setup();
  await h.run(purchase);
  // Añadir la hora de escritura que exponen los snapshots reales de Firestore.
  const transact = h.db.runTransaction;
  h.db.runTransaction = fn => transact(tx => fn({ ...tx, get: async ref => {
    const doc = await tx.get(ref);
    const time = ref.path === variant ? 2 : 1;
    return { ...doc, updateTime: { time, isEqual: other => time === other.time } };
  } }));
  await assert.rejects(h.run(cancel), { code: "failed-precondition" });
  assert.equal(h.get(path).status, "received");
  assert.equal(h.get(variant).stock, 7);
});

test("revalida el stock y las reservas si cambian durante la transacción", async () => {
  const h = setup();
  h.db.beforeCommit = async ({ attempt }) => {
    if (!attempt) await h.set(variant, { ...h.get(variant), stock: 4 });
  };
  await assert.rejects(h.run(purchase), { code: "failed-precondition" });
  assert.equal(h.get(path), undefined);
  assert.equal(h.get(cost), undefined);
  h.db.beforeCommit = null;
  await h.run({ ...purchase, items: [{ ...line, expectedStock: 4 }] });
  h.db.beforeCommit = async ({ attempt }) => {
    if (!attempt) await h.set(variant, { ...h.get(variant), reservedStock: 6 });
  };
  await assert.rejects(h.run(cancel), { code: "failed-precondition" });
  assert.equal(h.get(path).status, "received");
  assert.equal(h.get(variant).stock, 6);
  assert.equal(h.get(variant).reservedStock, 6);
});

test("una variante agotada empieza un promedio nuevo y recupera la ficha de costo anterior al anular", async () => {
  const history = { productId: "p", variantId: "b", averageCostCRC: 3000.7542, lastPurchaseId: otherId };
  const h = setup({ [another]: { attributes: { color: "Roja", talla: "L" } }, [otherCost]: history });
  await h.run({ ...purchase, items: [emptyLine] });
  const saved = h.get(path).items[0];
  assert.equal(saved.before, 0);
  assert.equal(saved.variantName, "Roja / L");
  assert.equal(saved.openingCostCRC, null);
  assert.equal(h.get(otherCost).averageCostCRC, 2500);
  await h.run(cancel);
  assert.equal(h.get(another).stock, 0);
  assert.deepEqual(h.get(otherCost), history);
});

test("registra el desglose original de flete y gastos, admite reintentos y conserva las reservas al anular", async () => {
  const h = setup();
  const charges = { freight: { amount: 2.5, currency: "USD" }, other: { amount: 750, currency: "CRC" } };
  const input = { ...purchase, exchangeRate: 500, charges };
  delete input.expensesCRC;
  await assert.rejects(h.run({ ...input, expensesCRC: 100 }), { code: "invalid-argument" });
  await assert.rejects(h.run({ ...input, exchangeRate: 0 }), { code: "invalid-argument" });
  const result = await h.run(input);
  assert.equal(result.totalCRC, 12000);
  assert.deepEqual(await h.run(input), result);
  const saved = h.get(path);
  assert.deepEqual(saved.charges.freight, { currency: "USD", amount: 2.5, amountCRC: 1250 });
  assert.deepEqual(saved.charges.other, { currency: "CRC", amount: 750, amountCRC: 750 });
  assert.equal(saved.expensesCRC, 2000);
  assert.equal(saved.items[0].unitCostCRC, 6000);
  assert.equal(h.get(variant).stock, 7);
  assert.equal(h.get(variant).charges, undefined);
  await h.run(cancel);
  assert.equal(h.get(variant).stock, 5);
  assert.equal(h.get(variant).reservedStock, 2);
  assert.equal(h.get(path).charges.freight.amountCRC, 1250);
});
