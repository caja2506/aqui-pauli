const test = require('node:test');
const assert = require('node:assert/strict');
const { calculatePurchase, averageCost, costId } = require('../lib/purchaseMath.mjs');
const items = [{ quantity: 2, unitCost: 5 }, { quantity: 3, unitCost: 10 }];

test('convierte la compra a colones y distribuye flete según valor de línea', () => {
  const p = calculatePurchase({ currency: 'USD', exchangeRate: 501.75, expensesCRC: 4000, items });
  assert.equal(p.totalCRC, 24070);
  assert.equal(p.subtotalCRC, 20070);
  assert.deepEqual(p.items.map(l => l.lineTotalCRC), [6017.5, 18052.5]);
  assert.equal(p.items[0].unitCostCRC, 3008.75);
});

test('el residuo de prorrateo no duplica un céntimo y el promedio pondera existencias', () => {
  const p = calculatePurchase({ items: Array(3).fill({ quantity: 1, unitCost: 1 }), expensesCRC: 1 });
  assert.deepEqual(p.items.map(l => l.lineTotalCRC), [1.34, 1.33, 1.33]);
  assert.equal(averageCost(4, 6000, 2, 15000), 6500);
  assert.equal(averageCost(0, null, 3, 10), 3.3333);
  assert.throws(() => averageCost(3, null, 1, 200));
  assert.notEqual(costId('a-', 'b'), costId('a', '-b'));
});

test('no acepta montos vacíos, cantidades fraccionarias ni dólares sin tipo de cambio', () => {
  for (const patch of [{currency:'EUR'},{currency:'USD'},{expensesCRC:-2},{items:[]},
    ...[0, -10, true, '', '10.001', Infinity, 1e15].map(unitCost => ({ items: [{quantity:1, unitCost}] })),
    { items:[{quantity:1.25, unitCost: 3}] }]) {
    assert.throws(() => calculatePurchase({items, ...patch}));
  }
});
