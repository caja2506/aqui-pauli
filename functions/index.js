// ==============================================
// AQUÍ PAULI — Cloud Functions Entry Point
// Re-exporta módulos por dominio
// ==============================================

const { initializeApp } = require("firebase-admin/app");
initializeApp();

// --- Módulos por dominio ---
const orders = require("./orders");
const payments = require("./payments");
const paypal = require("./paypal");
const tilopay = require("./tilopay");
const crm = require("./crm");
const schedulers = require("./schedulers");
const catalogBatch = require("./whatsapp/catalogBatchSync");
const giveaway = require("./giveaway");

// Re-exportar todo
module.exports = {
  ...orders,
  ...payments,
  ...paypal,
  ...tilopay,
  ...crm,
  ...schedulers,
  ...catalogBatch,
  ...giveaway,
  ...require("./promotions"),
  ...require("./adminPricing"),
  ...require("./adminSales"),
  ...require("./adminPurchases"),
  ...require("./adminChat"),
  ...require("./adminPhotos"),
  ...require("./inventoryEdit"),
};
