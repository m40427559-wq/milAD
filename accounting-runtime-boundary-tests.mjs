import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ACCOUNTING_CORE_SHEETS, CORE_DEFAULT_ACCOUNTS, CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { recordToRow, rowToRecord } from './accountingRepository.js';

const [
  { handleTelegramUpdate },
  { getSheetHeaders }
] = await Promise.all([
  import('./telegram.js'),
  import('./sheets.js'),
  import('./sheetsAuth.js'),
  import('./accountRegistry.js')
]);

const ACCOUNTING_ENTRIES = 'AccountingEntries';
const LEGACY_SHEETS = [
  'PersonalExpenses',
  'BusinessExpenses',
  'Income',
  'Debts',
  'Receivables',
  'Reminders',
  'AuditTrail'
];
const APPROVED_HEADERS = [
  '\u062a\u0627\u0631\u06cc\u062e',
  '\u0633\u0627\u0639\u062a',
  '\u0646\u0648\u0639 \u062a\u0631\u0627\u06a9\u0646\u0634',
  '\u062f\u0633\u062a\u0647\u200c\u0628\u0646\u062f\u06cc',
  '\u0634\u0631\u062d',
  '\u0645\u0628\u0644\u063a',
  '\u0648\u0627\u062d\u062f \u067e\u0648\u0644',
  '\u062d\u0633\u0627\u0628',
  '\u062d\u0648\u0632\u0647',
  '\u0637\u0631\u0641 \u062d\u0633\u0627\u0628',
  '\u067e\u0631\u0648\u0698\u0647',
  '\u0648\u0636\u0639\u06cc\u062a',
  '\u06a9\u062f \u067e\u06cc\u06af\u06cc\u0631\u06cc'
];
const TEST_INPUT = '\u0628\u0646\u0632\u06cc\u0646 60000 \u062a\u0648\u0645\u0627\u0646';

const kv = createMemoryKV();
const sheets = createBoundarySheets();
const telegramMessages = [];
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const originalFetch = globalThis.fetch;

globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  const method = String(options.method || 'GET').toUpperCase();

  if (href.includes('oauth2.googleapis.com/token')) {
    return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
  }

  if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
    telegramMessages.push(JSON.parse(options.body || '{}'));
    return jsonResponse({ ok: true, result: { message_id: telegramMessages.length } });
  }

  if (href.includes('api.telegram.org/bot') && href.includes('/sendChatAction')) {
    return jsonResponse({ ok: true, result: true });
  }

  if (href.includes('sheets.googleapis.com')) {
    return sheets.handle(href, method, options.body);
  }

  return jsonResponse({});
};

try {
  await handleTelegramUpdate({
    update_id: 9101,
    message: {
      message_id: 1,
      chat: { id: '1' },
      text: TEST_INPUT
    }
  }, {
    KV: kv,
    AUTHORIZED_CHAT_ID: '1',
    OWNER_CHAT_ID: '1',
    TELEGRAM_TOKEN: 'telegram-token',
    ACCOUNTING_CORE_MODE: 'shadow',
    GOOGLE_SHEET_ID: 'sheet-id',
    GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
    GOOGLE_PRIVATE_KEY: privateKeyPem
  });
} finally {
  globalThis.fetch = originalFetch;
}

const accountingRows = sheets.rows(ACCOUNTING_ENTRIES);
const transactionRows = sheets.rows(ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
const allRows = sheets.allRows();
const appendTargets = sheets.appendTargets();
const transaction = rowToRecord(transactionRows[0] || [], getSheetHeaders(ACCOUNTING_CORE_SHEETS.TRANSACTIONS));
const trace = JSON.parse(await kv.get('trace:last') || '{}');

assert.deepEqual(getSheetHeaders(ACCOUNTING_ENTRIES), APPROVED_HEADERS);
assert.equal(trace.intent, 'ACCOUNTING', 'parser should recognize the message as accounting');
assert.equal(accountingRows.length, 0, 'AccountingEntries must receive zero live rows');
assert.equal(transactionRows.length, 1, 'Transactions should receive exactly one canonical row');
assert.deepEqual(LEGACY_SHEETS.map(sheetName => [sheetName, sheets.rows(sheetName).length]), LEGACY_SHEETS.map(sheetName => [sheetName, 0]));
assert.equal(appendTargets.filter(sheetName => sheetName === ACCOUNTING_CORE_SHEETS.TRANSACTIONS).length, 1, 'successful runtime should append one Transactions row');
assert.equal(appendTargets.includes(ACCOUNTING_ENTRIES), false, 'successful runtime must not append AccountingEntries');
assert.equal(sheets.rows('Logs').length, 0, 'Logs should receive zero rows for successful accounting parse');
assert.equal(sheets.counters.metadataReads, 0, 'metadata reads should stay at zero');
assert.equal(sheets.counters.headerWrites, 0, 'header writes should stay at zero');
assert.equal(sheets.counters.batchUpdates, 0, 'batchUpdate calls should stay at zero');
assert.equal(transaction.transaction_type, 'expense');
assert.equal(transaction.status, 'posted');
assert.equal(Number(transaction.base_currency_amount), 600000);
assert.ok(telegramMessages.at(-1)?.text, 'Telegram reply should be sent');

console.log(JSON.stringify({
  ok: true,
  input: TEST_INPUT,
  parser_intent: trace.intent || '',
  target_sheet: ACCOUNTING_CORE_SHEETS.TRANSACTIONS,
  append_targets: appendTargets,
  appended_rows: allRows.length,
  metadata_reads: sheets.counters.metadataReads,
  header_writes: sheets.counters.headerWrites,
  batch_updates: sheets.counters.batchUpdates
}, null, 2));

function createBoundarySheets() {
  const rowsBySheet = new Map([
    [ACCOUNTING_CORE_SHEETS.ACCOUNTS, CORE_DEFAULT_ACCOUNTS.map(account => recordToRow({
      ...account,
      opening_balance: '1000000',
      opening_balance_irr: '10000000'
    }, getSheetHeaders(ACCOUNTING_CORE_SHEETS.ACCOUNTS)))],
    [ACCOUNTING_CORE_SHEETS.EXCHANGE_RATES, CORE_EXCHANGE_RATES.map(rate => recordToRow(rate, getSheetHeaders(ACCOUNTING_CORE_SHEETS.EXCHANGE_RATES)))]
  ]);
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
        if (/!A1:/.test(href)) counters.headerWrites += 1;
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
    rows(sheetName) {
      return rowsBySheet.get(sheetName) || [];
    },
    allRows() {
      return [...rowsBySheet.values()].flat();
    },
    appendTargets() {
      return appendTargets;
    }
  };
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

function createMemoryKV() {
  const values = new Map();

  return {
    async put(key, value) {
      values.set(key, value);
    },
    async get(key) {
      return values.get(key) || null;
    },
    async delete(key) {
      values.delete(key);
    },
    async list({ prefix = '' } = {}) {
      return {
        keys: [...values.keys()]
          .filter(key => key.startsWith(prefix))
          .map(name => ({ name }))
      };
    }
  };
}
