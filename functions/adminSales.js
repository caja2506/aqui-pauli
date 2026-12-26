"use strict";

const { onCall } = require("firebase-functions/v2/https");
const { db } = require("./utils");
const { CRM_DEFAULT_FIELDS } = require("./crm");
const { manageSale } = require("./lib/adminSales");

// El callable valida la sesión y vuelve a consultar el rol dentro de cada transacción.
exports.manageAdminSale = onCall({ cors: true, invoker: "public", maxInstances: 5, timeoutSeconds: 60 },
  request => manageSale({ db, request, crmDefaults: CRM_DEFAULT_FIELDS }));
