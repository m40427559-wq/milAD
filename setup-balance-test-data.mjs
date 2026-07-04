import { ACCOUNTING_CORE_HEADERS } from './accountingConfig.js';
import { getAccessToken } from './sheetsAuth.js';

export const TARGET_SHEETS = ['Accounts', 'Transactions'];

export const ACCOUNTS_HEADERS = ACCOUNTING_CORE_HEADERS.Accounts;
export const TRANSACTIONS_HEADERS = ACCOUNTING_CORE_HEADERS.Transactions;

export const TEST_ACCOUNTS = [
  {
    account_id: 'acc_mellat_toman',
    account_name: 'کارت ملت',
    account_type: 'business_bank',
    owner_entity_id: '',
    bank_name: 'ملت',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '1000000',
    opening_balance_irr: '10000000',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'setup-balance-test-data',
    closed_at: '',
    closed_by: ''
  },
  {
    account_id: 'acc_cash_toman',
    account_name: 'نقد',
    account_type: 'cash',
    owner_entity_id: '',
    bank_name: '',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '500000',
    opening_balance_irr: '5000000',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'setup-balance-test-data',
    closed_at: '',
    closed_by: ''
  }
];

export const TEST_TRANSACTIONS = [
  {
    transaction_id: 'txn_test_001',
    correlation_id: '',
    idempotency_key: 'setup_balance_txn_test_001',
    transaction_type: 'INCOME',
    status: 'posted',
    transaction_date: '',
    account_id: 'acc_mellat_toman',
    entity_id: '',
    entity_type_id: '',
    project_id: '',
    shipment_id: '',
    invoice_id: '',
    receipt_id: '',
    amount: '200000',
    currency_id: 'TOMAN',
    exchange_rate_id: '',
    exchange_rate: '10',
    base_currency_amount: '2000000',
    base_currency_id: 'IRR',
    category: 'income',
    subcategory: '',
    description: 'تست درآمد کارت ملت',
    raw_text: '',
    source: 'setup-balance-test-data',
    parser_used: 'manual_setup',
    confidence: '1',
    is_locked: 'FALSE',
    created_at: '',
    created_by: 'setup-balance-test-data',
    posted_at: '',
    posted_by: '',
    voided_at: '',
    voided_by: '',
    reversed_at: '',
    reversed_by: '',
    version: '1',
    posting_blockers: ''
  },
  {
    transaction_id: 'txn_test_002',
    correlation_id: '',
    idempotency_key: 'setup_balance_txn_test_002',
    transaction_type: 'EXPENSE_PERSONAL',
    status: 'posted',
    transaction_date: '',
    account_id: 'acc_mellat_toman',
    entity_id: '',
    entity_type_id: '',
    project_id: '',
    shipment_id: '',
    invoice_id: '',
    receipt_id: '',
    amount: '50000',
    currency_id: 'TOMAN',
    exchange_rate_id: '',
    exchange_rate: '10',
    base_currency_amount: '500000',
    base_currency_id: 'IRR',
    category: 'fuel',
    subcategory: '',
    description: 'تست هزینه کارت ملت',
    raw_text: '',
    source: 'setup-balance-test-data',
    parser_used: 'manual_setup',
    confidence: '1',
    is_locked: 'FALSE',
    created_at: '',
    created_by: 'setup-balance-test-data',
    posted_at: '',
    posted_by: '',
    voided_at: '',
    voided_by: '',
    reversed_at: '',
    reversed_by: '',
    version: '1',
    posting_blockers: ''
  },
  {
    transaction_id: 'txn_test_003',
    correlation_id: '',
    idempotency_key: 'setup_balance_txn_test_003',
    transaction_type: 'INCOME',
    status: 'posted',
    transaction_date: '',
    account_id: 'acc_cash_toman',
    entity_id: '',
    entity_type_id: '',
    project_id: '',
    shipment_id: '',
    invoice_id: '',
    receipt_id: '',
    amount: '100000',
    currency_id: 'TOMAN',
    exchange_rate_id: '',
    exchange_rate: '10',
    base_currency_amount: '1000000',
    base_currency_id: 'IRR',
    category: 'income',
    subcategory: '',
    description: 'تست درآمد نقد',
    raw_text: '',
    source: 'setup-balance-test-data',
    parser_used: 'manual_setup',
    confidence: '1',
    is_locked: 'FALSE',
    created_at: '',
    created_by: 'setup-balance-test-data',
    posted_at: '',
    posted_by: '',
    voided_at: '',
    voided_by: '',
    reversed_at: '',
    reversed_by: '',
    version: '1',
    posting_blockers: ''
  }
];

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

export function rowFromObject(headers, record) {
  return headers.map(header => record[header] ?? '');
}

export function upsertRows(existingRows, headers, records, keyField) {
  const rows = ensureHeader(existingRows, headers);
  const keyIndex = headers.indexOf(keyField);
  if (keyIndex === -1) throw new Error(`Missing key header: ${keyField}`);

  const updates = [];
  const appends = [];
  const output = rows.map(row => [...row]);

  for (const record of records) {
    const row = rowFromObject(headers, record);
    const key = String(record[keyField] || '');
    const rowIndex = output.findIndex((candidate, index) =>
      index > 0 && String(candidate[keyIndex] || '') === key
    );
    if (rowIndex === -1) {
      output.push(row);
      appends.push(row);
    } else {
      output[rowIndex] = row;
      updates.push({ rowNumber: rowIndex + 1, row });
    }
  }

  return { rows: output, updates, appends };
}

