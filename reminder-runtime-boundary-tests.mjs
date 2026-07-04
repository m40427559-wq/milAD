import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

const [
  { handleTelegramUpdate },
  { getSheetHeaders }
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
const ACCOUNTING_SHEETS = ['AccountingEntries'];
const LEGACY_ACCOUNTING_SHEETS = [
  'PersonalExpenses',
  'BusinessExpenses',
  'Income',
  'Debts',
  'Receivables',
  'AuditTrail'
];
const APPROVED_HEADERS = [
  'کد یادآوری',
  'عنوان / کار',
  'شخص',
  'تاریخ و ساعت یادآوری',
  'توضیحات',
  'وضعیت',
  'متن اصلی',
  'زمان ثبت'
];
const TEST_INPUT = '\u067e\u0633\u200c\u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u06f3 \u0639\u0635\u0631 \u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632 \u0628\u0647 \u0639\u0644\u06cc \u0632\u0646\u06af \u0628\u0632\u0646\u0645';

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
    update_id: 9201,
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
const appendTargets = sheets.appendTargets();
const appendedRow = reminderRows[0] || [];
const trace = JSON.parse(await kv.get('trace:last') || '{}');

console.log(JSON.stringify({
  ok: true,
  input: TEST_INPUT,
  parser_intent: trace.intent || '',
  target_sheet: REMINDERS,
  append_targets: appendTargets,
  metadata_reads: sheets.counters.metadataReads,
  header_writes: sheets.counters.headerWrites,
  batch_updates: sheets.counters.batchUpdates
}, null, 2));

assert.deepEqual(getSheetHeaders(REMINDERS), APPROVED_HEADERS);
assert.equal(trace.intent, 'REMINDER', 'parser should recognize the message as reminder');
assert.equal(reminderRows.length, 1, 'Reminders should receive exactly one row');
assert.deepEqual(appendTargets, [REMINDERS], 'successful reminder runtime should append only to Reminders');
assert.deepEqual(ACCOUNTING_SHEETS.map(sheetName => [sheetName, sheets.rows(sheetName).length]), ACCOUNTING_SHEETS.map(sheetName => [sheetName, 0]));
assert.deepEqual(LEGACY_ACCOUNTING_SHEETS.map(sheetName => [sheetName, sheets.rows(sheetName).length]), LEGACY_ACCOUNTING_SHEETS.map(sheetName => [sheetName, 0]));
assert.equal(sheets.rows('Logs').length, 0, 'Logs should receive zero rows for successful reminder parse');
assert.equal(sheets.counters.metadataReads, 0, 'metadata reads should stay at zero');
assert.equal(sheets.counters.headerWrites, 0, 'header writes should stay at zero');
assert.equal(sheets.counters.batchUpdates, 0, 'batchUpdate calls should stay at zero');
assert.equal(appendedRow.length, APPROVED_HEADERS.length);
assert.ok(appendedRow[0], 'first column should contain reminder code');
assert.equal(appendedRow[1], 'زنگ بزنم به علی', 'second column should contain reminder action/title');
assert.equal(appendedRow[2], 'علی', 'third column should contain extracted person');
assert.match(appendedRow[3], /^[\u06f0-\u06f9]{4}\/[\u06f0-\u06f9]{2}\/[\u06f0-\u06f9]{2} \u0633\u0627\u0639\u062a [\u06f0-\u06f9]{2}:[\u06f0-\u06f9]{2}$/u, 'fourth column should contain computed Persian date/time text');
assert.ok(appendedRow[3].includes('\u0633\u0627\u0639\u062a \u06f1\u06f5:\u06f0\u06f0'), 'date/time should store the resolved explicit time (\u06f3 \u0639\u0635\u0631 \u2192 15:00)');
assert.ok(!appendedRow[3].includes('\u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632'), 'date/time should not contain raw reminder text');
assert.equal(appendedRow[4], '', 'fifth column should be empty description when no explicit marker exists');
assert.equal(appendedRow[5], '\u0641\u0639\u0627\u0644', 'sixth column should be Persian status');
assert.equal(appendedRow[6], TEST_INPUT, 'seventh column should be raw_text');
assert.match(appendedRow[7], /^\d{4}-\d{2}-\d{2}T/, 'eighth column should be created_at timestamp');
assert.ok(telegramMessages.at(-1)?.text, 'Telegram reply should be sent');

const missingTime = await runReminderScenario('\u0641\u0631\u062f\u0627 \u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc');
assert.deepEqual(missingTime.sheets.appendTargets(), [], 'missing time should not append any rows');
assert.equal(missingTime.sheets.rows(REMINDERS).length, 0, 'missing time should not save to Reminders');
assert.equal(missingTime.telegramMessages.at(-1)?.text || '', 'ساعت یادآوری را بگو.\nمثلاً: ساعت ۳');

const timeOnly = await runReminderScenario('\u0633\u0627\u0639\u062a \u06f3 \u0639\u0635\u0631 \u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc');
assert.deepEqual(timeOnly.sheets.appendTargets(), [], 'missing date should not append any rows');
assert.equal(timeOnly.sheets.rows(REMINDERS).length, 0, 'missing date should not save to Reminders');
assert.equal(timeOnly.telegramMessages.at(-1)?.text || '', '\u062a\u0627\u0631\u06cc\u062e \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648.\n\u0645\u062b\u0644\u0627\u064b: \u0641\u0631\u062f\u0627 \u06cc\u0627 \u0634\u0646\u0628\u0647');

const missingBoth = await runReminderScenario('\u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc');
assert.deepEqual(missingBoth.sheets.appendTargets(), [], 'missing date and time should not append any rows');
assert.equal(missingBoth.sheets.rows(REMINDERS).length, 0, 'missing date and time should not save to Reminders');
assert.equal(missingBoth.telegramMessages.at(-1)?.text || '', 'زمان یادآوری را بگو.\nمثلاً: فردا ساعت ۳');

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

async function runReminderScenario(input) {
  const scenarioKv = createMemoryKV();
  const scenarioSheets = createBoundarySheets();
  const scenarioMessages = [];
  const previousFetch = globalThis.fetch;

  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = String(options.method || 'GET').toUpperCase();

    if (href.includes('oauth2.googleapis.com/token')) {
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
      scenarioMessages.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: { message_id: scenarioMessages.length } });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendChatAction')) {
      return jsonResponse({ ok: true, result: true });
    }

    if (href.includes('sheets.googleapis.com')) {
      return scenarioSheets.handle(href, method, options.body);
    }

    return jsonResponse({});
  };

  try {
    await handleTelegramUpdate({
      update_id: Math.floor(Math.random() * 1000000),
      message: {
        message_id: 1,
        chat: { id: '1' },
        text: input
      }
    }, {
      KV: scenarioKv,
      AUTHORIZED_CHAT_ID: '1',
      OWNER_CHAT_ID: '1',
      TELEGRAM_TOKEN: 'telegram-token',
      ACCOUNTING_CORE_MODE: 'shadow',
      GOOGLE_SHEET_ID: 'sheet-id',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKeyPem
    });
  } finally {
    globalThis.fetch = previousFetch;
  }

  return {
    kv: scenarioKv,
    sheets: scenarioSheets,
    telegramMessages: scenarioMessages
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
