import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import {
  formatJalaliDateTime,
  parseReminderDateTime
} from './reminders.js';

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

const TIME_ZONE = 'Asia/Tehran';
const BASE_TIME = Date.UTC(2026, 5, 12, 8, 30);
const REMINDERS = 'Reminders';

// Explicit dayparts / 24-hour times resolve directly — no auto AM or PM.
const cases = [
  ['امروز ساعت ده شب زنگ بزنم به علی', '۱۴۰۵/۰۳/۲۲ ساعت ۲۲:۰۰'],
  ['امروز ساعت ۳ عصر زنگ بزنم به علی', '۱۴۰۵/۰۳/۲۲ ساعت ۱۵:۰۰'],
  ['ده شب زنگ بزنم به علی', '۱۴۰۵/۰۳/۲۲ ساعت ۲۲:۰۰'],
  ['فردا ساعت ۸ صبح زنگ بزنم به علی', '۱۴۰۵/۰۳/۲۳ ساعت ۰۸:۰۰'],
  ['فردا ساعت ۱۵ زنگ بزنم به علی', '۱۴۰۵/۰۳/۲۳ ساعت ۱۵:۰۰']
];

for (const [input, expected] of cases) {
  const parsed = parseReminderDateTime(input, {
    now: BASE_TIME,
    timeZone: TIME_ZONE
  });
  assert.equal(parsed.matched, true, `${input} should parse`);
  assert.equal(formatJalaliDateTime(parsed.timestamp, TIME_ZONE), expected);
}

// A bare 1–12 hour without a daypart is ambiguous and must not become AM or PM.
const ambiguousCases = [
  ['امروز ساعت سه زنگ بزنم به علی', 3],
  ['فردا ساعت دو زنگ بزنم به علی', 2],
  ['پس‌فردا ساعت ۱۰ زنگ بزنم به علی', 10],
  ['ساعت دو زنگ بزنم به علی', 2]
];
for (const [input, hour] of ambiguousCases) {
  const parsed = parseReminderDateTime(input, { now: BASE_TIME, timeZone: TIME_ZONE });
  assert.equal(parsed.matched, false, `${input} must stay ambiguous`);
  assert.equal(parsed.reason, 'ambiguous_time', `${input} should report ambiguous_time`);
  assert.equal(parsed.ambiguous_hour, hour, `${input} keeps the bare hour`);
}

// An explicit-time reminder still creates exactly one row without KV.list().
const runtime = await runReminderScenario([textUpdate(9401, 1, 'امروز ساعت ده شب زنگ بزنم به علی')]);
assert.equal(runtime.kv.listCalls, 0, 'normal reminder creation should not call KV.list()');
assert.deepEqual(runtime.sheets.appendTargets(), [REMINDERS], 'normal reminder creation should append only to Reminders');
assert.equal(runtime.sheets.rows(REMINDERS).length, 1, 'Reminders should receive one row');

// Ambiguous bare time → buttons, zero rows, pending kept (#8, #9).
const ambiguous = await runReminderScenario([textUpdate(9501, 1, 'فردا ساعت ۳ زنگ بزنم به علی')]);
assert.deepEqual(ambiguous.sheets.appendTargets(), [], 'ambiguous time writes zero Reminder rows');
assert.equal(ambiguous.sheets.rows(REMINDERS).length, 0, 'no Reminder row before the period is resolved');
const ambiguousReply = ambiguous.telegramMessages.at(-1);
assert.deepEqual(ambiguousReply.reply_markup.inline_keyboard.flat().map(b => b.callback_data), ['remtime:v1:am', 'remtime:v1:pm'], 'clarification buttons are shown');
const ambiguousPending = JSON.parse(await ambiguous.kv.get('pending_1'));
assert.equal(ambiguousPending.kind, 'reminder_completion');
assert.equal(ambiguousPending.missing, 'ambiguous_time');
assert.equal(ambiguousPending.ambiguous_hour, 3);
assert.equal(ambiguous.callbackAnswers.length, 0, 'no callback yet');

// AM selection completes exactly one reminder at 03:00 (#10).
const amFlow = await runReminderScenario([
  textUpdate(9601, 1, 'فردا ساعت ۳ زنگ بزنم به علی'),
  callbackUpdate(9602, 2, 'remtime:v1:am')
]);
assert.deepEqual(amFlow.sheets.appendTargets(), [REMINDERS], 'AM selection saves exactly one reminder');
assert.equal(amFlow.callbackAnswers.length, 1, 'callback is acknowledged');
assert.equal(await amFlow.kv.get('pending_1'), null, 'pending cleared after AM selection');
assert.match(amFlow.sheets.reminderDateTime(0), /ساعت ۰۳:۰۰/);

