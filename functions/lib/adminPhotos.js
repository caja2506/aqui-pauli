"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");

const MAX_BYTES = 400 * 1024;
const MAX_SIDE = 1280;
// Margen para otros usos del proyecto. Son límites de esta aplicación,
// independientes de las descargas de clientes y de las cuotas de Google.
const MONTHLY_ATTEMPTS = 1000;
const TOTAL_BYTES = 4_000_000_000;
const invalid = () => new HttpsError("invalid-argument", "La foto no es válida o es demasiado grande.");
const forbidden = () => new HttpsError("permission-denied", "Necesitás una cuenta administradora.");

async function sanitize(jpeg) {
  if (typeof jpeg !== "string" || !jpeg.length || jpeg.length > 4 * Math.ceil(MAX_BYTES / 3)) throw invalid();
  const bytes = Buffer.from(jpeg, "base64");
  if (bytes.length > MAX_BYTES || bytes.toString("base64") !== jpeg || bytes.length < 4
    || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw invalid();

  // Carga diferida para que las otras funciones no inicialicen el procesador.
  const sharp = require("sharp");
  try {
    const source = sharp(bytes, { limitInputPixels: MAX_SIDE * MAX_SIDE, failOn: "warning" });
    const meta = await source.metadata();
    if (meta.format !== "jpeg" || meta.width > MAX_SIDE || meta.height > MAX_SIDE) throw invalid();
    // Volver a codificar evita conservar EXIF, comentarios o contenido adjunto.
    for (const quality of [88, 75, 60]) {
      const output = await source.clone().rotate().jpeg({ quality }).toBuffer();
      if (output.length <= MAX_BYTES) return output;
    }
  } catch {
    throw invalid();
  }
  throw invalid();
}

async function uploadPhoto({ request, db, bucket, getDownloadURL, now = new Date() }) {
  const uid = request.auth?.uid;
  if (!uid || uid.includes("/") || request.auth.token?.firebase?.sign_in_provider === "anonymous") {
    throw new HttpsError("unauthenticated", "Iniciá sesión.");
  }
  if (!request.data || Object.keys(request.data).length !== 1 || !request.data.jpeg) throw invalid();
  const user = db.collection("users_roles").doc(uid);
  if ((await user.get()).data()?.role !== "admin") throw forbidden();

  const bytes = await sanitize(request.data.jpeg);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const ref = db.collection("admin_product_photos").doc(digest);
  const usage = db.collection("admin_product_photos").doc("usage");
  const month = now.toISOString().slice(0, 7);
  // Reservar una vez por foto, incluso si dos ventanas suben la misma copia
  // o se pierde la respuesta. Al reintentar se utiliza la misma ruta inmutable.
  await db.runTransaction(async tx => {
    const [role, previous, counters] = await Promise.all([tx.get(user), tx.get(ref), tx.get(usage)]);
    if (role.data()?.role !== "admin") throw forbidden();
    const stats = counters.data() || {};
    const attempts = stats.month === month ? stats.attempts : 0;
    const total = (stats.bytes || 0) + (previous.exists ? 0 : bytes.length);
    if (attempts >= MONTHLY_ATTEMPTS || total > TOTAL_BYTES) {
      throw new HttpsError("resource-exhausted", "Se alcanzó el límite de fotos.");
    }
    tx.set(usage, { bytes: total, month, attempts: attempts + 1 });
    if (!previous.exists) tx.set(ref, { bytes: bytes.length });
  });

  const file = bucket.file("product-images/" + digest + ".jpg");
  try {
    try {
      await file.save(bytes, {
        resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: "image/jpeg", cacheControl: "public,max-age=604800,immutable",
          metadata: { firebaseStorageDownloadTokens: randomUUID() } },
      });
    } catch (error) {
      // 412 indica que la imagen exacta ya existe. Nunca sustituir su token.
      if (Number(error.code) !== 412) throw error;
    }
    return { url: await getDownloadURL(file) };
  } catch {
    throw new HttpsError("unavailable", "No se pudo guardar la foto en Firebase Storage.");
  }
}

module.exports = { uploadPhoto };
