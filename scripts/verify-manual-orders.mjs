// Comprobación de solo lectura. No imprimir importes, identificadores ni datos de clientes.
import { createRequire } from 'node:module';
import { orderList, manualStatus } from '../src/utils/manualOrders.js';
import { salesForMonth, summarizeSales } from '../src/utils/sales.js';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const admin = require('firebase-admin');

async function verify(db) {
  const read = async collection => {
    const snap = await db.collection(collection).get();
    return snap.docs.map(doc => ({ ...doc.data(), id: doc.id }));
  };
  const [sales, orders, costs] = await Promise.all(['admin_sales', 'orders', 'admin_sale_costs'].map(read));
  const manual = orderList(orders, sales).filter(row => row.manual);
  const keys = new Set(manual.map(row => row.key));
  const completed = sales.filter(sale => sale.status === 'completed' && !sale.archivedAsTest);
  const months = new Set(completed.map(s => s.date.slice(0, 7)));
  let verified = 0;
  for (const month of months) {
    const expected = completed.filter(s => s.date.startsWith(month));
    const report = salesForMonth({ sales, costs, orders, month });
    const rows = report.filter(row => row.channel !== 'web');
    const totals = summarizeSales(rows);
    if (rows.some(row => !keys.has(row.key)) || totals.count !== expected.length ||
        totals.total !== expected.reduce((n, s) => n + s.total, 0) ||
        totals.quantity !== expected.reduce((n, s) => n + s.items.reduce((q, i) => q + i.quantity, 0), 0)) {
      throw new Error('Report mismatch');
    }
    verified += totals.count;
  }
  console.log('Order check', JSON.stringify({ original: sales.length, shown: manual.length, completed: completed.length,
    verified, linked: manual.filter(row => row.record.contactId).length,
    cancelled: sales.filter(s => manualStatus(s) === 'cancelado').length, months: months.size }));
  if (manual.length !== keys.size || manual.length !== sales.filter(s => !s.archivedAsTest).length ||
      verified !== completed.length) throw new Error('Count mismatch');
}

async function main() {
  const key = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (key.project_id !== 'aqui-pauli' || key.type !== 'service_account') throw new Error('Project mismatch');
  const app = admin.initializeApp({ projectId: key.project_id, credential: admin.credential.cert(key) });
  try { await verify(app.firestore()); } finally { await app.delete(); }
}

main().catch(error => {
  console.error('Order check failed', ['Report mismatch', 'Count mismatch', 'Project mismatch'].includes(error.message)
    ? error.message : Number.isSafeInteger(error.code) ? error.code : 'incomplete');
  process.exitCode = 1;
});
