import test from 'node:test';
import assert from 'node:assert/strict';
import { firebaseDeployTargets } from './firebase-deploy-targets.mjs';

const before = 'const orders = require("./orders");\nmodule.exports = {\n  ...orders,\n};\n';
const after = 'const orders = require("./orders");\nconst giveaway = require("./giveaway");\nmodule.exports = {\n  ...orders,\n  ...giveaway,\n};\n';
const isolated = 'firestore:rules,functions:default:enterGiveaway';

test('precios y proveedor publican solo los tres callables administrativos y reglas', () => {
  const base = 'module.exports = {\n  ...require("./promotions"),\n};\n';
  const next = base.replace('};', '  ...require("./adminPricing"),\n};');
  const files = ['functions/adminPricing.js', 'functions/lib/supplierPricing.js', 'functions/test/supplierPricing.test.js', 'firestore.rules', 'functions/index.js'];
  assert.equal(firebaseDeployTargets(files, base, next), 'firestore:rules,functions:default:importSupplierCatalog,functions:default:lookupExternalPrice,functions:default:getPricingExchangeRate');
  assert.ok(firebaseDeployTargets([...files, 'functions/paypal.js'], base, next).includes('functions:default:paypalCreateOrder'));
  assert.ok(firebaseDeployTargets(files, base, next.replace('promotions', 'orders')).includes('functions:default:paypalCreateOrder'));
});

test('sorteo aislado publica únicamente su función y reglas aunque incluya frontend y workflow', () => {
  assert.equal(firebaseDeployTargets(['functions/giveaway.js', 'functions/lib/giveawayConfig.json',
    'functions/index.js', 'functions/test/giveaway.test.js', 'functions/test/firestore-giveaway.emulator.test.js',
    'firestore.rules', 'src/App.jsx', '.github/workflows/firebase-functions-deploy.yml'], before, after), isolated);
});

test('correcciones del sorteo y sus reglas conservan el despliegue aislado', () => {
  assert.equal(firebaseDeployTargets(['functions/giveaway.js', 'firestore.rules']), isolated);
  assert.equal(firebaseDeployTargets(['functions/giveaway.js', 'functions/lib/giveawayCatalog.mjs',
    'functions/lib/giveawayConfig.json', 'functions/test/giveaway.test.js']), isolated);
  const phoneTargets = 'firestore:rules,functions:default:createOrderWithReservation,functions:default:deleteOrder,functions:default:manageCashOnDeliveryOrder,functions:default:enterGiveaway';
  assert.equal(firebaseDeployTargets(['functions/lib/giveawayPhone.mjs']), phoneTargets);
  assert.equal(firebaseDeployTargets(['functions/lib/catalogPrice.mjs',
    'functions/lib/giveawayCatalog.mjs', 'src/utils/productPrice.js']), isolated);
  assert.equal(firebaseDeployTargets(['functions/giveaway.js', 'functions/lib/giveawayPhone.mjs',
    'functions/test/giveaway.test.js', 'src/pages/store/GiveawayPage.jsx']), phoneTargets);
});

test('cambios de funciones compartidas, dependencias o endpoints existentes conservan el deploy original', () => {
  for (const path of ['functions/utils.js', 'functions/paypal.js',
    'functions/package-lock.json', 'functions/lib/pricing.js']) {
    const result = firebaseDeployTargets(['functions/giveaway.js', path]);
    assert.ok(result.includes('functions:default:paypalCaptureOrder'), path);
    assert.ok(result.includes('functions:default:tilopayConfirm'), path);
    assert.ok(result.includes('functions:default:enterGiveaway'), path);
  }
});

test('notas y pedidos publican sus callables y reglas sin desplegar pasarelas', () => {
  const orders = 'firestore:rules,functions:default:createOrderWithReservation,functions:default:deleteOrder,functions:default:manageCashOnDeliveryOrder';
  for (const path of ['functions/orders.js', 'functions/lib/customerNotes.mjs', 'functions/lib/cashOnDelivery.js',
    'functions/test/order-payment-integration.test.js', 'functions/test/firestore-payments.emulator.test.js']) {
    assert.equal(firebaseDeployTargets([path, 'firestore.rules', 'src/services/orderService.js']), orders);
  }
  assert.equal(firebaseDeployTargets(['functions/orders.js', 'functions/giveaway.js']), `${orders},functions:default:enterGiveaway`);
});

