"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryFirestore } = require("./helpers/memoryFirestore");
const { manageInventoryItem } = require("../lib/inventoryEdit");
const { costId } = require("../lib/purchaseMath.mjs");

// Código de prueba independiente del configurado para la tienda.
const testPin = "0182";
const expected = { salt: "test", hash: require("node:crypto").scryptSync(testPin, "test", 32) };
const productId = "licra";
const model = "products/" + productId;
const options = model + "/variants/";
const blue = options + "blue";
const red = options + "red";
const cost = id => "admin_inventory_costs/" + costId(productId, id);
const query = { action: "get", productId };
const item = (draft, id) => draft.variants.find(v => v.id === id);
const revisionError = { code: "failed-precondition" };
const invalid = { code: "invalid-argument" };

function setup(extra = {}) {
  const memory = createMemoryFirestore({
    "users_roles/admin": { role: "admin" },
    "users_roles/client": { role: "cliente" },
    [model]: { name: "Licra Sol", active: false, inventoryGroup: "licras", inventorySubcategory: "leggings",
      description: "Tela suave", basePrice: 15000, images: ["https://example.org/sol.jpg"], externalKey: "original" },
    [blue]: { name: "Azul / M", active: true, sku: "SOL-M", price: null, stock: 5, reservedStock: 2, order: 0,
      attributes: { material: "algodón" }, externalKey: "azul" },
    [red]: { name: "Roja / S", active: true, sku: "SOL-S", price: 15500, stock: 0, reservedStock: 0, order: 1 },
    [cost("blue")]: { productId, variantId: "blue", averageCostCRC: 7250.3125, lastUnitCostCRC: 7200,
      lastPurchaseId: "purchase", updatedBy: "admin" },
    "admin_sales/sale": { items: [{ productId, variantId: "blue", productName: "Licra Sol", price: 15000, unitCost: 7150 }] },
    "admin_purchases/purchase": { items: [{ productId, variantId: "blue", unitPrice: 7200 }] },
    "orders/order": { status: "paid", items: [{ productId, variantId: "blue", quantity: 2 }] },
    ...extra,
  });
  // El doble clona las escrituras con structuredClone. Las referencias que
  // forman parte del modelo solo necesitan datos, no métodos de Firestore.
  const collection = memory.db.collection;
  memory.db.collection = path => ["brands", "categories"].includes(path)
    ? { doc: id => ({ id, path: path + "/" + id }) } : collection(path);
  const run = (data, uid = "admin", provider = "password") => manageInventoryItem({
    db: memory.db, expected, request: { auth: uid && { uid, token: { firebase: { sign_in_provider: provider } } }, data },
  });
  const read = () => run(query);
  const save = draft => run({ action: "save", ...draft });
  return { ...memory, run, read, save };
}

test("la ficha y sus costos requieren una sesión de administrador, incluso al reintentar una escritura", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  const draft = await h.read();
  draft.product.name = "Nombre nuevo";
  for (const data of [query, { action: "save", ...draft }]) {
    await assert.rejects(h.run(data, null), { code: "unauthenticated" });
    await assert.rejects(h.run(data, "admin", "anonymous"), { code: "unauthenticated" });
    for (const uid of ["client", "missing"]) await assert.rejects(h.run(data, uid), { code: "permission-denied" });
  }
  assert.deepEqual(h.store, before);
  h.db.beforeCommit = async ({ attempt }) => {
    if (!attempt) await h.set("users_roles/admin", { role: "cliente" });
  };
  await assert.rejects(h.save(draft), { code: "permission-denied" });
  assert.deepEqual(h.store, { ...before, "users_roles/admin": { role: "cliente" } });
});

