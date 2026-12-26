"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryFirestore } = require("./helpers/memoryFirestore");
const { interpretChat, parsePlan } = require("../lib/adminChat");

const today = "2026-12-25";
const path = "admin_chat_usage/business";
const items = [{ query: "Licra Sol negra M", quantity: 2, unitPrice: 15000 }];
const sale = { intent: "sale", channel: "whatsapp", paymentMethod: "sinpe", items };
const message = "Vendí dos licras Sol negras M por WhatsApp a ₡15.000 c/u. Cobré por SINPE.";
const result = (plan, finishReason = "STOP") => ({
  ok: true, status: 200, json: async () => ({ candidates: [{ finishReason, content: { parts: [{ text: JSON.stringify(plan) }] } }] }),
});
function setup() {
  let now = new Date("2026-12-26T05:59:55Z");
  const memory = createMemoryFirestore({
    "users_roles/test": { role: "admin" }, "users_roles/client": { role: "cliente" },
    "products/p": { name: "privado" }, "crm_contacts/person": { displayName: "privado" },
  });
  const sent = [];
  const run = (options = {}) => interpretChat({
    db: memory.db, clock: () => now, token: async () => "fixture", cap: 30,
    request: { auth: { uid: "test" }, data: { messages: [message] } },
    transport: async (url, params) => { sent.push({ url, params }); return result(sale); }, ...options,
  });
  return { ...memory, sent, run, tomorrow() { now = new Date("2026-12-26T06:00:02Z"); } };
}

test("solo un administrador identificado puede usar Gemini", async () => {
  const h = setup();
  for (const auth of [undefined, { uid: "test", token: { firebase: { sign_in_provider: "anonymous" } } }, { uid: "client" }, { uid: "unknown" }]) {
    await assert.rejects(h.run({ request: { auth, data: { messages: [message] } } }));
  }
  await assert.rejects(h.run({ cap: 0 }), { code: "failed-precondition" });
  assert.equal(h.sent.length, 0);
  assert.equal(h.get(path), undefined);
});