test('contra entrega publica pedidos y sus guardias manuales, sin endpoints de pasarelas', () => {
  const manual = 'functions:default:submitPaymentProof,functions:default:approvePaymentManually';
  assert.equal(firebaseDeployTargets(['functions/payments.js']), `firestore:rules,${manual}`);
  assert.equal(firebaseDeployTargets(['functions/orders.js', 'functions/payments.js',
    'functions/lib/cashOnDelivery.js', 'functions/test/order-payment-integration.test.js',
    'functions/test/firestore-payments.emulator.test.js', 'firestore.rules']),
  `firestore:rules,functions:default:createOrderWithReservation,functions:default:deleteOrder,functions:default:manageCashOnDeliveryOrder,${manual}`);
  assert.ok(firebaseDeployTargets([]).includes('functions:default:manageCashOnDeliveryOrder'));
});

test('otros cambios del entry point o historial incompleto no se confunden con el sorteo', () => {
  for (const oldIndex of ['', before.replace('orders', 'payments')]) {
    assert.ok(firebaseDeployTargets(['functions/giveaway.js', 'functions/index.js'], oldIndex, after)
      .includes('functions:default:paypalCreateOrder'));
  }
  assert.ok(firebaseDeployTargets([]).includes('functions:default:createOrderWithReservation'));
  assert.equal(firebaseDeployTargets(['firestore.rules', 'src/pages/admin/PricingPage.jsx', 'scripts/pricing-rules.emulator.test.cjs']), 'firestore:rules');
});

test('la preparación Tilopay publica la cotización y el cron junto con todos los consumidores compartidos', () => {
  for (const paths of [[], ['functions/tilopay.js'], ['functions/lib/tilopayService.js'],
    ['functions/lib/tilopayOrder.js'], ['functions/lib/tilopayReconciliation.js'],
    ['functions/lib/orderFulfillment.js', 'functions/test/firestore-payments.emulator.test.js']]) {
    const result = firebaseDeployTargets(paths);
    for (const name of ['tilopayGetConfig', 'tilopayGetQuote', 'tilopayCreatePayment', 'tilopayConfirm',
      'tilopayReconcilePayments', 'createOrderWithReservation', 'manageCashOnDeliveryOrder',
      'submitPaymentProof', 'approvePaymentManually', 'paypalCreateOrder', 'paypalCaptureOrder', 'paypalGetQuote']) {
      assert.ok(result.includes(`functions:default:${name}`), `${paths}: ${name}`);
    }
    assert.equal(result.includes('onOrderStatusChange'), false, 'el trigger de correo conserva su despliegue separado');
  }
});

test('las promociones se publican y el emisor de correo queda excluido aun si cambia la plantilla', () => {
  const targets = firebaseDeployTargets(['functions/lib/orderEmail.js', 'functions/promotions.js']);
  assert.ok(!targets.includes('functions:default:onOrderStatusChange'));
  for (const name of ['quoteCartDelivery', 'validateDiscountCode', 'generateDiscountBatch', 'releaseOrderDiscount']) {
    assert.ok(targets.includes('functions:default:' + name));
  }
});

test('extraer la regla de ID del catálogo solo publica su consumidor de Firebase', () => {
  const files = ['functions/lib/catalogId.mjs', 'functions/lib/metaFeed.js', 'functions/test/metaFeed.test.js', 'src/utils/pixel.js'];
  assert.equal(firebaseDeployTargets(files), 'functions:default:syncCatalogBatch');
  const mixed = firebaseDeployTargets([...files, 'functions/orders.js']);
  assert(mixed.includes('functions:default:syncCatalogBatch'));
  assert(mixed.includes('functions:default:createOrderWithReservation'));
});

test('ventas externas aisladas solo publican su callable y las reglas', () => {
  const next = before.replace('};', '  ...require("./adminSales"),\n};');
  const files = ['functions/adminSales.js', 'functions/lib/adminSales.js', 'functions/index.js',
    'functions/test/adminSales.test.js', 'functions/test/firestore-payments.emulator.test.js', 'firestore.rules'];
  assert.equal(firebaseDeployTargets(files, before, next), 'firestore:rules,functions:default:manageAdminSale');
  assert.equal(firebaseDeployTargets(['functions/adminSales.js']), 'firestore:rules,functions:default:manageAdminSale');
  const mixed = firebaseDeployTargets([...files, 'functions/orders.js'], before, next);
  assert.ok(mixed.includes('functions:default:manageAdminSale'));
  assert.ok(mixed.includes('functions:default:createOrderWithReservation'));
});

