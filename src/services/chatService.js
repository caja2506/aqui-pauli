import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../firebase';
import { askStore } from './assistantClient';
import { costaRicaDate } from '../utils/sales';

export const chatTools = { inventory: 'consultar_inventario', sales: 'resumen_ventas', purchases: 'resumen_compras' };

export async function interpret(messages) {
  const session = auth.currentUser;
  if (!session || session.isAnonymous) throw new Error('Iniciá sesión con una cuenta administradora.');
  const { data } = await httpsCallable(functions, 'interpretAdminChat', { timeout: 45000 })({ messages });
  if (auth.currentUser !== session) throw new Error('La sesión cambió. Volvé a ingresar al asistente.');
  const { plan } = data || {};
  const match = ['sale', 'purchase', 'adjust'].includes(plan?.intent);
  if (!plan || (!match && !['draft','clarify'].includes(plan.intent) && !Object.hasOwn(chatTools, plan.intent))
      || (match && (!Array.isArray(plan.items) || !plan.items.length || plan.items.length > 12
        || plan.items.some(item => !item?.query || item.productId || item.variantId)))
      || (plan.intent === 'adjust' && (plan.items.length !== 1 || !['set', 'add', 'remove'].includes(plan.adjustment)))) {
    throw new Error('No pude preparar esos datos. Probá con una operación por mensaje.');
  }
  return data;
}

export async function consultStore(plan) {
  const args = {};
  if (plan.intent === 'inventory') {
    if (plan.query) args.search = plan.query;
    if (plan.subcategory) args.subcategory = plan.subcategory;
    if (plan.maxFree != null) args.maxFree = plan.maxFree;
  } else args.month = plan.month || costaRicaDate().slice(0, 7);
  return askStore(chatTools[plan.intent], args);
}

export function chatError(error) {
  switch (error.code) {
    case 'functions/permission-denied':
    case 'functions/unauthenticated':
      return 'Necesitás una sesión administradora activa.';
    case 'functions/failed-precondition':
      if (error.details?.reason === 'service-disabled') return 'Falta habilitar Vertex AI en la configuración de Aquipauli. Podés continuar con los formularios.';
      if (error.details?.reason === 'access') return 'Falta el permiso de Gemini en el servidor. Podés continuar con los formularios.';
      return 'Gemini no está disponible en esta configuración.';
    case 'functions/invalid-argument':
      return 'Intentá con un mensaje corto y sin contraseñas, datos bancarios ni credenciales.';
    case 'functions/data-loss':
      return 'No pude interpretar la solicitud. Intentá con una operación a la vez.';
    case 'functions/resource-exhausted':
      return 'Se alcanzó el límite de consultas. Esperá un minuto o continuá con los formularios si ya se agotó el cupo del día.';
    default:
      return 'No se pudo completar la consulta. Revisá tu conexión y la sesión, o usá los formularios del administrador.';
  }
}