// PM selection completes exactly one reminder at 15:00 (#11).
const pmFlow = await runReminderScenario([
  textUpdate(9701, 1, 'فردا ساعت ۳ زنگ بزنم به علی'),
  callbackUpdate(9702, 2, 'remtime:v1:pm')
]);
assert.deepEqual(pmFlow.sheets.appendTargets(), [REMINDERS], 'PM selection saves exactly one reminder');
assert.match(pmFlow.sheets.reminderDateTime(0), /ساعت ۱۵:۰۰/);

// Duplicate callback creates no second reminder (#12).
const duplicate = await runReminderScenario([
  textUpdate(9801, 1, 'فردا ساعت ۳ زنگ بزنم به علی'),
  callbackUpdate(9802, 2, 'remtime:v1:pm'),
  callbackUpdate(9803, 3, 'remtime:v1:pm')
]);
assert.equal(duplicate.sheets.rows(REMINDERS).length, 1, 'duplicate callback must not create a second reminder');
assert.equal(duplicate.callbackAnswers.length, 2, 'both callbacks are acknowledged');
assert.match(duplicate.telegramMessages.at(-1).text, /دیگر معتبر نیست/, 'stale duplicate fails safely');

// Stale callback with no pending fails safely (#13).
const stale = await runReminderScenario([callbackUpdate(9901, 1, 'remtime:v1:pm')]);
assert.equal(stale.sheets.rows(REMINDERS).length, 0, 'stale callback writes nothing');
assert.equal(stale.callbackAnswers.length, 1, 'stale callback is still acknowledged');
assert.match(stale.telegramMessages.at(-1).text, /دیگر معتبر نیست/, 'stale callback returns one concise message');

// Text fallback (daypart word) completes the same workflow (#14).
const textFallback = await runReminderScenario([
  textUpdate(9911, 1, 'فردا ساعت ۳ زنگ بزنم به علی'),
  textUpdate(9912, 2, 'عصر')
]);
assert.deepEqual(textFallback.sheets.appendTargets(), [REMINDERS], 'text daypart fallback saves one reminder');
assert.match(textFallback.sheets.reminderDateTime(0), /ساعت ۱۵:۰۰/);
assert.equal(await textFallback.kv.get('pending_1'), null, 'pending cleared after text fallback');

console.log(JSON.stringify({
  ok: true,
  cases: cases.length,
  ambiguous_cases: ambiguousCases.length,
  runtime_kv_list_calls: runtime.kv.listCalls,
  runtime_append_targets: runtime.sheets.appendTargets()
}, null, 2));

function textUpdate(updateId, messageId, text) {
  return { update_id: updateId, message: { message_id: messageId, chat: { id: '1' }, text } };
}

function callbackUpdate(updateId, messageId, data) {
  return { update_id: updateId, callback_query: { id: `cb-${updateId}`, from: { id: '1' }, data, message: { message_id: messageId, chat: { id: '1' } } } };
}

async function runReminderScenario(updates) {
  const kv = createListGuardKV();
  const sheets = createBoundarySheets();
  const telegramMessages = [];
  const callbackAnswers = [];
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

    if (href.includes('api.telegram.org/bot') && href.includes('/answerCallbackQuery')) {
      callbackAnswers.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: true });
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
    for (const update of updates) {
      await handleTelegramUpdate(update, {
        KV: kv,
        AUTHORIZED_CHAT_ID: '1',
        OWNER_CHAT_ID: '1',
        TELEGRAM_TOKEN: 'telegram-token',
        ACCOUNTING_CORE_MODE: 'shadow',
        GOOGLE_SHEET_ID: 'sheet-id',
        GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
        GOOGLE_PRIVATE_KEY: privateKeyPem
      });
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  return { kv, sheets, telegramMessages, callbackAnswers };
}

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

  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);
      if (method === 'GET') return jsonResponse({ values: rowsBySheet.get(sheetName) || [] });
      if (method === 'PUT') return jsonResponse({});
      if (method === 'POST' && href.includes(':batchUpdate')) return jsonResponse({});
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
    reminderDateTime(index) {
      // Column 4 (0-based 3) of the 8-column Reminders contract: تاریخ و ساعت یادآوری.
      const row = (rowsBySheet.get('Reminders') || [])[index] || [];
      return row[3] || '';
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
