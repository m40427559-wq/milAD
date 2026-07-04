import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const modulePrefix = existsSync(new URL('./telegram-assistant/accountingCore.js', import.meta.url))
  ? './telegram-assistant/'
  : './';
const { createMemoryAccountingCore } = await import(`${modulePrefix}accountingCore.js`);
const { ingestReceiptEvidence, requiresManualVerification } = await import(`${modulePrefix}receiptWorkflow.js`);
const { ACCOUNTING_CORE_SHEETS: S } = await import(`${modulePrefix}accountingConfig.js`);

const core = createMemoryAccountingCore();
await core.initializeReferenceData('admin');

const purchase = await core.recordPurchase({
  supplierName: 'Ahmad',
  entityType: 'farmer',
  productName: 'tomato',
  quantity: 20,
  unit: 'ton',
  unitPrice: 15000,
  currencyId: 'TOMAN',
  createdBy: 'admin'
});

assert.equal(Number(purchase.lot.purchased_quantity), 20000);
assert.equal(Number(purchase.lot.remaining_quantity), 20000);

const saleReza = await core.recordSale({
  customerName: 'Reza',
  productName: 'tomato',
  quantity: 10,
  unit: 'ton',
  unitPrice: 19000,
  currencyId: 'TOMAN',
  createdBy: 'admin'
});

assert.equal(saleReza.matches.length, 1);

const saleAli = await core.recordSale({
  customerName: 'Ali',
  productName: 'tomato',
  quantity: 5,
  unit: 'ton',
  unitPrice: 20000,
  currencyId: 'TOMAN',
  createdBy: 'admin'
});

assert.equal(saleAli.matches.length, 1);

let inventory = await core.getInventoryByProductName('tomato');
assert.equal(inventory.purchased_quantity, 20000);
assert.equal(inventory.sold_quantity, 15000);
assert.equal(inventory.remaining_quantity, 5000);

await core.recordInventoryLoss({
  productName: 'tomato',
  quantity: 300,
  unit: 'kg',
  movementType: 'spoilage',
  reason: 'spoilage test',
  createdBy: 'admin'
});

inventory = await core.getInventoryByProductName('tomato');
assert.equal(inventory.spoilage_quantity, 300);
assert.equal(inventory.remaining_quantity, 4700);

await core.recordCustomerReturn({
  customerName: 'Ali',
  productName: 'tomato',
  quantity: 200,
  unit: 'kg',
  reason: 'customer return test',
  createdBy: 'admin'
});

inventory = await core.getInventoryByProductName('tomato');
assert.equal(inventory.returned_quantity, 200);
assert.equal(inventory.remaining_quantity, 4900);
assert.equal(inventory.sold_quantity, 14800);

const profit = await core.getProductProfit('tomato');
assert.equal(profit.actual_sold_quantity, 14800);
assert.equal(Math.round(profit.sale_revenue_irr), 2860000000);
assert.equal(Math.round(profit.cost_irr), 2220000000);
assert.equal(Math.round(profit.gross_profit_irr), 640000000);

const advance = await core.recordAdvancePayment({
  entityName: 'Ahmad',
  entityType: 'farmer',
  amount: 50000000,
  currencyId: 'TOMAN',
  purpose: 'tomato advance',
  createdBy: 'admin'
});

assert.equal(advance.advance.allocation_status, 'open');

const allocations = await core.allocateAdvanceFIFO({
  purchaseTransactionId: purchase.transaction.transaction_id,
  amount: 50000000,
  createdBy: 'admin'
});

assert.equal(allocations.length, 1);
assert.equal(allocations[0].advance_id, advance.advance.advance_id);

const rezaPurchase = await core.recordPurchase({
  supplierName: 'Reza',
  entityType: 'supplier',
  productName: 'cucumber',
  quantity: 1,
  unit: 'ton',
  unitPrice: 10000,
  currencyId: 'TOMAN',
  createdBy: 'admin'
});

await assert.rejects(
  () => core.allocateAdvanceFIFO({
    purchaseTransactionId: rezaPurchase.transaction.transaction_id,
    amount: 1,
    createdBy: 'admin'
  }),
  /Open advances are not enough|cross-entity/
);

await assert.rejects(
  () => core.recordSale({
    customerName: 'Reza',
    productName: 'tomato',
    quantity: 100,
    unit: 'ton',
    unitPrice: 19000,
    currencyId: 'TOMAN',
    createdBy: 'admin'
  }),
  /Insufficient inventory/
);

const duplicatePurchase = await core.recordPurchase({
  supplierName: 'Ahmad',
  entityType: 'farmer',
  productName: 'tomato',
  quantity: 20,
  unit: 'ton',
  unitPrice: 15000,
  currencyId: 'TOMAN',
  idempotencyKey: purchase.transaction.idempotency_key,
  createdBy: 'admin'
});

assert.equal(duplicatePurchase.transaction_id, purchase.transaction.transaction_id);

assert.equal(requiresManualVerification({
  amount: 0.99,
  transaction_date: 0.88,
  tracking_number: 0.94
}), true);

const receiptOne = await ingestReceiptEvidence(core, {
  imageSha256: 'hash-1',
  ocrRawText: 'receipt text',
  parsedFields: {
    amount: '1000000',
    currency_id: 'TOMAN',
    transaction_date: '2026-06-07',
    transaction_time: '14:30:00',
    tracking_number: 'TRK1',
    reference_number: 'REF1',
    bank_name: 'Mellat'
  },
  fieldConfidence: {
    amount: 0.99,
    transaction_date: 0.95,
    tracking_number: 0.96
  },
  createdBy: 'admin'
});

assert.equal(receiptOne.receipt.duplicate_status, 'unique');

const receiptTwo = await ingestReceiptEvidence(core, {
  imageSha256: 'hash-2',
  ocrRawText: 'receipt text 2',
  parsedFields: {
    amount: '1000000',
    currency_id: 'TOMAN',
    transaction_date: '2026-06-07',
    tracking_number: 'TRK1',
    reference_number: 'REF2'
  },
  fieldConfidence: {
    amount: 0.99,
    transaction_date: 0.95,
    tracking_number: 0.96
  },
  createdBy: 'admin'
});

assert.equal(receiptTwo.receipt.duplicate_status, 'duplicate');

const ledgerBatches = await core.repo.list(S.LEDGER_BATCHES);
for (const batch of ledgerBatches) {
  assert.equal(Math.round(Number(batch.debit_total_irr)), Math.round(Number(batch.credit_total_irr)));
}

const auditEvents = await core.repo.list(S.AUDIT_EVENTS);
assert.ok(auditEvents.length > 0);
assert.ok(auditEvents.every(event => event.correlation_id));

console.log(JSON.stringify({
  ok: true,
  inventory,
  profit,
  ledger_batches: ledgerBatches.length,
  audit_events: auditEvents.length
}, null, 2));
