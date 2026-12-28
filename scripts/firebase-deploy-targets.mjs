import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Los cambios aislados de sorteo, pedidos o pagos manuales publican únicamente
// sus endpoints y reglas. Los cambios compartidos conservan el alcance general.
const existingFunctions = [
  'tilopayGetConfig', 'tilopayGetQuote', 'tilopayCreatePayment', 'tilopayConfirm', 'tilopayReconcilePayments',
  'createOrderWithReservation', 'deleteOrder', 'manageCashOnDeliveryOrder', 'submitPaymentProof', 'approvePaymentManually',
  'quoteCartDelivery', 'validateDiscountCode', 'generateDiscountBatch', 'releaseOrderDiscount',
  'paypalCreateOrder', 'paypalCaptureOrder', 'paypalGetQuote', 'cleanExpiredReservations',
  'manageAdminSale', 'manageAdminPurchase', 'interpretAdminChat', 'uploadProductPhoto', 'manageInventoryItem',
  'importSupplierCatalog', 'lookupExternalPrice', 'getPricingExchangeRate',
];
const giveawayFiles = new Set([
  'functions/giveaway.js', 'functions/lib/giveawayConfig.json',
  'functions/lib/giveawayCatalog.mjs',
  'functions/lib/catalogPrice.mjs',
  'functions/lib/giveawayPhone.mjs',
  'functions/test/giveaway.test.js', 'functions/test/firestore-giveaway.emulator.test.js',
]);
// orders.js publica estos callables. El trigger de notificaciones conserva su
// exclusión existente hasta configurar Gmail; no requiere desplegar pasarelas.
const orderFiles = new Set([
  'functions/orders.js', 'functions/lib/customerNotes.mjs', 'functions/lib/cashOnDelivery.js',
  // El teléfono CR es compartido por sorteo y contra entrega.
  'functions/lib/giveawayPhone.mjs',
  'functions/test/order-payment-integration.test.js',
  'functions/test/firestore-payments.emulator.test.js',
]);
const manualPaymentFiles = new Set(['functions/payments.js']);

function withoutGiveawayExport(source) {
  return source.replace(/^const giveaway = require\("\.\/giveaway"\);\r?\n/gm, '')
    .replace(/^  \.\.\.giveaway,\r?\n/gm, '');
}

