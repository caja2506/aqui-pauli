// Una prueba conocida y un intento real sin confirmar tienen tratamiento distinto.
// Si cambia el pago o surge evidencia nueva, el intento vuelve a la lista de trabajo.
export function isArchivedOrder(order) {
  if (order.archivedAsTest === true) return true;
  if (order.archivedPendingReview !== true) return false;
  const { tilopay } = order;
  return order.paymentMethod === 'tilopay' && order.status === 'revision_manual'
    && order.paymentStatus === 'verificando' && !order.paymentTransactionId && !(order.paymentAmount > 0)
    && !order.fulfillment && !tilopay?.paidAttemptKey && !tilopay?.reconciliationNeedsReview
    && !tilopay?.duplicatePaymentNeedsReview && !tilopay?.legacyNeedsReview
    && !['approved', 'pending_capture', 'mismatch'].includes(tilopay?.status)
    && Object.values(tilopay?.attemptsById || {}).every(attempt => attempt && !attempt.financialEvidence
      && !attempt.idTilopay && !attempt.lastObservedTransactionId && !attempt.reconciliationNeedsReview
      && !['approved', 'pending_capture', 'mismatch'].includes(attempt.status));
}
