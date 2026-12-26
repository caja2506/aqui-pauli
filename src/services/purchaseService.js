import { collection, doc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';

export const newPurchaseId = () => doc(collection(db, 'admin_purchases')).id;
export const newSupplierId = () => doc(collection(db, 'admin_suppliers')).id;

export async function managePurchase(request) {
  const { data } = await httpsCallable(functions, 'manageAdminPurchase')(request);
  return data;
}

export function purchaseError(error) {
  if (['functions/invalid-argument', 'functions/failed-precondition', 'functions/already-exists',
    'functions/not-found', 'functions/out-of-range'].includes(error.code) || !error.code) return error.message;
  if (['functions/permission-denied', 'functions/unauthenticated', 'permission-denied'].includes(error.code)) {
    return 'Iniciá sesión con tu cuenta administradora para guardar el cambio.';
  }
  return 'No se pudo confirmar el cambio. Revisá la conexión y reintentá en esta misma pantalla.';
}
