"use strict";

const { onCall } = require("firebase-functions/v2/https");
const { getApp } = require("firebase-admin/app");
const { db } = require("./utils");
const { interpretChat } = require("./lib/adminChat");

// No hay credenciales de Gemini en el navegador. Esta función solo interpreta,
// no obtiene una herramienta que pueda ejecutar la propuesta.
exports.interpretAdminChat = onCall({ cors: true, invoker: "public", maxInstances: 3, timeoutSeconds: 45 },
  request => interpretChat({ db, request, token: async () => (await getApp().options.credential.getAccessToken()).access_token }));