test("edita el borrador completo, conserva reservas y campos externos y mantiene los costos fuera del catálogo", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  const draft = await h.read();
  assert.equal(draft.product.visibility, "hidden");
  assert.equal(draft.product.inventoryGroup, "licras");
  assert.equal(item(draft, "blue").reservedStock, 2);
  assert.equal(item(draft, "blue").cost, 7250.3125);
  assert.equal(item(draft, "red").cost, null);
  Object.assign(draft.product, { name: "Conjunto Sol", description: "Dos piezas", basePrice: 19000,
    subcategory: "conjuntos", images: ["https://example.org/frente.jpg", ...draft.product.images] });
  Object.assign(item(draft, "blue"), { stock: 4, price: 18000, cost: 8321.25 });
  Object.assign(item(draft, "red"), { name: "Vino / L", sku: "SOL-L", stock: 2, price: null, cost: 8100,
    imageUrl: "https://example.org/vino.jpg" });
  await h.save(draft);
  const actual = await h.read();
  assert.deepEqual(actual.product, draft.product);
  assert.deepEqual(item(actual, "blue"), item(draft, "blue"));
  assert.deepEqual(item(actual, "red"), item(draft, "red"));
  assert.equal(h.get(model).active, false);
  assert.equal(h.get(model).externalKey, "original");
  assert.equal(h.get(blue).externalKey, "azul");
  assert.equal(h.get(blue).attributes.material, "algodón");
  assert.equal(h.get(blue).reservedStock, 2);
  assert.equal(h.get(cost("blue")).averageCostCRC, 8321.25);
  assert.equal(h.get(cost("red")).averageCostCRC, 8100);
  for (const key of [model, blue, red]) {
    assert.doesNotMatch(JSON.stringify(h.get(key)), /averageCostCRC|unitCost|"cost"|8321\.25|8100/);
  }
  for (const key of ["admin_sales/sale", "admin_purchases/purchase", "orders/order"]) {
    assert.deepEqual(h.get(key), before[key]);
  }
});

test("la publicación es explícita y distingue la visibilidad por enlace de la publicación en catálogo", async () => {
  const h = setup();
  await h.set(blue, { ...h.get(blue), reservedStock: 0 });
  for (const [visibility, active, unlisted] of [["published", true, false], ["unlisted", true, true], ["hidden", false, false]]) {
    const draft = await h.read();
    draft.product.visibility = visibility;
    await h.save(draft);
    assert.equal(h.get(model).active, active);
    if (active) assert.equal(Boolean(h.get(model).unlisted), unlisted);
    assert.equal((await h.read()).product.visibility, visibility);
  }
});

test("una edición de precio no reescribe el costo privado ni cambia la identidad de la última compra", async () => {
  const h = setup();
  const original = h.get(cost("blue"));
  const draft = await h.read();
  item(draft, "blue").price = 17600;
  await h.save(draft);
  assert.equal(h.get(blue).price, 17600);
  assert.deepEqual(h.get(cost("blue")), original);
});

test("actualiza referencias de marca y categorías sin duplicarlas, también en modelos con IDs antiguos", async () => {
  const h = setup({ "brands/sol": { name: "Sol" }, "categories/ropa": { name: "Ropa" },
    "categories/ofertas": { name: "Ofertas" } });
  await h.set(model, { ...h.get(model), brandId: "vieja", categoryIds: ["anterior"] });
  const draft = await h.read();
  Object.assign(draft.product, { brandId: "sol", categoryIds: ["ropa", "ofertas", "ropa"] });
  await h.save(draft);
  const current = await h.read();
  assert.equal(current.product.brandId, "sol");
  assert.deepEqual(current.product.categoryIds, ["ropa", "ofertas"]);
  assert.equal(h.get(model).brandRef.path, "brands/sol");
  assert.equal(h.get(model).brandId, "sol");
  assert.deepEqual(h.get(model).categoryRefs.map(ref => ref.path), ["categories/ropa", "categories/ofertas"]);
  assert.deepEqual(h.get(model).categoryIds, ["ropa", "ofertas"]);
  Object.assign(current.product, { brandId: "", categoryIds: [] });
  await h.save(current);
  assert.equal(h.get(model).brandRef, null);
  assert.deepEqual(h.get(model).categoryRefs, []);
  assert.deepEqual((await h.read()).product, current.product);
});

