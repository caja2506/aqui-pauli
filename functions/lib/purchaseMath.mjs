// El formulario y la función de recepción comparten el mismo cálculo en céntimos.
// El largo elimina ambigüedades incluso si los identificadores contienen guiones.
export const costId = (productId, variantId) => productId.length + '-' + productId + variantId;

function decimal(value, places, max, message, zero = false) {
  const raw = String(value).trim();
  if (!['number', 'string'].includes(typeof value) || raw.length > 22 ||
      !/^\d+(?:\.\d+)?$/.test(raw) || Number(raw) > max) throw new Error(message);
  const [whole, fraction = ''] = raw.split('.');
  if (fraction.length > places) throw new Error(message);
  const scaled = BigInt(whole + fraction.padEnd(places, '0'));
  if (!zero && scaled === 0n) throw new Error(message);
  return scaled;
}

const rounded = (a, b) => (a + b / 2n) / b;
const asCRC = cents => Number(cents) / 100;

export function averageCost(before, oldCostCRC, quantity, lineTotalCRC) {
  if (!Number.isSafeInteger(before) || before < 0 || !Number.isSafeInteger(quantity) || quantity < 1 ||
      !Number.isSafeInteger(before + quantity)) throw new Error('Revisá las cantidades de inventario.');
  const opening = before ? decimal(oldCostCRC, 4, 1e9, 'Indicá el costo unitario de las existencias anteriores.') : 0n;
  const incoming = decimal(lineTotalCRC, 2, 1e13, 'Revisá el costo de la línea.');
  return Number(rounded(BigInt(before) * opening + incoming * 100n, BigInt(before + quantity))) / 10000;
}

function charge(value) {
  if (!value || !['CRC', 'USD'].includes(value.currency) ||
      Object.keys(value).some(k => !['amount', 'currency'].includes(k))) {
    throw new Error('Revisá la moneda y el monto de cada gasto.');
  }
  const cents = decimal(value.amount, 2, 1e9, 'Revisá el flete y los otros gastos.', true);
  return { currency: value.currency, cents };
}

function expenseDetails(charges, expensesCRC, currency, exchangeRate) {
  // Las versiones anteriores enviaban solo un monto en colones. Conservar la
  // misma huella en sus reintentos y no aceptar un segundo total del cliente.
  const detailed = charges !== undefined;
  if (detailed && (expensesCRC !== undefined || !charges || typeof charges !== 'object' ||
      Object.keys(charges).some(k => !['freight', 'other'].includes(k)))) {
    throw new Error('Revisá el desglose de los gastos.');
  }
  const parts = detailed ? [charge(charges.freight), charge(charges.other)] : [];
  const needRate = currency === 'USD' || parts.some(c => c.currency === 'USD' && c.cents > 0n);
  const rate = needRate ? decimal(exchangeRate, 4, 100000, 'Revisá el tipo de cambio en colones por dólar.') : 10000n;
  if (!detailed) return { rate, expenses: decimal(expensesCRC === undefined ? 0 : expensesCRC, 2, 1e9, 'Revisá los gastos en colones.', true) };
  let expenses = 0n;
  const [freight, other] = parts.map(({ currency, cents }) => {
    const local = currency === 'USD' ? rounded(cents * rate, 10000n) : cents;
    if (cents && !local) throw new Error('Revisá el tipo de cambio de los gastos.');
    expenses += local;
    return { amount: asCRC(cents), currency, amountCRC: asCRC(local) };
  });
  if (expenses > 100000000000n) throw new Error('Revisá el importe total de los gastos.');
  return { rate, expenses, breakdown: { freight, other } };
}

export function calculatePurchase({ currency = 'CRC', exchangeRate, expensesCRC, charges, items }) {
  if (!['CRC', 'USD'].includes(currency)) throw new Error('Elegí colones o dólares.');
  const { rate, expenses, breakdown } = expenseDetails(charges, expensesCRC, currency, exchangeRate);
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) throw new Error('Agregá de 1 a 50 variantes.');
  let sum = 0n;
  const lines = items.map(item => {
    const quantity = Number(item?.quantity);
    if (!['string', 'number'].includes(typeof item?.quantity) || !/^\d+$/.test(String(item.quantity)) ||
        quantity < 1 || quantity > 9999) throw new Error('Ingresá cantidades enteras entre 1 y 9999.');
    const cost = decimal(item.unitCost, 2, 1e9, 'Indicá un costo unitario positivo con hasta dos decimales.');
    const value = cost * BigInt(quantity);
    sum += value;
    return { quantity, unitCost: asCRC(cost), value };
  });
  const subtotal = currency === 'USD' ? rounded(sum * rate, 10000n) : sum;
  const total = subtotal + expenses;
  if (subtotal < 1n || total > 1000000000000000n) throw new Error('Revisá el importe total de la compra.');

  // Repartir el total puesto en bodega por valor de compra. Los céntimos que
  // sobran van a las mayores fracciones. La suma de líneas coincide con el recibo.
  const allocation = lines.map(l => total * l.value / sum);
  const extra = Number(total - allocation.reduce((n, v) => n + v, 0n));
  const order = lines.map((l, i) => ({ i, remainder: total * l.value % sum }))
    .sort((a, b) => Number(b.remainder - a.remainder));
  for (let i = 0; i < extra; i++) allocation[order[i].i]++;
  return {
    currency, exchangeRate: Number(rate) / 10000, expensesCRC: asCRC(expenses),
    ...(breakdown ? { charges: breakdown } : {}),
    subtotalCRC: asCRC(subtotal), totalCRC: asCRC(total),
    items: lines.map(({ quantity, unitCost }, i) => {
      const lineTotalCRC = asCRC(allocation[i]);
      const unitCostCRC = averageCost(0, null, quantity, lineTotalCRC);
      if (unitCostCRC < 0.01 || unitCostCRC > 1e9) throw new Error('Revisá el costo unitario final en colones.');
      return { quantity, unitCost, lineTotalCRC, unitCostCRC };
    }),
  };
}
