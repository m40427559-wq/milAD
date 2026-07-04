import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { CORE_DEFAULT_ACCOUNTS, CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';

const CHAT_ID = '1';
const REMINDERS = 'Reminders';
const ACTIVE = '\u0641\u0639\u0627\u0644';
const DELETED = '\u062d\u0630\u0641\u200c\u0634\u062f\u0647';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const originalFetch = globalThis.fetch;
const originalDateNow = Date.now;

const kv = createMemoryKV();
const sheets = createBoundarySheets();
const telegramMessages = [];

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
  await testDuplicateReminderReplyIsShort();
  await testDeleteRepliesAreShort();
  await testQuotaRepliesAreClean();
  await testMissingAndUnclearReplies();
  await testAccountingSuccessReplyStillWorks();
} finally {
  Date.now = originalDateNow;
  globalThis.fetch = originalFetch;
}

console.log(JSON.stringify({
  ok: true,
  tests: [
    'duplicate_reminder_reply_short',
    'delete_replies_short',
    'quota_replies_clean',
    'missing_unclear_replies',
    'accounting_success_reply'
  ]
}, null, 2));

async function testDuplicateReminderReplyIsShort() {
  resetState();
  Date.now = () => 1781438400000;
  const text = '\u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u06f3 \u0635\u0628\u062d \u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc';

  await sendTelegram(text);
  await sendTelegram(text);

  assert.equal(lastReply(), [
    '\u0627\u06cc\u0646 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0642\u0628\u0644\u0627\u064b \u062b\u0628\u062a \u0634\u062f\u0647.',
    '',
    '\u06a9\u0627\u0631: \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc',
    '\u0632\u0645\u0627\u0646: \u06f1\u06f4\u06f0\u06f5/\u06f0\u06f3/\u06f2\u06f5 \u0633\u0627\u0639\u062a \u06f0\u06f3:\u06f0\u06f0'
  ].join('\n'));
  assertCleanUserReply(lastReply());
  assert.ok(lastReply().split('\n').length <= 4, 'duplicate reply should stay short');
}

async function testDeleteRepliesAreShort() {
  resetState();
  await seedReminder({ code: '2847', key: 'reminder_seed_2847', title: '\u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc' });

  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u06f2\u06f8\u06f4\u06f7');
  assert.equal(lastReply(), [
    '\u2705 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u062f',
    '\u06a9\u062f: \u06f2\u06f8\u06f4\u06f7',
    '\u06a9\u0627\u0631: \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc'
  ].join('\n'));
  assertCleanUserReply(lastReply());

  resetState();
  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u06f2\u06f8\u06f4\u06f7');
  assert.equal(lastReply(), '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0628\u0627 \u0627\u06cc\u0646 \u06a9\u062f \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.');
  assertCleanUserReply(lastReply());
}

async function testQuotaRepliesAreClean() {
  resetState();
  await seedReminder({ code: '2847', key: 'reminder_seed_2847', title: '\u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc' });
  sheets.failNextUpdateQuota();

  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u06f2\u06f8\u06f4\u06f7');
  assert.equal(lastReply(), '\u0641\u0639\u0644\u0627\u064b \u0645\u062d\u062f\u0648\u062f\u06cc\u062a Google Sheets \u067e\u0631 \u0634\u062f\u0647.\n\u06cc\u06a9 \u062f\u0642\u06cc\u0642\u0647 \u062f\u06cc\u06af\u0631 \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062a\u062d\u0627\u0646 \u06a9\u0646.');
  assertCleanUserReply(lastReply());

  resetState();
  kv.failListWithQuota();
  await sendTelegram('\u062d\u0630\u0641 \u06a9\u0644 \u06cc\u0627\u062f\u0622\u0648\u0631\u0647\u0627');
  assert.equal(lastReply(), '\u0641\u0639\u0644\u0627\u064b \u0627\u0645\u06a9\u0627\u0646 \u0628\u0631\u0631\u0633\u06cc \u0647\u0645\u0647 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627 \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.\n\u0628\u0639\u062f\u0627\u064b \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062a\u062d\u0627\u0646 \u06a9\u0646 \u06cc\u0627 \u0628\u0627 \u06a9\u062f \u062d\u0630\u0641 \u06a9\u0646.');
  assertCleanUserReply(lastReply());
}

async function testMissingAndUnclearReplies() {
  resetState();
  await sendTelegram('\u0641\u0631\u062f\u0627 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc');
  assert.equal(lastReply(), '\u0633\u0627\u0639\u062a \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648.\n\u0645\u062b\u0644\u0627\u064b: \u0633\u0627\u0639\u062a \u06f3');
  assertCleanUserReply(lastReply());

  resetState();
  await sendTelegram('\u0645\u0627\u062c\u0631\u0627\u06cc \u0646\u0627\u0645\u0634\u062e\u0635 \u06f1\u06f2\u06f3');
  assert.equal(lastReply(), '\u0645\u062a\u0646 \u0648\u0627\u0636\u062d \u0646\u06cc\u0633\u062a\u060c \u0644\u0637\u0641\u0627\u064b \u062f\u0642\u06cc\u0642\u200c\u062a\u0631 \u0628\u06af\u0648.');
  assertCleanUserReply(lastReply());
}