test("rechaza marcas y categorías inexistentes o eliminadas sin aplicar cambios de stock", async () => {
  const h = setup({ "brands/sol": { deleted: true }, "categories/ropa": { deleted: true } });
  const before = structuredClone(h.store);
  for (const patch of [{ brandId: "sol" }, { categoryIds: ["ropa"] }, { brandId: "missing" }, { categoryIds: ["missing"] }]) {
    const draft = await h.read();
    Object.assign(draft.product, patch);
    item(draft, "red").stock = 3;
    await assert.rejects(h.save(draft), { code: "failed-precondition" });
    assert.deepEqual(h.store, before);
  }
});

test("las reservas protegen la identidad y disponibilidad, y se puede ajustar hasta la última unidad libre", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  for (const patch of [{ name: "Azul / XL" }, { sku: "SOL-XL" }, { active: false }, { archived: true },
    { commercialStatus: "agotado" }]) {
    const draft = await h.read();
    Object.assign(item(draft, "blue"), patch);
    await assert.rejects(h.save(draft), invalid);
    assert.deepEqual(h.store, before);
  }
  const draft = await h.read();
  item(draft, "blue").stock = 2;
  await h.save(draft);
  assert.equal(h.get(blue).stock, 2);
  assert.equal(h.get(blue).reservedStock, 2);
});

test("un modelo publicado con reservas se puede dejar solo con enlace sin interrumpir los pedidos", async () => {
  const h = setup();
  await h.set(model, { ...h.get(model), active: true });
  const draft = await h.read();
  const before = structuredClone(h.store);
  draft.product.visibility = "hidden";
  await assert.rejects(h.save(draft), invalid);
  assert.deepEqual(h.store, before);
  draft.product.visibility = "unlisted";
  await h.save(draft);
  assert.equal(h.get(model).active, true);
  assert.equal(h.get(model).unlisted, true);
  assert.equal(h.get(blue).reservedStock, 2);
});

test("las categorías no pueden convertir una colonia en decant ni quitar restricciones históricas", async () => {
  const perfume = "tEunA0AXM35keXWWcz2P";
  for (const [identity, categoryIds] of [[{ productKind: "perfume" }, ["decants"]],
    [{ categoryRefs: [{ id: perfume }] }, []], [{ categoryRefs: [{ id: "decants" }] }, []]]) {
    const h = setup({ [model]: { name: "Fragancia", active: true, basePrice: 15000, ...identity },
      "categories/decants": { name: "Decants" }, "categories/ofertas": { name: "Ofertas" } });
    await h.set(blue, { ...h.get(blue), reservedStock: 0 });
    const before = structuredClone(h.store);
    const draft = await h.read();
    const keep = draft.product.categoryIds;
    draft.product.categoryIds = categoryIds;
    await assert.rejects(h.save(draft), invalid);
    assert.deepEqual(h.store, before);
    draft.product.categoryIds = [...keep, "ofertas"];
    await h.save(draft);
    assert.deepEqual((await h.read()).product.categoryIds, [...keep, "ofertas"]);
  }
});

test("las colonias por tipo o categoría y los decants conservan sus mínimos y su abastecimiento", async () => {
  for (const [identity, min] of [[{ productKind: "perfume" }, 10000],
    [{ categoryRefs: [{ id: "tEunA0AXM35keXWWcz2P" }] }, 10000],
    [{ productKind: "decant" }, 1000], [{ categoryRefs: [{ id: "decants" }] }, 1000]]) {
    const h = setup({ [model]: { name: "Fragancia", active: true, basePrice: 15000, ...identity } });
    const before = structuredClone(h.store);
    const patches = [{ supplyType: "bajo_pedido" }, { price: min - 1 }];
    if (min === 1000) patches.push({ commercialStatus: "bajo_pedido" });
    for (const patch of patches) {
      const draft = await h.read();
      Object.assign(item(draft, "red"), patch);
      await assert.rejects(h.save(draft), invalid);
      assert.deepEqual(h.store, before);
    }
    const draft = await h.read();
    item(draft, "red").price = min;
    draft.product.basePrice = min;
    await h.save(draft);
    assert.equal(h.get(red).price, min);
    assert.equal(h.get(model).basePrice, min);
  }
});

