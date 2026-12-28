"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { uploadPhoto } = require("../lib/adminPhotos");
const { createMemoryFirestore } = require("./helpers/memoryFirestore");

const counter = "admin_product_photos/usage";
const now = new Date("2026-12-27T20:30:00Z");
const photo = (width = 60, height = 40) =>
  sharp({ create: { width, height, channels: 3, background: "#ba3060" } }).withMetadata().jpeg().toBuffer();
function setup() {
  const memory = createMemoryFirestore({ "users_roles/pame": { role: "admin" }, "users_roles/no": { role: "cliente" } });
  const objects = new Map();
  let error;
  const bucket = {
    file: name => ({
      name, save: async (data, opts) => {
        if (error) throw error;
        if (objects.has(name) && opts.preconditionOpts?.ifGenerationMatch === 0) throw Object.assign(Error(), { code: 412 });
        objects.set(name, { data, opts });
      },
    }),
  };
  const getDownloadURL = async ({ name }) => {
    const token = objects.get(name).opts.metadata.metadata.firebaseStorageDownloadTokens;
    return 'https://example.invalid/' + encodeURIComponent(name) + '?token=' + token;
  };
  const run = async (data, auth = { uid: "pame" }, clock = now) => uploadPhoto({
    db: memory.db, request: { auth, data }, bucket, getDownloadURL, now: clock,
  });
  return { ...memory, objects, run, fail: e => { error = e; } };
}

test("solo el rol admin puede subir, y el cliente nunca controla la ruta o el token", async () => {
  const h = setup();
  const jpeg = (await photo()).toString("base64");
  for (const auth of [null, { uid: "pame", token: { firebase: { sign_in_provider: "anonymous" } } },
    { uid: "no" }, { uid: "otro" }]) {
    await assert.rejects(h.run({ jpeg }, auth), { code: /permission-denied|unauthenticated/ });
  }
  await assert.rejects(h.run({ jpeg, path: "payment_proofs/a/x" }), { code: "invalid-argument" });
  assert.equal(h.objects.size, 0);
  assert.equal(h.get(counter), undefined);
});

test("rechaza entradas falsas, truncadas y demasiado grandes antes de guardar", async () => {
  const h = setup();
  for (const data of [null, {}, { jpeg: 23 }, { jpeg: "no es jpg" }, { jpeg: "/9j/AAAA" },
    { jpeg: (await photo(1281, 5)).toString("base64") }, { jpeg: Buffer.alloc(409601).toString("base64") },
    { jpeg: Buffer.from("<svg/>").toString("base64") }]) {
    await assert.rejects(h.run(data), { code: "invalid-argument" });
  }
  assert.equal(h.objects.size, 0);
  assert.equal(h.get(counter), undefined);
});

test("una misma imagen genera un enlace estable sin EXIF, sin tocar el catálogo", async () => {
  const h = setup();
  const input = { jpeg: (await photo()).toString("base64") };
  const [a, b] = await Promise.all([h.run(input), h.run(input)]);
  assert.deepEqual(a, b);
  assert.equal(h.objects.size, 1);
  const [[name, { data, opts }]] = h.objects;
  assert.match(name, /^product-images\/[a-f0-9]{64}\.jpg$/);
  const meta = await sharp(data).metadata();
  assert.equal(meta.width, 60);
  assert.equal(meta.exif, undefined);
  assert.equal(opts.metadata.contentType, "image/jpeg");
  assert.equal(opts.preconditionOpts.ifGenerationMatch, 0);
  assert.equal(h.get(counter).bytes, data.length);
  assert.equal(h.get(counter).attempts, 2);
  assert(!Object.keys(h.store).some(k => k.startsWith("products/")));
});

test("reserva espacio una sola vez al reintentar y no expone detalles de Storage", async () => {
  const h = setup();
  const input = { jpeg: (await photo()).toString("base64") };
  h.fail(Error("servicio privado"));
  await assert.rejects(h.run(input), err => err.code === "unavailable" && !err.message.includes("privado"));
  const before = h.get(counter).bytes;
  h.fail(null);
  await h.run(input);
  assert.equal(h.get(counter).bytes, before);
  assert.equal(h.objects.size, 1);
});

test("límite mensual compartido, cambio de mes y tope acumulado de almacenamiento", async () => {
  const h = setup();
  const input = { jpeg: (await photo()).toString("base64") };
  await h.set(counter, { month: "2026-12", attempts: 1000, bytes: 10 });
  await assert.rejects(h.run(input), { code: "resource-exhausted" });
  assert.equal(h.objects.size, 0);
  await h.run(input, undefined, new Date("2027-01-02"));
  assert.equal(h.get(counter).attempts, 1);
  await h.set(counter, { month: "2027-01", attempts: 1, bytes: 4_000_000_000 });
  await assert.rejects(h.run({ jpeg: (await photo(15)).toString("base64") }), { code: "resource-exhausted" });
  assert.equal(h.objects.size, 1);
});

test("la prueba de infraestructura está aislada y no acepta fotos ni identidades sin verificar", async () => {
  const { checkStorage, isCheckWorkflow } = require("../lib/checkPhotoStorage");
  const ref = "refs/heads/main";
  const job = "caja2506/aqui-pauli/.github/workflows/";
  const claims = { repository_id: "1187641991", repository: "caja2506/aqui-pauli", ref, event_name: "push",
    workflow_ref: job + "firebase-functions-deploy.yml@" + ref, job_workflow_ref: job + "firebase-product-storage.yml@" + ref };
  assert.ok(isCheckWorkflow(claims));
  for (const other of [{ ref: "refs/pull/9" }, { repository_id: "123" }, { workflow_ref: "other" },
    { job_workflow_ref: "" }, { event_name: "pull_request" }]) assert.ok(!isCheckWorkflow({ ...claims, ...other }));
  for (const data of [{ storageCheck: "invalid" }, { storageCheck: "test", jpeg: "abc" }]) {
    await assert.rejects(checkStorage(data, {}, null), { code: "permission-denied" });
  }
});
