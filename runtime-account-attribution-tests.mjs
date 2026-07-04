import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { ACCOUNTING_CORE_SHEETS, CORE_DEFAULT_ACCOUNTS, CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { rowToRecord } from './accountingRepository.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';

const CASES = [
  {
    text: 'از حساب بلو‌بانک بنزین ۶۰ هزار',
    expectedAccountId: 'acc_bluebank_toman',
    expectedAmount: 60000,
    expectedBaseAmount: 600000
  },
  {
    text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a \u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631',
    expectedAccountId: 'acc_mellat_toman',
    expectedAmount: 60000,
    expectedBaseAmount: 600000
  },
  {
    text: '\u0628\u0627 \u0646\u0642\u062f \u0646\u0627\u0647\u0627\u0631 \u06f1\u06f5\u06f0 \u0647\u0632\u0627\u0631',
    expectedAccountId: 'acc_cash_toman',
    expectedAmount: 150000,
    expectedBaseAmount: 1500000
  },
  {
    text: '\u0639\u0644\u06cc \u0628\u062f\u0647\u06cc\u0634\u0648 \u0646\u0642\u062f \u062f\u0627\u062f \u06f3 \u0645\u06cc\u0644\u06cc\u0648\u0646',
    expectedAccountId: 'acc_cash_toman',
    expectedAmount: 3000000,
    expectedBaseAmount: 30000000
  },
  {
    text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a \u0628\u062f\u0647\u06cc\u0645\u0648 \u062f\u0627\u062f\u0645 \u06f5\u06f0\u06f0 \u0647\u0632\u0627\u0631',
    expectedAccountId: 'acc_mellat_toman',
    expectedAmount: 500000,
    expectedBaseAmount: 5000000
  }
];

const audit = [];

for (const [index, testCase] of CASES.entries()) {
  const legacyMode = await runTelegramAccountingCase(testCase.text, 'shadow', index + 1);
  const enabled = await runTelegramAccountingCase(testCase.text, 'enabled', index + 1);

  assert.equal(legacyMode.records.AccountingEntries.length, 0, `${testCase.text} legacy mode flag must not activate AccountingEntries`);
  assert.equal(legacyMode.records.Transactions.length, 1, `${testCase.text} legacy mode flag must still use canonical Transactions`);

  assert.equal(enabled.records.AccountingEntries.length, 0, `${testCase.text} enabled mode should not write AccountingEntries`);
  assert.equal(enabled.records.Transactions.length, 1, `${testCase.text} enabled mode should write one Transactions row`);

  const transaction = enabled.records.Transactions[0];
  const legacyModeTransaction = legacyMode.records.Transactions[0];
  assert.equal(legacyModeTransaction.account_id, testCase.expectedAccountId, `${testCase.text} legacy mode flag should preserve account_id`);
  assert.equal(transaction.account_id, testCase.expectedAccountId, `${testCase.text} should preserve account_id`);
  assert.equal(transaction.status, 'posted', `${testCase.text} should write posted Transactions`);
  assert.equal(Number(transaction.amount), testCase.expectedAmount, `${testCase.text} amount should be original toman amount`);
  assert.equal(
    Number(transaction.base_currency_amount),
    testCase.expectedBaseAmount,
    `${testCase.text} base_currency_amount should be rial amount`
  );

  audit.push({
    input: testCase.text,
    expected_account_id: testCase.expectedAccountId,
    legacy_mode_write_sheet: legacyMode.appendTargets.find(sheet => sheet === 'Transactions') || '',
    legacy_mode_account_id: legacyModeTransaction.account_id,
    enabled_write_sheet: enabled.appendTargets.find(sheet => sheet === 'Transactions') || '',
    enabled_account_id: transaction.account_id,
    enabled_status: transaction.status,
    enabled_amount: Number(transaction.amount),
    expected_amount_toman: testCase.expectedAmount,
    amount_is_expected_toman: Number(transaction.amount) === testCase.expectedAmount,
    enabled_base_currency_amount: Number(transaction.base_currency_amount),
    expected_base_currency_amount_rial: testCase.expectedBaseAmount,
    base_currency_amount_is_expected_rial: Number(transaction.base_currency_amount) === testCase.expectedBaseAmount
  });
}

console.log(JSON.stringify({
  ok: true,
  cases: audit,
  current_runtime_status: 'all live mode flags use posted Transactions; AccountingEntries receives zero live writes'
}, null, 2));

async function runTelegramAccountingCase(text, accountingCoreMode, sequence) {
  const kv = createMemoryKV();
  const sheets = createMockSheets();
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
      update_id: 12000 + sequence,
      message: {
        message_id: sequence,
        chat: { id: '1' },
        text
      }
    }, {
      KV: kv,
      AUTHORIZED_CHAT_ID: '1',
      OWNER_CHAT_ID: '1',
      TELEGRAM_TOKEN: 'telegram-token',
      ACCOUNTING_CORE_MODE: accountingCoreMode,
      GOOGLE_SHEET_ID: `sheet-id-${accountingCoreMode}-${sequence}`,
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKeyPem
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  return {
    appendTargets: sheets.appendTargets(),
    records: {
      AccountingEntries: sheets.records('AccountingEntries'),
      Transactions: sheets.records(ACCOUNTING_CORE_SHEETS.TRANSACTIONS),
      Ledger: sheets.records(ACCOUNTING_CORE_SHEETS.LEDGER)
    },
    telegramMessages,
    kv
  };
}

function createMockSheets() {
  const rowsBySheet = new Map();
  const appendTargets = [];
  seedRecords(ACCOUNTING_CORE_SHEETS.EXCHANGE_RATES, CORE_EXCHANGE_RATES);
  seedRecords(ACCOUNTING_CORE_SHEETS.ACCOUNTS, CORE_DEFAULT_ACCOUNTS.map(account => ({
    ...account,
    opening_balance: '100000000',
    opening_balance_irr: '1000000000'
  })));

  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);

      if (method === 'GET' && href.includes('?fields=sheets.properties.title')) {
        return jsonResponse({
          sheets: [...rowsBySheet.keys()].map((title, index) => ({
            properties: { title, sheetId: index + 1 }
          }))
        });
      }

      if (method === 'POST' && href.includes(':batchUpdate')) {
        const requests = JSON.parse(body || '{}').requests || [];
        for (const request of requests) {
          const title = request.addSheet?.properties?.title;
          if (title && !rowsBySheet.has(title)) rowsBySheet.set(title, []);
        }
        return jsonResponse({});
      }

      if (method === 'GET') {
        return jsonResponse({
          values: [
            getSheetHeaders(sheetName),
            ...(rowsBySheet.get(sheetName) || [])
          ]
        });
      }

      if (method === 'PUT') {
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
        if (rowNumber >= 2) {
          const values = JSON.parse(body || '{}').values || [];
          const rows = rowsBySheet.get(sheetName) || [];
          if (values[0]) rows[rowNumber - 2] = values[0];
          rowsBySheet.set(sheetName, rows);
        }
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
        .map(row => rowToRecord(row, headers));
    },
    appendTargets() {
      return appendTargets;
    }
  };

  function seedRecords(sheetName, records) {
    const headers = getSheetHeaders(sheetName);
    rowsBySheet.set(sheetName, records.map(record => headers.map(header => record[header] ?? '')));
  }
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