test("se envía únicamente texto sin catálogo, CRM ni datos de contacto, con contexto acotado de Costa Rica", async () => {
  const h = setup();
  const before = structuredClone(h.store);
  const messages = [message, "Mi teléfono es +506 8888-8888, correo test@example.com"];
  const r = await h.run({ request: { auth: { uid: "test" }, data: { messages } } });
  assert.deepEqual(r, { plan: sale, remaining: 29, limit: 30 });
  assert.equal(h.sent.length, 1);
  const [{ url, params }] = h.sent;
  assert.match(url, /^https:\/\/aiplatform.googleapis.com\/v1\/projects\/aqui-pauli\/locations\/global\/publishers\/google\/models\/gemini-[a-z0-9.-]+:generateContent$/);
  assert.equal(params.headers.Authorization, "Bearer fixture");
  assert.doesNotMatch(params.body, /fixture|privado|8888|example.com|users_roles|crm_contacts/);
  const payload = JSON.parse(params.body);
  assert.equal(payload.tools, undefined);
  assert.ok(payload.systemInstruction.parts[0].text.includes(today));
  assert.equal(payload.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(h.store, { ...before, [path]: h.get(path) });
  assert.deepEqual(Object.keys(h.get(path)).sort(), ["day","minute","recent","used"]);
});

test("validación antes del consumo impide credenciales, destinos, historiales enormes y objetos", async () => {
  const h = setup();
  for (const data of [{}, { messages: [message], url: "x" }, { messages: ["api key x"] },
    ...[[], [{}], ["a".repeat(701)], Array(6).fill("x"), [" "], ["1234 5678 9876 5432"]].map(messages => ({ messages }))]) {
    await assert.rejects(h.run({ request: { auth: { uid: "test" }, data } }), { code: "invalid-argument" });
  }
  assert.equal(h.sent.length, 0);
  assert.equal(h.get(path), undefined);
});

test("el modelo no puede introducir IDs, textos de confirmación, URLs o comandos de escritura", () => {
  for (const raw of [null, { intent: "delete" }, { ...sale, confirmed: true }, { ...sale, uid: "x" },
    { ...sale, items: [{ productId: "x", query: "x" }] }, { ...sale, channel: "web" }, { ...sale, date: "2026-02-30" },
    { ...sale, items: [{ query: "https://example.com" }] }, { intent: "clarify", question: "Venta completada" },
    { ...sale, items: [{ query: "x", quantity: 0.5 }] }, { intent: "sales", month: "2027-01" },
    { ...sale, items: Array(13).fill(items[0]) }, { ...sale, date: "2026-12-26" }]) {
    assert.throws(() => parsePlan(raw, today), { code: "data-loss" });
  }
  assert.equal(parsePlan({ ...sale, currency: "USD" }, today).intent, "clarify");
  assert.equal(parsePlan({ ...sale, adjustment: "set", items: [{ query: "x", quantity: 0 }] }, today).intent, "clarify");
});

test("prepara operaciones y consultas acotadas, sin acciones adicionales", () => {
  const purchase = { intent: "purchase", items, supplier: "Ejemplo", currency: "USD", freight: { amount: 1.25, currency: "USD" },
    other: { amount: 600, currency: "CRC" }, exchangeRate: 515.5 };
  assert.deepEqual(parsePlan({ ...purchase, items: [{ ...items[0], unitCost: 1 }], client: "privado" }, today), purchase);
  assert.deepEqual(parsePlan({ intent: "inventory", maxFree: 0, items }, today), { intent: "inventory", maxFree: 0 });
  assert.equal(parsePlan({ intent: "adjust", items }, today).intent, "clarify");
  assert.equal(parsePlan({ intent: "adjust", items: [{ query: "x", quantity: 0 }], adjustment: "set" }, today).items[0].quantity, 0);
  assert.equal(parsePlan({ intent: "draft", price: 25000, name: "Licra", subcategory: "leggings" }, today).price, 25000);
  assert.equal(parsePlan({ intent: "clarify", question: "product" }, today).question.includes("SKU"), true);
});

test("cupo global transaccional, incluso con solicitudes simultáneas y cambio de día CR", async () => {
  const h = setup();
  const results = await Promise.allSettled([h.run({ cap: 1 }), h.run({ cap: 1 })]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(h.get(path).day, today);
  assert.equal(h.sent.length, 1);
  h.tomorrow();
  assert.equal((await h.run({ cap: 1 })).remaining, 0);
  assert.equal(h.get(path).day, "2026-12-26");
  for (let i = 1; i < 6; i++) await h.run();
  await assert.rejects(h.run(), { code: "resource-exhausted" });
});

test("ningún fallo del proveedor devuelve instrucciones o detalles internos", async () => {
  for (const response of [result(sale, "MAX_TOKENS"), result("fixture"), { status: 429, json: async () => ({}) },
    { status: 403, json: async () => ({ error: { details: [{ reason: "SERVICE_DISABLED" }] } }) },
    { status: 403, json: async () => ({}) }, { status: 500, json: async () => ({ error: "fixture" }) }, null]) {
    const h = setup();
    await assert.rejects(h.run({ transport: async () => response }), error => !!error.code && !error.message.includes("fixture"));
  }
});

test("si se pierde la autorización durante la consulta se descarta la propuesta", async () => {
  const h = setup();
  await assert.rejects(h.run({ transport: async () => { await h.set("users_roles/test", { role: "cliente" }); return result(sale); } }),
    { code: "permission-denied" });
});

test("distingue un importe en colones de un teléfono escrito en el mismo mensaje", async () => {
  const h = setup();
  const messages = ["Compré por ₡25000000, teléfono 8888-1234"];
  await h.run({ request: { auth: { uid: "test" }, data: { messages } } });
  const payload = JSON.parse(h.sent[0].params.body);
  const text = JSON.parse(payload.contents[0].parts[0].text).mensajesEnOrden[0];
  assert.match(text, /₡25000000/);
  assert.doesNotMatch(text, /8888-1234/);
});