test("un precio vacío permite un borrador, pero no una publicación con tallas que lo necesitan", async () => {
  const h = setup();
  const draft = await h.read();
  draft.product.basePrice = 0;
  await h.save(draft);
  const hidden = await h.read();
  assert.equal(hidden.product.visibility, "hidden");
  const before = structuredClone(h.store);
  for (const visibility of ["published", "unlisted"]) {
    hidden.product.visibility = visibility;
    await assert.rejects(h.save(hidden), invalid);
  }
  assert.deepEqual(h.store, before);
});

test("agrega una variante con identidad nueva, respeta el orden y no la duplica al reenviar una revisión vieja", async () => {
  const h = setup();
  const draft = await h.read();
  draft.variants.unshift({ ...item(draft, "red"), id: null, name: "Negra / XL", sku: "", stock: 3, cost: 8420 });
  await h.save(draft);
  const current = await h.read();
  assert.equal(current.variants.length, 3);
  const first = current.variants[0];
  assert.equal(first.name, "Negra / XL");
  assert.ok(first.id && first.id !== "red" && first.id !== "blue");
  assert.ok(first.sku);
  assert.equal(h.get(options + first.id).reservedStock, 0);
  assert.equal(h.get(cost(first.id)).averageCostCRC, 8420);
  await assert.rejects(h.save(draft), revisionError);
  assert.equal((await h.read()).variants.length, 3);
});

test("archivar una variante vacía es reversible y conserva el identificador y el costo", async () => {
  const h = setup({ [cost("red")]: { productId, variantId: "red", averageCostCRC: 5340 } });
  const draft = await h.read();
  Object.assign(item(draft, "red"), { archived: true, active: false });
  await assert.rejects(h.save(draft), invalid);
  await h.save({ ...draft, pin: testPin });
  assert.equal(h.get(red).deleted, true);
  assert.equal(h.get(red).active, false);
  const restore = await h.read();
  assert.equal(item(restore, "red").archived, true);
  Object.assign(item(restore, "red"), { archived: false, active: true });
  await h.save(restore);
  assert.equal(Boolean(h.get(red).deleted), false);
  assert.equal(h.get(red).active, true);
  assert.equal(h.get(cost("red")).averageCostCRC, 5340);
  assert.equal((await h.read()).variants.length, 2);
});

test("una venta anulada tras archivar devuelve la última unidad a la misma variante recuperable", async () => {
  const { manageSale } = require("../lib/adminSales");
  const h = setup();
  await h.set(red, { ...h.get(red), stock: 1 });
  const saleId = "V".repeat(20);
  const sale = data => manageSale({
    db: h.db, request: { auth: { uid: "admin" }, data: { saleId, ...data } },
    clock: () => new Date("2026-12-27T20:00:00Z"),
  });
  await sale({ action: "create", date: "2026-12-27", channel: "whatsapp", paymentMethod: "sinpe",
    items: [{ productId, variantId: "red", quantity: 1, price: 15500 }] });
  const draft = await h.read();
  assert.equal(item(draft, "red").stock, 0);
  Object.assign(item(draft, "red"), { archived: true, active: false });
  await assert.rejects(h.save(draft), invalid);
  await h.save({ ...draft, pin: testPin });
  await sale({ action: "void" });
  const returned = await h.read();
  assert.equal(item(returned, "red").stock, 1);
  Object.assign(item(returned, "red"), { archived: false, active: true });
  await h.save(returned);
  assert.equal(h.get(red).stock, 1);
  assert.equal(h.get(red).active, true);
  assert.equal(h.get(model).active, false);
});

test("no permite archivar y poner a cero las existencias en la misma edición", async () => {
  const h = setup({ [red]: { name: "Roja / S", sku: "SOL-S", stock: 1, reservedStock: 0, active: true } });
  const before = structuredClone(h.store);
  const draft = await h.read();
  Object.assign(item(draft, "red"), { stock: 0, archived: true, active: false });
  await assert.rejects(h.save(draft), invalid);
  assert.deepEqual(h.store, before);
});

