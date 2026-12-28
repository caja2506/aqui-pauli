"use strict";

const { onCall } = require("firebase-functions/v2/https");
const { db } = require("./utils");
const { manageInventoryItem } = require("./lib/inventoryEdit");

exports.manageInventoryItem = onCall({ cors: true, invoker: "public", maxInstances: 4, timeoutSeconds: 60 },
  request => manageInventoryItem({ db, request }));
