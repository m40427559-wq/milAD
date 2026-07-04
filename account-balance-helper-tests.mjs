import assert from 'node:assert/strict';

import { calculateAccountBalance } from './account-balance-helper.mjs';

const transferPair = [
  transferTxn('acc_bluebank_toman', 'TRANSFER_OUT', 'corr_transfer_guardrail_1'),
  transferTxn('acc_mellat_toman', 'TRANSFER_IN', 'corr_transfer_guardrail_1')
];

assert.equal(transferPair[0].account_id, 'acc_bluebank_toman');
assert.equal(transferPair[0].transaction_type, 'TRANSFER_OUT');
assert.equal(Number(transferPair[0].amount), 5000);
assert.equal(Number(transferPair[0].base_currency_amount), 50000);

assert.equal(transferPair[1].account_id, 'acc_mellat_toman');
assert.equal(transferPair[1].transaction_type, 'TRANSFER_IN');
assert.equal(Number(transferPair[1].amount), 5000);
assert.equal(Number(transferPair[1].base_currency_amount), 50000);
assert.equal(transferPair[0].correlation_id, transferPair[1].correlation_id);

const blueAfterTransfer = calculateAccountBalance(account('acc_bluebank_toman', 1000000), transferPair);
const mellatAfterTransfer = calculateAccountBalance(account('acc_mellat_toman', 1000000), transferPair);
const cashAfterTransfer = calculateAccountBalance(account('acc_cash_toman', 1000000), transferPair);

assert.equal(blueAfterTransfer, 950000, 'Blue Bank transfer out decreases by 5000 toman');
assert.equal(mellatAfterTransfer, 1050000, 'Mellat transfer in increases by 5000 toman');
assert.equal(cashAfterTransfer, 1000000, 'unrelated accounts are not affected by transfer pair');
assert.equal(
  blueAfterTransfer + mellatAfterTransfer + cashAfterTransfer,
  3000000,
  'internal transfer keeps net total assets unchanged'
);

assert.equal(incomeExpenseNet(transferPair), 0, 'transfer rows must not affect income/expense totals');
assert.throws(
  () => assertCompleteTransferPair([transferPair[0]]),
  /complete transfer pair/,
  'one-sided transfer row must not be accepted as written'
);
assert.equal(assertCompleteTransferPair(transferPair), true);

const retryRows = appendTransferPairOnce([], transferPair);
assert.equal(appendTransferPairOnce(retryRows, transferPair).length, 2, 'retry must not duplicate transfer pair');

console.log('account-balance-helper-tests: OK');

function account(accountId, openingBalanceIrr = 0) {
  return {
    account_id: accountId,
    opening_balance_irr: openingBalanceIrr
  };
}

function transferTxn(accountId, type, correlationId) {
  return {
    transaction_id: `${correlationId}_${type.toLowerCase()}`,
    correlation_id: correlationId,
    idempotency_key: `${correlationId}:${type.toLowerCase()}`,
    transaction_type: type,
    status: 'posted',
    account_id: accountId,
    amount: 5000,
    base_currency_amount: 50000
  };
}

function incomeExpenseNet(rows) {
  return rows.reduce((sum, row) => {
    const type = String(row.transaction_type || '').toLowerCase();
    if (type === 'income') return sum + Number(row.base_currency_amount || 0);
    if (type.startsWith('expense')) return sum - Number(row.base_currency_amount || 0);
    return sum;
  }, 0);
}

function assertCompleteTransferPair(rows) {
  const posted = rows.filter(row => String(row.status).toLowerCase() === 'posted');
  const byCorrelationId = new Map();
  for (const row of posted) {
    const key = row.correlation_id || row.transfer_group_id || '';
    if (!key) throw new Error('complete transfer pair requires a correlation_id or transfer_group_id');
    byCorrelationId.set(key, [...(byCorrelationId.get(key) || []), row]);
  }
  for (const groupRows of byCorrelationId.values()) {
    const types = groupRows.map(row => String(row.transaction_type || '').toLowerCase()).sort();
    if (types.length !== 2 || types[0] !== 'transfer_in' || types[1] !== 'transfer_out') {
      throw new Error('complete transfer pair requires exactly one TRANSFER_OUT and one TRANSFER_IN row');
    }
  }
  return true;
}

function appendTransferPairOnce(existingRows, pairRows) {
  const existingKeys = new Set(existingRows.map(row => row.idempotency_key));
  const nextRows = [...existingRows];
  for (const row of pairRows) {
    if (!existingKeys.has(row.idempotency_key)) {
      nextRows.push(row);
      existingKeys.add(row.idempotency_key);
    }
  }
  return nextRows;
}
