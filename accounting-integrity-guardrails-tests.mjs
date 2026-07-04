import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { calculateAccountBalance } from './account-balance-helper.mjs';
import { getAccountBalanceReport } from './account-balance-service.mjs';
import { ACCOUNTING_CORE_SHEETS } from './accountingConfig.js';
import { SheetsAccountingRepository } from './accountingRepository.js';
import { getSheetHeaders } from './sheets.js';

const failures = [];

await check('posted Transactions affect balance', () => {
  const balance = calculateAccountBalance(account('acc_mellat_toman', 1000000), [
    txn('acc_mellat_toman', 'INCOME', 'posted', 200000)
  ]);
  assert.equal(balance, 1200000);
});

await check('pending Transactions do not affect balance through balance report', async () => {
  const result = await balanceReportFor('موجودی کارت ملت', [
    txn('acc_mellat_toman', 'INCOME', 'pending', 200000)
  ]);
  assert.ok(hasToman(result, 100000), result);
});

await check('voided/deleted/cancelled Transactions do not affect balance', async () => {
  for (const status of ['voided', 'deleted', 'cancelled']) {
    const result = await balanceReportFor('موجودی کارت ملت', [
      txn('acc_mellat_toman', 'INCOME', status, 200000)
    ]);
    assert.ok(hasToman(result, 100000), `${status}: ${result}`);
  }
});

await check('expense decreases selected account balance', () => {
  const balance = calculateAccountBalance(account('acc_mellat_toman', 1000000), [
    txn('acc_mellat_toman', 'EXPENSE_PERSONAL', 'posted', 300000)
  ]);
  assert.equal(balance, 700000);
});

await check('income increases selected account balance', () => {
  const balance = calculateAccountBalance(account('acc_mellat_toman', 1000000), [
    txn('acc_mellat_toman', 'INCOME', 'posted', 300000)
  ]);
  assert.equal(balance, 1300000);
});

await check('internal transfer two-row model has zero net asset effect', () => {
  const entries = [
    transferTxn('acc_bluebank_toman', 'TRANSFER_OUT', 'corr_internal_transfer_guardrail'),
    transferTxn('acc_mellat_toman', 'TRANSFER_IN', 'corr_internal_transfer_guardrail')
  ];
  const blue = calculateAccountBalance(account('acc_bluebank_toman', 1000000), entries);
  const mellat = calculateAccountBalance(account('acc_mellat_toman', 1000000), entries);
  assert.equal(blue, 950000);
  assert.equal(mellat, 1050000);
  assert.equal(blue + mellat, 2000000);
  assert.equal(entries[0].correlation_id, entries[1].correlation_id);
});

await check('balance calculation filters by selected account_id', async () => {
  const result = await balanceReportFor('موجودی کارت ملت', [
    txn('acc_mellat_toman', 'INCOME', 'posted', 100000),
    txn('acc_cash_toman', 'INCOME', 'posted', 900000)
  ]);
  assert.ok(hasToman(result, 110000), result);
});

await check('cash transaction does not affect Mellat balance', async () => {
  const result = await balanceReportFor('موجودی کارت ملت', [
    txn('acc_cash_toman', 'INCOME', 'posted', 900000)
  ]);
  assert.ok(hasToman(result, 100000), result);
});

await check('Transactions.amount is treated as toman when base amount is absent', () => {
  const balance = calculateAccountBalance(account('acc_mellat_toman', 1000000), [
    {
      account_id: 'acc_mellat_toman',
      transaction_type: 'INCOME',
      status: 'posted',
      amount: 1000
    }
  ]);
  assert.equal(balance, 1010000);
});

await check('Transactions.base_currency_amount is treated as rial when present', () => {
  const balance = calculateAccountBalance(account('acc_mellat_toman', 1000000), [
    {
      account_id: 'acc_mellat_toman',
      transaction_type: 'INCOME',
      status: 'posted',
      amount: 1000,
      base_currency_amount: 10000
    }
  ]);
  assert.equal(balance, 1010000);
});

await check('balance-affecting transaction preserves account_id in row mapping', async () => {
  const sheets = createBoundarySheets();
  await withMockFetch(sheets, async env => {
    const repo = new SheetsAccountingRepository(env);
    await repo.append(ACCOUNTING_CORE_SHEETS.TRANSACTIONS, {
      transaction_id: 'txn_account_guardrail',
      transaction_type: 'expense',
      status: 'posted',
      account_id: 'acc_mellat_toman',
      amount: 1000,
      base_currency_amount: 10000,
      currency_id: 'TOMAN',
      created_at: '2026-06-17T00:00:00.000Z',
      created_by: 'test'
    });
  });
  const row = sheets.records(ACCOUNTING_CORE_SHEETS.TRANSACTIONS)[0];
  assert.equal(row.account_id, 'acc_mellat_toman');
});

