"use strict";

const { onCall } = require("firebase-functions/v2/https");
const { db } = require("./utils");
const { managePurchase } = require("./lib/adminPurchases");

exports.manageAdminPurchase = onCall({ cors: true, invoker: "public", maxInstances: 5, timeoutSeconds: 60 },
  request => managePurchase({ db, request }));