async function testAccountingSuccessReplyStillWorks() {
  resetState();
  await sendTelegram('\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631 \u062a\u0648\u0645\u0627\u0646');
  assert.equal(lastReply(), '\u2705 \u062b\u0628\u062a \u0634\u062f\n\u0647\u0632\u06cc\u0646\u0647\n\u06f6\u06f0\u06f0\u066c\u06f0\u06f0\u06f0 \u0631\u06cc\u0627\u0644\n\u0634\u062e\u0635\u06cc');
  assertCleanUserReply(lastReply());
}

async function seedReminder({ code, key, title, timestamp = Date.now() + 3600000 }) {
  const reminder = {
    id: key,
    reminder_code: code,
    chatId: CHAT_ID,
    title,
    description: title,
    timestamp,
    status: 'pending',
    sent: false,
    timezone: 'Asia/Tehran',
    raw_text: title,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    history: []
  };
  await kv.put(key, JSON.stringify(reminder));
  await kv.put(`reminder-code:${CHAT_ID}:${code}`, key);
  sheets.addRow(REMINDERS, [code, title, '', '1405/03/25 \u0633\u0627\u0639\u062a 15:00', '', ACTIVE, title, reminder.created_at]);
}

async function sendTelegram(text) {
  const updateId = 12000 + telegramMessages.length;
  await handleTelegramUpdate({
    update_id: updateId,
    message: {
      message_id: updateId,
      chat: { id: CHAT_ID },
      text
    }
  }, env());
}

function env() {
  return {
    KV: kv,
    AUTHORIZED_CHAT_ID: CHAT_ID,
    OWNER_CHAT_ID: CHAT_ID,
    TELEGRAM_TOKEN: 'telegram-token',
    ACCOUNTING_CORE_MODE: 'shadow',
    GOOGLE_SHEET_ID: 'sheet-id',
    GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
    GOOGLE_PRIVATE_KEY: privateKeyPem
  };
}

function lastReply() {
  return telegramMessages.at(-1)?.text || '';
}

function assertCleanUserReply(text) {
  for (const forbidden of ['BOT ERROR', 'Trace:', 'trace_id', 'Stage:', 'Error Type:', 'stack', 'EntityTypes', 'RESOURCE_EXHAUSTED', '"error"', 'quota_limit_value']) {
    assert.ok(!String(text).includes(forbidden), `reply should not expose ${forbidden}`);
  }
}

function resetState() {
  Date.now = originalDateNow;
  kv.clear();
  sheets.reset();
  telegramMessages.length = 0;
}

function createBoundarySheets() {
  const rowsBySheet = new Map();
  seedRecords('ExchangeRates', CORE_EXCHANGE_RATES);
  seedRecords('Accounts', CORE_DEFAULT_ACCOUNTS.map(account => ({
    ...account,
    opening_balance: '10000000',
    opening_balance_irr: '100000000'
  })));
  let failUpdateQuota = false;
  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);
      if (method === 'GET') {
        if (href.includes('?fields=sheets.properties.title')) {
          return jsonResponse({ sheets: [REMINDERS, 'Logs', 'AccountingEntries', 'AuditTrail'].map(title => ({ properties: { title } })) });
        }
        return jsonResponse({ values: [getSheetHeaders(sheetName), ...(rowsBySheet.get(sheetName) || [])] });
      }
      if (method === 'PUT') {
        if (failUpdateQuota && sheetName === REMINDERS) {
          failUpdateQuota = false;
          return errorResponse(429, {
            error: {
              status: 'RESOURCE_EXHAUSTED',
              message: "Quota exceeded for quota metric 'Write requests' and limit 'Write requests per minute per user'"
            }
          });
        }
        const values = JSON.parse(body || '{}').values || [];
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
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
        return jsonResponse({ updates: { updatedRange: `${sheetName}!A${rows.length}:ZZ${rows.length}` } });
      }
      return jsonResponse({});
    },
    addRow(sheetName, row) {
      const rows = rowsBySheet.get(sheetName) || [];
      rows.push(row);
      rowsBySheet.set(sheetName, rows);
    },
    reset() {
      rowsBySheet.clear();
      seedRecords('ExchangeRates', CORE_EXCHANGE_RATES);
      seedRecords('Accounts', CORE_DEFAULT_ACCOUNTS.map(account => ({
        ...account,
        opening_balance: '10000000',
        opening_balance_irr: '100000000'
      })));
      failUpdateQuota = false;
    },
    failNextUpdateQuota() {
      failUpdateQuota = true;
    }
  };

  function seedRecords(sheetName, records) {
    const headers = getSheetHeaders(sheetName);
    rowsBySheet.set(sheetName, records.map(record => headers.map(header => record[header] ?? '')));
  }
}

function createMemoryKV() {
  const values = new Map();
  let failList = false;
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
      if (failList) throw new Error('KV list() limit exceeded for the day');
      return {
        keys: [...values.keys()]
          .filter(key => key.startsWith(prefix))
          .map(name => ({ name }))
      };
    },
    clear() {
      values.clear();
      failList = false;
    },
    failListWithQuota() {
      failList = true;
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
    status: 200,
    json: async () => value,
    text: async () => JSON.stringify(value)
  };
}

function errorResponse(status, value) {
  return {
    ok: false,
    status,
    json: async () => value,
    text: async () => JSON.stringify(value)
  };
}