await check('transfer guardrail uses existing Transactions schema only', async () => {
  const headers = getSheetHeaders(ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
  assert.equal(headers.includes('from_account_id'), false);
  assert.equal(headers.includes('to_account_id'), false);

  const sheets = createBoundarySheets();
  await withMockFetch(sheets, async env => {
    const repo = new SheetsAccountingRepository(env);
    for (const row of [
      transferTxn('acc_bluebank_toman', 'TRANSFER_OUT', 'corr_schema_transfer_guardrail'),
      transferTxn('acc_mellat_toman', 'TRANSFER_IN', 'corr_schema_transfer_guardrail')
    ]) {
      await repo.append(ACCOUNTING_CORE_SHEETS.TRANSACTIONS, {
        ...row,
        currency_id: 'TOMAN',
        created_at: '2026-06-18T00:00:00.000Z',
        created_by: 'test'
      });
    }
  });
  const rows = sheets.records(ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.transaction_type).sort(), ['TRANSFER_IN', 'TRANSFER_OUT']);
  assert.equal(rows[0].correlation_id, rows[1].correlation_id);
});

await check('missing or unknown account_id is not silently counted into real account', async () => {
  const result = await balanceReportFor('موجودی کارت ملت', [
    txn('', 'INCOME', 'posted', 900000),
    txn('account_unassigned', 'INCOME', 'posted', 800000),
    txn('unknown_account', 'INCOME', 'posted', 700000)
  ]);
  assert.ok(hasToman(result, 100000), result);
});

await check('runtime repository path does not trigger setup-coupled Sheets operations', async () => {
  const sheets = createBoundarySheets({
    [ACCOUNTING_CORE_SHEETS.WORKFLOW_STATE]: [
      rowFor(ACCOUNTING_CORE_SHEETS.WORKFLOW_STATE, {
        workflow_id: 'wf_guardrail',
        status: 'started'
      })
    ]
  });
  await withMockFetch(sheets, async env => {
    const repo = new SheetsAccountingRepository(env);
    await repo.append(ACCOUNTING_CORE_SHEETS.TRANSACTIONS, {
      transaction_id: 'txn_no_ensure',
      transaction_type: 'income',
      status: 'posted',
      account_id: 'acc_mellat_toman',
      amount: 1000,
      currency_id: 'TOMAN',
      created_at: '2026-06-17T00:00:00.000Z',
      created_by: 'test'
    });
    await repo.list(ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
    await repo.updateByKey(ACCOUNTING_CORE_SHEETS.WORKFLOW_STATE, 'workflow_id', 'wf_guardrail', {
      status: 'completed'
    });
  });

  assert.deepEqual(sheets.appendTargets(), [ACCOUNTING_CORE_SHEETS.TRANSACTIONS]);
  assert.equal(sheets.counters.metadataReads, 0);
  assert.equal(sheets.counters.headerWrites, 0);
  assert.equal(sheets.counters.batchUpdates, 0);
});

if (failures.length) {
  console.log(JSON.stringify({
    ok: false,
    failures
  }, null, 2));
  assert.fail(`${failures.length} accounting integrity guardrail(s) failed`);
}

console.log(JSON.stringify({
  ok: true,
  invariants: [
    'posted status affects balance',
    'pending status does not affect balance report',
    'voided/deleted/cancelled statuses do not affect balance report',
    'expense decreases selected account balance',
    'income increases selected account balance',
    'internal transfer pair preserves net assets',
    'balance report filters by account_id',
    'cash transaction does not affect Mellat balance',
    'amount fallback is original currency amount',
    'base_currency_amount is rial and takes precedence',
    'account_id is preserved in Transactions rows',
    'transfer rows use existing Transactions schema',
    'unknown accounts are not counted into real accounts',
    'runtime repository uses no-ensure Sheets operations'
  ]
}, null, 2));

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failures.push({
      name,
      message: err?.message || String(err)
    });
  }
}

function account(accountId, openingBalanceIrr = 0) {
  return {
    account_id: accountId,
    account_name: accountId,
    opening_balance_irr: openingBalanceIrr
  };
}

