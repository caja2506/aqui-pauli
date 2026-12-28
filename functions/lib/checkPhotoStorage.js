"use strict";

const { HttpsError } = require("firebase-functions/v2/https");
const { randomUUID } = require("node:crypto");

const issuer = "https://token.actions.githubusercontent.com";
const audience = "https://us-central1-aqui-pauli.cloudfunctions.net/uploadProductPhoto/storage-check";
const repo = "caja2506/aqui-pauli";
const workflow = repo + "/.github/workflows/firebase-product-storage.yml@refs/heads/main";
const deploy = repo + "/.github/workflows/firebase-functions-deploy.yml@refs/heads/main";
let keys;

// Only the dedicated main-branch deployment check, never a pull request.
// No client-supplied file, filename, path or download URL is accepted.
function isCheckWorkflow(claims) {
  return claims.repository_id === "1187641991" && claims.repository === repo && claims.ref === "refs/heads/main"
    && ((claims.event_name === "push" && claims.workflow_ref === deploy && claims.job_workflow_ref === workflow)
      || (claims.event_name === "workflow_dispatch" && claims.workflow_ref === workflow));
}

async function checkStorage(data, bucket, getDownloadURL) {
  try {
    if (typeof data.storageCheck !== "string" || data.storageCheck.length > 12000 || Object.keys(data).length !== 1) throw Error();
    const { createRemoteJWKSet, jwtVerify } = await import("jose");
    keys ||= createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"));
    const { payload } = await jwtVerify(data.storageCheck, keys, {
      issuer, audience, algorithms: ["RS256"], maxTokenAge: "5m", requiredClaims: ["exp", "iat", "sub"],
    });
    if (!isCheckWorkflow(payload)) throw Error();
  } catch {
    throw new HttpsError("permission-denied", "Verificación de despliegue restringida.");
  }

  let phase = "metadata";
  let region, storageClass;
  try {
    try {
      const [meta] = await bucket.getMetadata();
      region = meta.location;
      storageClass = meta.storageClass;
    } catch (e) {
      if (Number(e.code) !== 403) throw e;
      region = storageClass = "unknown";
    }
    phase = "upload";
    const sharp = require("sharp");
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#ba3060" } }).jpeg().toBuffer();
    const file = bucket.file("product-images/_check/" + randomUUID() + ".jpg");
    await file.save(bytes, {
      resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: "image/jpeg", cacheControl: "no-store", metadata: { firebaseStorageDownloadTokens: randomUUID() } },
    });
    try {
      phase = "download";
      const res = await fetch(await getDownloadURL(file), { signal: AbortSignal.timeout(12000) });
      if (!res.ok || !bytes.equals(Buffer.from(await res.arrayBuffer()))) throw Error();
    } finally {
      phase = "cleanup";
      await file.delete({ ifGenerationMatch: file.metadata.generation });
      phase = "download";
    }
    return { verified: true, region, storageClass };
  } catch (error) {
    const code = /^\d{3}$/.test(String(error.code)) ? String(error.code) : "unexpected";
    throw new HttpsError("failed-precondition", "No se pudo verificar el almacenamiento.", { phase, code });
  }
}

module.exports = { checkStorage, isCheckWorkflow };
