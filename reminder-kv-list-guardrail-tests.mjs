import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

const [
  { handleTelegramUpdate }
] = await Promise.all([
  import('./telegram.js'),
  import('./sheets.js'),
  import('./rowBuilders.js'),
  import('./sheetsAuth.js'),
  import('./accountRegistry.js'),
  import('./normalizer.js'),
  import('./sheetPresentation.js')
]);

const REMINDERS = 'Reminders';
const TEST_INPUT = 'پس فردا ساعت ۱۰ شب زنگ بزنم به علی';

const kv = createListGuardKV();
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
    update_id: 9301,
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

assert.equal(kv.listCalls, 0, 'normal reminder creation should not call KV.list()');
assert.deepEqual(sheets.appendTargets(), [REMINDERS], 'normal reminder creation should append only to Reminders');
assert.equal(sheets.rows(REMINDERS).length, 1, 'Reminders should receive one row');
assert.equal(sheets.counters.metadataReads, 0, 'metadata reads should stay at zero');
assert.equal(sheets.counters.headerWrites, 0, 'header writes should stay at zero');
assert.equal(sheets.counters.batchUpdates, 0, 'batchUpdate calls should stay at zero');
assert.ok(telegramMessages.at(-1)?.text, 'Telegram reply should be sent');

console.log(JSON.stringify({
  ok: true,
  input: TEST_INPUT,
  kv_list_calls: kv.listCalls,
  append_targets: sheets.appendTargets(),
  metadata_reads: sheets.counters.metadataReads,
  header_writes: sheets.counters.headerWrites,
  batch_updates: sheets.counters.batchUpdates
}, null, 2));

function createListGuardKV() {
  const values = new Map();
  return {
    listCalls: 0,
    async put(key, value) {
      values.set(key, value);
    },
    async get(key) {
      return values.get(key) || null;
    },
    async delete(key) {
      values.delete(key);
    },
    async list() {
      this.listCalls += 1;
      throw new Error('KV list() must not be called during reminder creation');
    }
  };
}

function createBoundarySheets() {
  const rowsBySheet = new Map();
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
        return jsonResponse({ values: [...(rowsBySheet.get(sheetName) || [])] });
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
