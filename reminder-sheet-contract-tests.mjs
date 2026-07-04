import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';

const REMINDERS = 'Reminders';
const TEST_INPUT = 'فردا ساعت ۸ صبح زنگ بزنم به علی';
const EXPECTED_HEADERS = [
  'کد یادآوری',
  'عنوان / کار',
  'شخص',
  'تاریخ و ساعت یادآوری',
  'توضیحات',
  'وضعیت',
  'متن اصلی',
  'زمان ثبت'
];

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

  if (href.includes('sheets.googleapis.com')) {
    return sheets.handle(href, method, options.body);
  }

  return jsonResponse({});
};

try {
  await handleTelegramUpdate({
    update_id: 9001,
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

const reminderRows = sheets.rows(REMINDERS);
assert.equal(reminderRows.length, 1, 'Reminders should receive exactly one row');
assert.deepEqual(getSheetHeaders(REMINDERS), EXPECTED_HEADERS, 'Reminders sheet headers should match new contract');

const row = reminderRows[0] || [];
assert.equal(row.length, EXPECTED_HEADERS.length, 'Reminder row must have 8 fields');
assert.ok(row[0], 'کد یادآوری should be present');
assert.equal(row[1], 'زنگ بزنم به علی', 'عنوان / کار should contain only task/action text');
assert.equal(row[2], 'علی', 'شخص should contain extracted person');
assert.equal(row[4], '', 'توضیحات should be empty when no explicit description marker exists');
assert.equal(row[5], 'فعال', 'وضعیت should be Persian for new reminder');
assert.equal(row[6], TEST_INPUT, 'متن اصلی should preserve original user text');
assert.match(row[7], /^\d{4}-\d{2}-\d{2}T/, 'زمان ثبت should be a timestamp');

console.log(JSON.stringify({ ok: true, headers: getSheetHeaders(REMINDERS), row }, null, 2));

function createBoundarySheets() {
  const rowsBySheet = new Map();
  const appendTargets = [];

  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);
      if (method === 'GET') {
        if (href.includes('?fields=sheets.properties.title')) {
          return jsonResponse({ sheets: [] });
        }
        return jsonResponse({ values: [getSheetHeaders(sheetName), ...(rowsBySheet.get(sheetName) || [])] });
      }
      if (method === 'PUT') {
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        if (rowNumber >= 2 && values[0]) rows[rowNumber - 2] = values[0];
        rowsBySheet.set(sheetName, rows);
        return jsonResponse({});
      }
      if (method === 'POST' && href.includes(':append')) {
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        appendTargets.push(sheetName);
        return jsonResponse({ updates: { updatedRange: `${sheetName}!A${rows.length}:ZZ${rows.length}` } });
      }
      return jsonResponse({});
    },
    rows(sheetName) {
      return rowsBySheet.get(sheetName) || [];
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