test("no permite saltarse reservas, duplicar o quitar variantes originales ni introducir saldos inválidos", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  const original = await h.read();
  const patches = [{ stock: 1 }, { stock: 3.5 }, { reservedStock: 0 }, { price: -1 }, { cost: -1 }, { cost: null },
    { supplyType: "bajo_pedido" }, { imageUrl: "javascript:alert(1)" }];
  const changes = [
    d => d.variants.pop(),
    d => d.variants.push({ ...d.variants[0] }),
    d => { d.variants[0].id = "missing"; },
    d => { item(d, "red").name = " Ázul/M "; },
    d => { item(d, "red").sku = "sol-m"; },
    d => d.variants.push({ ...item(d, "red"), id: null, name: "Otra", sku: "OTRA", stock: 2, reservedStock: 1 }),
    d => { d.product.name = " "; },
    d => { d.product.productKind = "decant"; },
    d => { d.product.visibility = "invalid"; },
    d => { d.product.subcategory = "invalid"; },
    d => { d.product.images = ["data:image/png;base64,abc"]; },
    ...patches.map(patch => d => Object.assign(item(d, "blue"), patch)),
  ];
  for (const change of changes) {
    const draft = structuredClone(original);
    draft.product.description = "No debe guardarse parcialmente";
    change(draft);
    await assert.rejects(h.save(draft), invalid, JSON.stringify(draft));
    assert.deepEqual(h.store, before);
  }
});

test("detecta ventas, reservas, costos y tallas nuevas que cambiaron mientras se confirmaba la edición", async () => {
  for (const [path, patch] of [[model, { name: "Otro nombre" }], [blue, { stock: 4 }], [blue, { reservedStock: 3 }],
    [cost("blue"), { averageCostCRC: 8900 }], [options + "new", { name: "Gris / S", stock: 3 }]]) {
    const h = setup();
    const draft = await h.read();
    const before = structuredClone(h.store);
    const changed = { ...h.get(path), ...patch };
    draft.product.description = "Cambio que requiere otra revisión";
    item(draft, "red").stock = 4;
    h.db.beforeCommit = async ({ attempt }) => {
      if (!attempt) await h.set(path, changed);
    };
    await assert.rejects(h.save(draft), revisionError);
    assert.deepEqual(h.store, { ...before, [path]: changed });
  }
});

test("la próxima recepción usa el costo corregido, y anularla recupera esa corrección", async () => {
  const { managePurchase } = require("../lib/adminPurchases");
  const supplierId = "S".repeat(20);
  const purchaseId = "P".repeat(20);
  const h = setup({ ["admin_suppliers/" + supplierId]: { name: "Proveedor" } });
  const draft = await h.read();
  item(draft, "blue").cost = 8000;
  await h.save(draft);
  const purchase = data => managePurchase({
    db: h.db, request: { auth: { uid: "admin" }, data: { ...data, purchaseId } },
    clock: () => new Date("2026-12-27T20:00:00Z"),
  });
  await purchase({ action: "receive", supplierId, date: "2026-12-27", currency: "CRC",
    items: [{ productId, variantId: "blue", quantity: 1, unitCost: 9200, expectedStock: 5 }] });
  assert.equal(item(await h.read(), "blue").cost, 8200);
  await purchase({ action: "void", reason: "Recepción de prueba" });
  assert.equal(item(await h.read(), "blue").cost, 8000);
  assert.equal(h.get(blue).stock, 5);
  assert.equal(h.get(blue).reservedStock, 2);
});