export function allowedTarget(sheetName) {
  return TARGET_SHEETS.includes(sheetName);
}

export async function setupBalanceTestData(env) {
  if (!hasGoogleSheetsCredentials(env)) {
    throw new Error('Google Sheets credentials are missing');
  }

  const token = await getAccessToken(env);
  const spreadsheetId = env.GOOGLE_SHEET_ID;

  await ensureSheet(token, spreadsheetId, 'Accounts');
  await ensureSheet(token, spreadsheetId, 'Transactions');
  await setupSheet(token, spreadsheetId, 'Accounts', ACCOUNTS_HEADERS, TEST_ACCOUNTS, 'account_id');
  await setupSheet(token, spreadsheetId, 'Transactions', TRANSACTIONS_HEADERS, TEST_TRANSACTIONS, 'transaction_id');

  return {
    ok: true,
    sheets_written: TARGET_SHEETS,
    accounts: TEST_ACCOUNTS.map(row => row.account_id),
    transactions: TEST_TRANSACTIONS.map(row => row.transaction_id)
  };
}

function hasGoogleSheetsCredentials(env) {
  return Boolean(env.GOOGLE_SHEET_ID && env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_PRIVATE_KEY);
}

function ensureHeader(existingRows, headers) {
  if (!existingRows.length) return [headers];
  return [headers, ...existingRows.slice(1)];
}

async function setupSheet(token, spreadsheetId, sheetName, headers, records, keyField) {
  assertAllowedTarget(sheetName);
  await writeHeaders(token, spreadsheetId, sheetName, headers);
  const existingRows = await readRows(token, spreadsheetId, sheetName);
  const { updates, appends } = upsertRows(existingRows, headers, records, keyField);

  for (const update of updates) {
    await updateRow(token, spreadsheetId, sheetName, update.rowNumber, update.row);
  }

  for (const row of appends) {
    await appendRow(token, spreadsheetId, sheetName, row);
  }
}

async function ensureSheet(token, spreadsheetId, sheetName) {
  assertAllowedTarget(sheetName);
  const res = await fetch(`${SHEETS_API}/${spreadsheetId}?fields=sheets.properties.title`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error(`Sheets metadata failed: ${await res.text()}`);
  const metadata = await res.json();
  const titles = new Set((metadata.sheets || []).map(sheet => sheet.properties.title));
  if (titles.has(sheetName)) return;

  const addRes = await fetch(`${SHEETS_API}/${spreadsheetId}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: sheetName } } }] })
  });
  if (!addRes.ok) throw new Error(`Sheets addSheet failed (${sheetName}): ${await addRes.text()}`);
}

async function readRows(token, spreadsheetId, sheetName) {
  assertAllowedTarget(sheetName);
  const res = await fetch(`${SHEETS_API}/${spreadsheetId}/values/${encodeURIComponent(sheetName)}!A:ZZ`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error(`Sheets read failed (${sheetName}): ${await res.text()}`);
  const data = await res.json();
  return data.values || [];
}

async function writeHeaders(token, spreadsheetId, sheetName, headers) {
  assertAllowedTarget(sheetName);
  const range = `${encodeURIComponent(sheetName)}!A1:${columnLetter(headers.length)}1`;
  const res = await fetch(`${SHEETS_API}/${spreadsheetId}/values/${range}?valueInputOption=RAW`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [headers] })
  });
  if (!res.ok) throw new Error(`Sheets header failed (${sheetName}): ${await res.text()}`);
}

async function updateRow(token, spreadsheetId, sheetName, rowNumber, row) {
  assertAllowedTarget(sheetName);
  const range = `${encodeURIComponent(sheetName)}!A${rowNumber}:${columnLetter(row.length)}${rowNumber}`;
  const res = await fetch(`${SHEETS_API}/${spreadsheetId}/values/${range}?valueInputOption=USER_ENTERED`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [row] })
  });
  if (!res.ok) throw new Error(`Sheets update failed (${sheetName} row ${rowNumber}): ${await res.text()}`);
}

async function appendRow(token, spreadsheetId, sheetName, row) {
  assertAllowedTarget(sheetName);
  const res = await fetch(`${SHEETS_API}/${spreadsheetId}/values/${encodeURIComponent(sheetName)}!A:ZZ:append?valueInputOption=USER_ENTERED`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [row] })
  });
  if (!res.ok) throw new Error(`Sheets append failed (${sheetName}): ${await res.text()}`);
}

function assertAllowedTarget(sheetName) {
  if (!allowedTarget(sheetName)) throw new Error(`Refusing to write to disallowed sheet: ${sheetName}`);
}

function columnLetter(index) {
  let n = index;
  let out = '';
  while (n > 0) {
    const mod = (n - 1) % 26;
    out = String.fromCharCode(65 + mod) + out;
    n = Math.floor((n - mod) / 26);
  }
  return out;
}
