import { collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import { saleLineKey } from '../utils/sales';

export function newSaleId() {
  return doc(collection(db, 'admin_sales')).id;
}

export async function manageSale(request) {
  const { data } = await httpsCallable(functions, 'manageAdminSale')(request);
  return data;
}

// No poner costos en products, orders ni en el historial visible al cliente.
// Detectar cambios de otro administrador mientras está abierto el formulario.
export async function saveSaleCosts(row, unitCosts, uid, previous) {
  if (row.items.length !== unitCosts.length || !unitCosts.length || unitCosts.some(n =>
    n !== null && (!Number.isSafeInteger(n) || n < 0 || n > 1_000_000_000))) {
    throw new Error('Revisá los costos unitarios.');
  }
  const ref = doc(db, 'admin_sale_costs', row.key);
  await runTransaction(db, async tx => {
    const latest = (await tx.get(ref)).data();
    if (JSON.stringify(latest?.unitCosts) !== JSON.stringify(previous?.unitCosts)
        || JSON.stringify(latest?.lineKeys) !== JSON.stringify(previous?.lineKeys)) {
      throw new Error('Otra persona modificó estos costos. Cerrá la ventana y revisalos.');
    }
    if (row.channel !== 'web') {
      const original = (await tx.get(doc(db, 'admin_sales', row.id))).data();
      if (original?.status !== 'completed') throw new Error('Esta venta ya no está vigente.');
    }
    tx.set(ref, { lineKeys: row.items.map(saleLineKey), unitCosts, updatedBy: uid, updatedAt: serverTimestamp() });
  });
}

export function saleError(error) {
  if (['functions/invalid-argument', 'functions/failed-precondition', 'functions/already-exists',
    'functions/not-found', 'functions/out-of-range'].includes(error.code) || !error.code) return error.message;
  if (error.code === 'functions/permission-denied' || error.code === 'permission-denied') {
    return 'Necesitás una cuenta administradora para realizar esta acción.';
  }
  return 'No se confirmó el cambio. Revisá tu conexión y reintentá desde esta misma pantalla.';
}
