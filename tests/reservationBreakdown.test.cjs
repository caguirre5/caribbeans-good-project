const test = require('node:test');
const assert = require('node:assert/strict');
const { reservationBreakdown } = require('../src/utils/reservationBreakdown.ts');

const reservation = { inventoryItemId: 'coffee', sourceType: 'contract', sourceId: 'a', bagsReserved: 6, bagKg: 24 };
const line = { inventoryItemId: 'coffee', bags: 6, remainingBags: 4, bagKg: 24 };
const contracts = new Map([['a', { status: 'active', details: { selections: [line] } }]]);

test('partial delivery and duplicate records cannot exceed remaining bags', () => {
  const data = reservationBreakdown('coffee', 6, [reservation, { ...reservation, selectionIndex: 0 }], contracts);
  assert.equal(data.identified, 4);
  assert.equal(data.rows[0].kg, 96);
  assert.equal(data.difference, 2);
});

test('unavailable and cancelled contracts remain visible but unmatched', () => {
  const data = reservationBreakdown('coffee', 6, [reservation, { ...reservation, sourceId: 'b' },
    { ...reservation, status: 'released' }], new Map([['a', { status: 'cancelled', selections: [line] }]]));
  assert.equal(data.rows.length, 2);
  assert.equal(data.difference, 6);
});

test('multiple contracts, wrong bag sizes and excess reservations', () => {
  const records = [reservation, { ...reservation, sourceId: 'b', bagsReserved: 2 }, { ...reservation, bagKg: 12 }];
  const data = reservationBreakdown('coffee', 5, records, new Map([...contracts, ['b', { status: 'active', selections: [line] }]]));
  assert.equal(data.difference, -1);
  assert.deepEqual(data.rows.map(row => row.bags), [4, 2, 0]);
});
