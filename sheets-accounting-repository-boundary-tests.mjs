import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { SheetsAccountingRepository } from './accountingRepository.js';
import { ACCOUNTING_CORE_SHEETS as S } from './accountingConfig.js';
import { getSheetHeaders } from './sheets.js';

const scenarios = [
  await runAppendScenario(),
  await runListScenario(),
  await runUpdateScenario()
];

assert.deepEqual(scenarios.map(scenario => scenario.method), [
  'SheetsAccountingRepository.append',
  'SheetsAccountingRepository.list',
  'SheetsAccountingRepository.updateByKey'
]);

for (const scenario of scenarios) {
  assert.equal(scenario.metadata_reads, scenario.expected_metadata_reads, `${scenario.method} metadata read count should match current boundary behavior`);
  assert.equal(scenario.header_writes, scenario.expected_header_writes, `${scenario.method} header write count should match current boundary behavior`);
  assert.equal(scenario.batch_updates, scenario.expected_batch_updates, `${scenario.method} batchUpdate count should match current boundary behavior`);
  assert.equal(scenario.conclusion, scenario.expected_conclusion);
  assert.deepEqual(scenario.legacy_append_targets, []);
  assert.equal(scenario.logs_rows, 0);
  assert.equal(scenario.audit_trail_rows, 0);
}

assert.deepEqual(scenarios[0].append_targets, [S.TRANSACTIONS]);
assert.deepEqual(scenarios[0].read_targets, []);
assert.deepEqual(scenarios[0].update_targets, []);
assert.equal(scenarios[0].result.__target_sheet, S.TRANSACTIONS);

assert.deepEqual(scenarios[1].append_targets, []);
assert.deepEqual(scenarios[1].read_targets, [S.TRANSACTIONS]);
assert.deepEqual(scenarios[1].update_targets, []);
assert.equal(scenarios[1].records.length, 1);

assert.deepEqual(scenarios[2].append_targets, []);
assert.deepEqual(scenarios[2].read_targets, [S.WORKFLOW_STATE]);
assert.deepEqual(scenarios[2].update_targets, [S.WORKFLOW_STATE]);
assert.equal(scenarios[2].result.status, 'updated');

console.log(JSON.stringify({
  ok: true,
  scenarios
}, null, 2));

async function runAppendScenario() {
  const sheets = createBoundarySheets();
  await withMockFetch(sheets, async env => {
    const repo = new SheetsAccountingRepository(env);
    sheets.result = await repo.append(S.TRANSACTIONS, {
      transaction_id: 'txn_boundary_1',
      transaction_type: 'expense',
      status: 'pending',
      amount: '1000',
      currency_id: 'IRR',
      category: 'transport',
      raw_text: 'boundary append',
      created_at: '2026-06-12T00:00:00.000Z',
      created_by: 'test'
    });
  });
  return summarize('SheetsAccountingRepository.append', sheets, {
    result: sheets.result,
    expected_metadata_reads: 0,
    expected_header_writes: 0,
    expected_batch_updates: 0,
    expected_conclusion: 'runtime-safe no-ensure append'
  });
}

async function runListScenario() {
  const sheets = createBoundarySheets({
    [S.TRANSACTIONS]: [
      rowFor(S.TRANSACTIONS, {
        transaction_id: 'txn_boundary_list',
        transaction_type: 'income',
        status: 'posted',
        amount: '2000',
        currency_id: 'IRR'
      })
    ]
  });
  await withMockFetch(sheets, async env => {
    const repo = new SheetsAccountingRepository(env);
    sheets.records = await repo.list(S.TRANSACTIONS);
  });
  return summarize('SheetsAccountingRepository.list', sheets, {
    records: sheets.records,
    expected_metadata_reads: 0,
    expected_header_writes: 0,
    expected_batch_updates: 0,
    expected_conclusion: 'runtime-safe no-ensure read'
  });
}

async function runUpdateScenario() {
  const sheets = createBoundarySheets({
    [S.WORKFLOW_STATE]: [
      rowFor(S.WORKFLOW_STATE, {
        workflow_id: 'workflow_boundary_1',
        correlation_id: 'corr_boundary_1',
        workflow_type: 'boundary',
        status: 'pending',
        current_stage: 'created',
        retry_count: '0',
        created_at: '2026-06-12T00:00:00.000Z',
        updated_at: '2026-06-12T00:00:00.000Z'
      })
    ]
  });
  await withMockFetch(sheets, async env => {
    const repo = new SheetsAccountingRepository(env);
    sheets.result = await repo.updateByKey(S.WORKFLOW_STATE, 'workflow_id', 'workflow_boundary_1', {
      status: 'updated',
      current_stage: 'patched',
      updated_at: '2026-06-12T00:01:00.000Z'
    });
  });
  return summarize('SheetsAccountingRepository.updateByKey', sheets, {
    result: sheets.result,
    expected_metadata_reads: 0,
    expected_header_writes: 0,
    expected_batch_updates: 0,
    expected_conclusion: 'runtime-safe no-ensure update'
  });
}

function summarize(method, sheets, extra = {}) {
  return {
    method,
    append_targets: sheets.appendTargets(),
    read_targets: sheets.readTargets(),
    update_targets: sheets.updateTargets(),
    metadata_reads: sheets.counters.metadataReads,
    header_writes: sheets.counters.headerWrites,
    batch_updates: sheets.counters.batchUpdates,
    legacy_append_targets: sheets.appendTargets().filter(sheetName => [
      'AccountingEntries',
      'PersonalExpenses',
      'BusinessExpenses',
      'Income',
      'Debts',
      'Receivables',
      'Reminders'
    ].includes(sheetName)),
    logs_rows: sheets.rows('Logs').length,
    audit_trail_rows: sheets.rows('AuditTrail').length,
    conclusion: extra.expected_conclusion,
    ...extra
  };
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
  const readTargets = [];
  const updateTargets = [];
  const counters = {
    metadataReads: 0,
    headerWrites: 0,
    batchUpdates: 0
  };
  const expectedHeaderWrites = countKnownSheets();

  return {
    counters,
    expectedHeaderWrites,
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);

      if (method === 'GET' && href.includes('?fields=sheets.properties')) {
        counters.metadataReads += 1;
        return jsonResponse({ sheets: [] });
      }

      if (method === 'GET') {
        readTargets.push(sheetName);
        return jsonResponse({ values: [getSheetHeaders(sheetName), ...(rowsBySheet.get(sheetName) || [])] });
      }

      if (method === 'PUT') {
        if (/!A1:/.test(href)) {
          counters.headerWrites += 1;
          return jsonResponse({});
        }

        updateTargets.push(sheetName);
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
    appendTargets() {
      return appendTargets;
    },
    readTargets() {
      return readTargets;
    },
    updateTargets() {
      return updateTargets;
    },
    rows(sheetName) {
      return rowsBySheet.get(sheetName) || [];
    }
  };
}

function rowFor(sheetName, record) {
  return getSheetHeaders(sheetName).map(header => record[header] ?? '');
}

function countKnownSheets() {
  const coreSheets = Object.values(S);
  const legacySheets = [
    'AccountingEntries',
    'PersonalExpenses',
    'BusinessExpenses',
    'Income',
    'Debts',
    'Receivables',
    'Reminders',
    'Logs',
    'AuditTrail'
  ];
  return new Set([...coreSheets, ...legacySheets]).size;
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