function txn(accountId, type, status, baseCurrencyAmount) {
  return {
    account_id: accountId,
    transaction_type: type,
    status,
    amount: Math.round(Number(baseCurrencyAmount || 0) / 10),
    base_currency_amount: baseCurrencyAmount
  };
}

function transferTxn(accountId, type, correlationId) {
  return {
    transaction_id: `${correlationId}_${String(type).toLowerCase()}`,
    correlation_id: correlationId,
    idempotency_key: `${correlationId}:${String(type).toLowerCase()}`,
    account_id: accountId,
    transaction_type: type,
    status: 'posted',
    amount: 5000,
    base_currency_amount: 50000
  };
}

async function balanceReportFor(queryText, entries) {
  return getAccountBalanceReport({
    queryText,
    accounts: [
      {
        key: 'mellat',
        account_id: 'acc_mellat_toman',
        name: 'کارت ملت',
        aliases: ['ملت', 'کارت ملت'],
        opening_balance_irr: 1000000
      },
      {
        key: 'cash',
        account_id: 'acc_cash_toman',
        name: 'نقد',
        aliases: ['نقد'],
        opening_balance_irr: 500000
      }
    ],
    entries
  });
}

function hasToman(text, expectedToman) {
  const ascii = String(text || '').replace(/[۰-۹٠-٩]/g, ch => {
    const persian = '۰۱۲۳۴۵۶۷۸۹'.indexOf(ch);
    if (persian !== -1) return String(persian);
    const arabic = '٠١٢٣٤٥٦٧٨٩'.indexOf(ch);
    return arabic !== -1 ? String(arabic) : ch;
  });
  return ascii.replace(/[,\u066c]/g, '').includes(String(expectedToman));
}

async function withMockFetch(sheets, callback) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = String(options.method || 'GET').toUpperCase();

    if (href.includes('oauth2.googleapis.com/token')) {
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }

    if (href.includes('sheets.googleapis.com')) {
      return sheets.handle(href, method, options.body);
    }

    return jsonResponse({});
  };

  try {
    await callback({
      GOOGLE_SHEET_ID: 'sheet-id',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKeyPem
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function createBoundarySheets(seed = {}) {
  const rowsBySheet = new Map(Object.entries(seed).map(([sheetName, rows]) => [sheetName, rows.map(row => [...row])]));
  const appendTargets = [];
  const counters = {
    metadataReads: 0,
    headerWrites: 0,
    batchUpdates: 0
  };

  return {
    counters,
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);

      if (method === 'GET' && href.includes('?fields=sheets.properties')) {
        counters.metadataReads += 1;
        return jsonResponse({ sheets: [] });
      }

      if (method === 'GET') {
        return jsonResponse({ values: [getSheetHeaders(sheetName), ...(rowsBySheet.get(sheetName) || [])] });
      }

      if (method === 'PUT') {
        if (/!A1:/.test(href)) {
          counters.headerWrites += 1;
          return jsonResponse({});
        }
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        if (rowNumber >= 2 && values[0]) rows[rowNumber - 2] = values[0];
        rowsBySheet.set(sheetName, rows);
        return jsonResponse({});
      }

      if (method === 'POST' && href.includes(':batchUpdate')) {
        counters.batchUpdates += 1;
        return jsonResponse({});
      }

      if (method === 'POST' && href.includes(':append')) {
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        appendTargets.push(sheetName);
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        return jsonResponse({
          updates: {
            updatedRange: `${sheetName}!A${rows.length + 1}:ZZ${rows.length + 1}`
          }
        });
      }

      return jsonResponse({});
    },
    records(sheetName) {
      const headers = getSheetHeaders(sheetName);
      return (rowsBySheet.get(sheetName) || [])
        .filter(row => row.some(cell => cell !== ''))
        .map(row => {
          const record = {};
          headers.forEach((header, index) => {
            record[header] = row[index] ?? '';
          });
          return record;
        });
    },
    appendTargets() {
      return appendTargets;
    }
  };
}

function rowFor(sheetName, record) {
  return getSheetHeaders(sheetName).map(header => record[header] ?? '');
}

function sheetNameFromUrl(href) {
  const match = href.match(/\/values\/([^!?]+)!/);
  return match ? decodeURIComponent(match[1]) : '';
}

function jsonResponse(value) {
  return {
    ok: true,
    json: async () => value,
    text: async () => JSON.stringify(value)
  };
}