export function firebaseDeployTargets(changedPaths, indexBefore = '', indexAfter = '') {
  const catalogFiles = ['functions/lib/catalogId.mjs', 'functions/lib/metaFeed.js', 'functions/test/metaFeed.test.js'];
  const backendPaths = changedPaths.filter(path => path.startsWith('functions/') || path === 'firestore.rules');
  const inventoryFiles = ['functions/inventoryEdit.js', 'functions/lib/inventoryEdit.js',
    'functions/lib/inventoryFields.mjs', 'functions/test/inventoryEdit.test.js'];
  const withoutInventory = s => s.replace(/^  \.\.\.require\("\.\/inventoryEdit"\),\r?\n/gm, '');
  const isolatedInventory = !changedPaths.includes('functions/index.js')
    || (indexBefore && indexAfter && withoutInventory(indexBefore) === withoutInventory(indexAfter));
  if (isolatedInventory && backendPaths.some(path => inventoryFiles.includes(path))
      && backendPaths.every(path => [...inventoryFiles, 'functions/index.js', 'firestore.rules',
        'functions/test/firestore-payments.emulator.test.js'].includes(path))) {
    return (backendPaths.includes('firestore.rules') ? 'firestore:rules,' : '') + 'functions:default:manageInventoryItem';
  }
  const photoFiles = ['functions/adminPhotos.js', 'functions/lib/adminPhotos.js',
    'functions/lib/checkPhotoStorage.js', 'functions/test/adminPhotos.test.js'];
  const withoutPhotos = s => s.replace(/^  \.\.\.require\("\.\/adminPhotos"\),\r?\n/gm, '');
  const isolatedPhotos = !changedPaths.includes('functions/index.js')
    || (indexBefore && indexAfter && withoutPhotos(indexBefore) === withoutPhotos(indexAfter));
  if (isolatedPhotos && backendPaths.some(path => photoFiles.includes(path))
      && backendPaths.every(path => [...photoFiles, 'functions/index.js', 'functions/package.json',
        'functions/package-lock.json'].includes(path))) {
    return 'functions:default:uploadProductPhoto';
  }
  const chatFiles = ['functions/adminChat.js', 'functions/lib/adminChat.js', 'functions/test/adminChat.test.js'];
  const chatSales = ['functions/lib/adminSales.js', 'functions/test/adminSales.test.js'];
  const withoutChat = s => s.replace(/^  \.\.\.require\("\.\/adminChat"\),\r?\n/gm, '');
  const isolatedChat = !changedPaths.includes('functions/index.js')
    || (indexBefore && indexAfter && withoutChat(indexBefore) === withoutChat(indexAfter));
  if (isolatedChat && backendPaths.some(path => chatFiles.includes(path))
      && backendPaths.every(path => [...chatFiles, ...chatSales, 'firestore.rules', 'functions/index.js',
        'functions/test/firestore-payments.emulator.test.js'].includes(path))) {
    return [backendPaths.includes('firestore.rules') && 'firestore:rules', 'functions:default:interpretAdminChat',
      backendPaths.some(path => chatSales.includes(path)) && 'functions:default:manageAdminSale'].filter(Boolean).join(',');
  }
  const purchaseFiles = ['functions/adminPurchases.js', 'functions/lib/adminPurchases.js',
    'functions/lib/purchaseMath.mjs', 'functions/test/adminPurchases.test.js', 'functions/test/purchaseMath.test.js'];
  const withoutPurchases = s => s.replace(/^  \.\.\.require\("\.\/adminPurchases"\),\r?\n/gm, '');
  const isolatedPurchases = !changedPaths.includes('functions/index.js')
    || (indexBefore && indexAfter && withoutPurchases(indexBefore) === withoutPurchases(indexAfter));
  if (backendPaths.some(p => purchaseFiles.includes(p)) && isolatedPurchases
    && backendPaths.every(p => purchaseFiles.includes(p) || ['firestore.rules', 'functions/index.js',
      'functions/test/firestore-payments.emulator.test.js'].includes(p))) {
    return 'firestore:rules,functions:default:manageAdminPurchase';
  }
  const salesFiles = ['functions/adminSales.js', 'functions/lib/adminSales.js', 'functions/test/adminSales.test.js'];
  const withoutSalesExport = source => source.replace(/^  \.\.\.require\("\.\/adminSales"\),\r?\n/gm, '');
  const isolatedSalesIndex = !changedPaths.includes('functions/index.js')
    || (indexBefore && indexAfter && withoutSalesExport(indexBefore) === withoutSalesExport(indexAfter));
  if (backendPaths.some(path => salesFiles.includes(path)) && isolatedSalesIndex
    && backendPaths.every(path => salesFiles.includes(path) || ['firestore.rules', 'functions/index.js',
      'functions/test/firestore-payments.emulator.test.js'].includes(path))) {
    return 'firestore:rules,functions:default:manageAdminSale';
  }
  const pricingFiles = ['functions/adminPricing.js', 'functions/lib/supplierPricing.js', 'functions/lib/externalPriceReferences.json', 'functions/test/supplierPricing.test.js'];
  const withoutPricingExport = source => source.replace(/^  \.\.\.require\("\.\/adminPricing"\),\r?\n/gm, '');
  const isolatedPricingIndex = !changedPaths.includes('functions/index.js')
    || (indexBefore && indexAfter && withoutPricingExport(indexBefore) === withoutPricingExport(indexAfter));
  if (backendPaths.some(path => pricingFiles.includes(path)) && isolatedPricingIndex
    && backendPaths.every(path => pricingFiles.includes(path) || ['firestore.rules', 'functions/index.js'].includes(path))) {
    return 'firestore:rules,functions:default:importSupplierCatalog,functions:default:lookupExternalPrice,functions:default:getPricingExchangeRate';
  }
  // Las reglas aisladas no requieren volver a publicar pasarelas ni pedidos.
  if (backendPaths.length && backendPaths.every(path => path === 'firestore.rules')) {
    return 'firestore:rules';
  }
  if (backendPaths.length && backendPaths.every(path => catalogFiles.includes(path))) {
    return 'functions:default:syncCatalogBatch';
  }
  const hasCatalogChanges = backendPaths.some(path => catalogFiles.includes(path));
  const hasGiveawayChanges = changedPaths.some((path) => giveawayFiles.has(path));
  const hasOrderChanges = changedPaths.some((path) => orderFiles.has(path));
  const hasManualPaymentChanges = changedPaths.some((path) => manualPaymentFiles.has(path));
  const otherFunctionsChanged = changedPaths.some((path) => path.startsWith('functions/')
    && path !== 'functions/index.js' && !giveawayFiles.has(path) && !orderFiles.has(path) && !manualPaymentFiles.has(path));
  const indexChanged = changedPaths.includes('functions/index.js')
    && (!indexBefore || !indexAfter || withoutGiveawayExport(indexBefore) !== withoutGiveawayExport(indexAfter));
  const names = (hasGiveawayChanges || hasOrderChanges || hasManualPaymentChanges) && !otherFunctionsChanged && !indexChanged
    ? [...(hasOrderChanges ? ['createOrderWithReservation', 'deleteOrder', 'manageCashOnDeliveryOrder'] : []),
      ...(hasManualPaymentChanges ? ['submitPaymentProof', 'approvePaymentManually'] : []),
      ...(hasGiveawayChanges ? ['enterGiveaway'] : [])]
    : [...existingFunctions, 'enterGiveaway'];
  if (hasCatalogChanges) names.push('syncCatalogBatch');
  return ['firestore:rules', ...names.map((name) => `functions:default:${name}`)].join(',');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let targets;
  try {
    const before = process.env.DEPLOY_BEFORE;
    const head = process.env.DEPLOY_HEAD;
    if (!/^[a-f0-9]{40}$/.test(before || '') || !/^[a-f0-9]{40}$/.test(head || '')) {
      throw new Error('Missing revision');
    }
    const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const paths = git(['diff', '--name-only', before, head]).trim().split('\n');
    const changedIndex = paths.includes('functions/index.js');
    targets = firebaseDeployTargets(paths,
      changedIndex ? git(['show', `${before}:functions/index.js`]) : '',
      changedIndex ? git(['show', `${head}:functions/index.js`]) : '');
  } catch {
    // Un historial parcial nunca omite una actualización de funciones existente.
    targets = firebaseDeployTargets([]);
  }
  process.stdout.write(`targets=${targets}\n`);
}
