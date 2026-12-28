"use strict";

const { onCall } = require("firebase-functions/v2/https");
const { getStorage, getDownloadURL } = require("firebase-admin/storage");
const { db } = require("./utils");
const { uploadPhoto } = require("./lib/adminPhotos");
const { checkStorage } = require("./lib/checkPhotoStorage");

// Authentication and the admin role are both required by uploadPhoto.
// The client never controls the bucket, object path, metadata or download token.
exports.uploadProductPhoto = onCall({
  cors: true, invoker: "public", region: "us-central1", maxInstances: 2,
  concurrency: 4, memory: "512MiB", timeoutSeconds: 55,
}, request => {
  const bucket = getStorage().bucket("aqui-pauli.firebasestorage.app");
  if (request.data?.storageCheck) return checkStorage(request.data, bucket, getDownloadURL);
  return uploadPhoto({ db, request, bucket, getDownloadURL });
});
