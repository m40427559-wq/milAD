import assert from 'node:assert/strict';

import {
  ACCOUNTS_HEADERS,
  TARGET_SHEETS,
  TEST_ACCOUNTS,
  TEST_TRANSACTIONS,
  TRANSACTIONS_HEADERS,
  allowedTarget,
  rowFromObject,
  upsertRows,
} from './setup-balance-test-data.mjs';

const REQUIRED_ACCOUNT_HEADERS = [
  'account_id',
  'account_name',
  'account_type',
  'currency_id',
  'opening_balance_irr',
  'is_active',
];

const REQUIRED_TRANSACTION_HEADERS = [
  'transaction_id',
  'transaction_type',
  'status',
  'account_id',
  'amount',
  'base_currency_amount',
  'category',
  'description',
];

const FORBIDDEN_SHEETS = [
  'Reminders',
  'Logs',
  'AuditTrail',
  'AccountingEntries',
  'Ledger',
  'TransactionLines',
];

function countRowsByKey(rows, headers, keyField, keyValue) {
  const keyIndex = headers.indexOf(keyField);
  return rows.filter((row) => row[keyIndex] === keyValue).length;
}

for (const header of REQUIRED_ACCOUNT_HEADERS) {
  assert.ok(ACCOUNTS_HEADERS.includes(header), `Accounts headers include ${header}`);
}

for (const header of REQUIRED_TRANSACTION_HEADERS) {
  assert.ok(TRANSACTIONS_HEADERS.includes(header), `Transactions headers include ${header}`);
}

assert.deepEqual(TARGET_SHEETS, ['Accounts', 'Transactions']);
assert.equal(allowedTarget('Accounts'), true);
assert.equal(allowedTarget('Transactions'), true);

for (const sheetName of FORBIDDEN_SHEETS) {
  assert.equal(allowedTarget(sheetName), false, `${sheetName} is not targeted`);
}

const mellatRow = rowFromObject(ACCOUNTS_HEADERS, TEST_ACCOUNTS[0]);
assert.equal(mellatRow[ACCOUNTS_HEADERS.indexOf('account_id')], 'acc_mellat_toman');
assert.equal(mellatRow[ACCOUNTS_HEADERS.indexOf('account_name')], 'کارت ملت');
assert.equal(mellatRow[ACCOUNTS_HEADERS.indexOf('opening_balance_irr')], '10000000');

const existingAccountRows = [
  ACCOUNTS_HEADERS,
  rowFromObject(ACCOUNTS_HEADERS, {
    account_id: 'acc_mellat_toman',
    account_name: 'old value',
    is_active: 'FALSE',
  }),
];

const accountUpsert = upsertRows(
  existingAccountRows,
  ACCOUNTS_HEADERS,
  TEST_ACCOUNTS,
  'account_id',
);

assert.equal(accountUpsert.updates.length, 1);
assert.equal(accountUpsert.updates[0].rowNumber, 2);
assert.equal(accountUpsert.appends.length, 1);
assert.equal(
  countRowsByKey(accountUpsert.rows, ACCOUNTS_HEADERS, 'account_id', 'acc_mellat_toman'),
  1,
);
assert.equal(
  countRowsByKey(accountUpsert.rows, ACCOUNTS_HEADERS, 'account_id', 'acc_cash_toman'),
  1,
);
assert.equal(
  accountUpsert.rows[1][ACCOUNTS_HEADERS.indexOf('account_name')],
  'کارت ملت',
);

const existingTransactionRows = [
  TRANSACTIONS_HEADERS,
  rowFromObject(TRANSACTIONS_HEADERS, {
    transaction_id: 'txn_test_001',
    transaction_type: 'EXPENSE_PERSONAL',
    status: 'draft',
    account_id: 'old_account',
  }),
];

const transactionUpsert = upsertRows(
  existingTransactionRows,
  TRANSACTIONS_HEADERS,
  TEST_TRANSACTIONS,
  'transaction_id',
);

assert.equal(transactionUpsert.updates.length, 1);
assert.equal(transactionUpsert.updates[0].rowNumber, 2);
assert.equal(transactionUpsert.appends.length, 2);
assert.equal(
  countRowsByKey(transactionUpsert.rows, TRANSACTIONS_HEADERS, 'transaction_id', 'txn_test_001'),
  1,
);
assert.equal(
  countRowsByKey(transactionUpsert.rows, TRANSACTIONS_HEADERS, 'transaction_id', 'txn_test_002'),
  1,
);
assert.equal(
  countRowsByKey(transactionUpsert.rows, TRANSACTIONS_HEADERS, 'transaction_id', 'txn_test_003'),
  1,
);
assert.equal(
  transactionUpsert.rows[1][TRANSACTIONS_HEADERS.indexOf('status')],
  'posted',
);

console.log(JSON.stringify({
  ok: true,
  checkedSheets: TARGET_SHEETS,
  accountRows: TEST_ACCOUNTS.length,
  transactionRows: TEST_TRANSACTIONS.length,
}));