test("eliminar exige administración, versión y PIN válido sin aceptar credenciales en el cuerpo de la solicitud", async () => {
  const h = setup();
  await h.set(blue, { ...h.get(blue), reservedStock: 0 });
  const before = structuredClone(h.store);
  const { version } = await h.read();
  for (const action of [{ action: "deleteProduct" }, { action: "deleteVariant", variantId: "red" }]) {
    const request = { ...action, productId, version, pin: testPin };
    await assert.rejects(h.run(request, null), { code: "unauthenticated" });
    await assert.rejects(h.run(request, "client"), { code: "permission-denied" });
    await assert.rejects(h.run({ ...request, version: "" }), revisionError);
    for (const pin of [undefined, "", false, 182, "182", " 0182", "01820", "1111"]) {
      await assert.rejects(h.run({ ...request, pin, expected: { salt: "fake" } }), invalid);
    }
    await assert.rejects(h.run({ ...request, variantId: action.variantId ? "" : "red" }), invalid);
  }
  assert.deepEqual(h.store, before);
});

test("retirar un modelo conserva existencias, fotos, costos e historial y permite restaurarlo sin publicar", async () => {
  const h = setup();
  await h.set(blue, { ...h.get(blue), reservedStock: 0 });
  await h.set(model, { ...h.get(model), active: true });
  const before = structuredClone(h.store);
  const { version } = await h.read();
  const remove = { action: "deleteProduct", productId, version, pin: testPin };
  const receipt = await h.run(remove);
  assert.deepEqual(receipt, { productId, name: before[model].name });
  const retired = h.get(model);
  assert.equal(retired.deleted, true);
  assert.equal(retired.active, false);
  assert.ok(retired.inventoryDeletedAt);
  assert.deepEqual(retired.images, before[model].images);
  assert.deepEqual(h.store, { ...before, [model]: retired });
  assert.ok(!Object.hasOwn(retired, "pin"));
  await assert.rejects(h.run(remove), { code: "not-found" });
  await assert.rejects(h.read(), { code: "not-found" });
  const restore = { action: "restoreProduct", productId, deletedAt: retired.inventoryDeletedAt };
  await assert.rejects(h.run(restore, "client"), { code: "permission-denied" });
  await assert.rejects(h.run({ ...restore, deletedAt: "otra" }), revisionError);
  await h.run(restore);
  assert.equal((await h.read()).product.visibility, "hidden");
  assert.equal(h.get(model).deleted, false);
  assert.deepEqual(h.store, { ...before, [model]: h.get(model) });
  await assert.rejects(h.run(restore), revisionError);
});

test("reservas incluso en una talla archivada, stock inválido y cambios concurrentes impiden eliminar el modelo", async () => {
  const h = setup();
  const remove = async () => h.run({ action: "deleteProduct", productId, version: (await h.read()).version, pin: testPin });
  await assert.rejects(remove(), revisionError);
  await h.set(blue, { ...h.get(blue), deleted: true, active: false });
  await assert.rejects(remove(), revisionError);
  await h.set(blue, { ...h.get(blue), stock: -1, reservedStock: 0 });
  await assert.rejects(remove(), revisionError);
  await h.set(blue, { ...h.get(blue), stock: 5 });
  const { version } = await h.read();
  h.db.beforeCommit = async ({ attempt }) => {
    if (!attempt) await h.set(red, { ...h.get(red), stock: 2 });
  };
  await assert.rejects(h.run({ action: "deleteProduct", productId, version, pin: testPin }), revisionError);
  assert.equal(h.get(red).stock, 2);
  assert.ok(!h.get(model).deleted);
});

test("la baja de una variante preserva el modelo y evita retirar existencias o la última talla activa publicada", async () => {
  const h = setup();
  const remove = async variantId => h.run({ action: "deleteVariant", productId, variantId,
    version: (await h.read()).version, pin: testPin });
  await assert.rejects(remove("blue"), revisionError);
  await assert.rejects(remove("missing"), revisionError);
  await h.set(blue, { ...h.get(blue), reservedStock: 0, active: false });
  await assert.rejects(remove("blue"), revisionError);
  await h.set(model, { ...h.get(model), active: true });
  await assert.rejects(remove("red"), revisionError);
  await h.set(blue, { ...h.get(blue), reservedStock: 1, active: true });
  const before = structuredClone(h.store);
  await remove("red");
  assert.deepEqual(h.store, { ...before, [red]: { ...before[red], active: false, deleted: true } });
  await assert.rejects(remove("red"), revisionError);
});