test('compras aisladas solo publican su callable y las reglas privadas', () => {
  const previous = 'module.exports = {\n  ...require("./adminSales"),\n};\n';
  const next = previous.replace('};', '  ...require("./adminPurchases"),\n};');
  const files = ['functions/index.js', 'functions/adminPurchases.js', 'functions/lib/adminPurchases.js',
    'functions/lib/purchaseMath.mjs', 'functions/test/purchaseMath.test.js', 'functions/test/adminPurchases.test.js',
    'functions/test/firestore-payments.emulator.test.js', 'firestore.rules', 'src/App.jsx'];
  assert.equal(firebaseDeployTargets(files, previous, next), 'firestore:rules,functions:default:manageAdminPurchase');
  assert.ok(firebaseDeployTargets(files.concat('functions/paypal.js'), previous, next).includes('functions:default:paypalCaptureOrder'));
  assert.ok(firebaseDeployTargets([]).includes('functions:default:manageAdminPurchase'));
});

test('el intérprete del chat solo publica sus cambios y los controles de venta asociados', () => {
  const previous = 'module.exports = {\n  ...require("./adminPurchases"),\n};\n';
  const next = previous.replace('};', '  ...require("./adminChat"),\n};');
  const paths = ['functions/index.js', 'functions/adminChat.js', 'functions/lib/adminChat.js', 'functions/test/adminChat.test.js',
    'functions/lib/adminSales.js', 'functions/test/adminSales.test.js', 'functions/test/firestore-payments.emulator.test.js', 'firestore.rules'];
  assert.equal(firebaseDeployTargets(paths, previous, next), 'firestore:rules,functions:default:interpretAdminChat,functions:default:manageAdminSale');
  assert.equal(firebaseDeployTargets(['functions/lib/adminChat.js']), 'functions:default:interpretAdminChat');
  assert.ok(firebaseDeployTargets(paths, previous, next + 'other();').includes('functions:default:manageAdminPurchase'));
  assert.ok(firebaseDeployTargets([]).includes('functions:default:interpretAdminChat'));
});

test('las fotos de productos se despliegan sin tocar reglas, pedidos ni pasarelas', () => {
  const previous = 'module.exports = {\n  ...require("./adminChat"),\n};\n';
  const next = previous.replace('};', '  ...require("./adminPhotos"),\n};');
  const files = ['functions/index.js', 'functions/adminPhotos.js', 'functions/lib/adminPhotos.js',
    'functions/test/adminPhotos.test.js', 'functions/package.json', 'functions/package-lock.json'];
  assert.equal(firebaseDeployTargets(files, previous, next), 'functions:default:uploadProductPhoto');
  assert.ok(firebaseDeployTargets([...files, 'functions/paypal.js'], previous, next).includes('paypalCaptureOrder'));
  assert.ok(firebaseDeployTargets([]).includes('functions:default:uploadProductPhoto'));
});

test('la edición de inventario solo publica su función cuando los cambios están aislados', () => {
  const next = before.replace('};', '  ...require("./inventoryEdit"),\n};');
  const files = ['functions/inventoryEdit.js', 'functions/lib/inventoryEdit.js', 'functions/lib/inventoryFields.mjs',
    'functions/test/inventoryEdit.test.js', 'functions/index.js', 'scripts/firebase-deploy-targets.mjs'];
  assert.equal(firebaseDeployTargets(files, before, next), 'functions:default:manageInventoryItem');
  assert.equal(firebaseDeployTargets(['functions/lib/inventoryEdit.js', 'functions/test/inventoryEdit.test.js', 'firestore.rules',
    'functions/test/firestore-payments.emulator.test.js']), 'firestore:rules,functions:default:manageInventoryItem');
  assert.equal(firebaseDeployTargets(['functions/lib/inventoryFields.mjs']), 'functions:default:manageInventoryItem');
  assert.ok(firebaseDeployTargets(files, before, next.replace('orders', 'payments')).includes('functions:default:manageAdminSale'));
  assert.ok(firebaseDeployTargets([...files, 'functions/orders.js'], before, next).includes('functions:default:manageInventoryItem'));
});
