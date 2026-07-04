import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

const [{ handleTelegramUpdate }, { getSheetHeaders }] = await Promise.all([
  import('./telegram.js'),
  import('./sheets.js')
]);

const REMINDERS = 'Reminders';
const ACCOUNTING_ENTRIES = 'AccountingEntries';
const FORBIDDEN_TARGETS = [
  'Logs',
  'AuditTrail',
  'AccountingEntries',
  'PersonalExpenses',
  'BusinessExpenses',
  'Income',
  'Debts',
  'Receivables'
];

const INPUT_TIME_ONLY = '\u0633\u0627\u0639\u062a \u06f8 \u0635\u0628\u062d \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc';
const INPUT_DATE_ONLY = '\u0627\u0645\u0631\u0648\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc';
const INPUT_COMPLETE = '\u0627\u0645\u0631\u0648\u0632 \u0633\u0627\u0639\u062a \u06f8 \u0635\u0628\u062d \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc';
const INPUT_ACTION_ONLY = '\u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc';
const INPUT_DATE_ONLY_MILAD = '\u0627\u0645\u0631\u0648\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0645\u06cc\u0644\u0627\u062f';
const INPUT_DATE_ONLY_HOSSEIN = '\u0627\u0645\u0631\u0648\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u062d\u0633\u06cc\u0646';
const FOLLOWUP_DATE = '\u0627\u0645\u0631\u0648\u0632';
const FOLLOWUP_TIME = '\u0633\u0627\u0639\u062a \u06f3 \u0639\u0635\u0631';
const FOLLOWUP_TIME_NIGHT = '\u06f1\u06f0 \u0634\u0628';
const FOLLOWUP_TIME_BARE = '\u06f2\u06f3';
const ACCOUNTING_INPUT = '\u0628\u0646\u0632\u06cc\u0646 60000 \u062a\u0648\u0645\u0627\u0646';
const PENDING_KEY = 'pending_1';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

const timeOnly = await runConversation([INPUT_TIME_ONLY]);
assert.deepEqual(timeOnly.sheets.appendTargets(), [], 'time-only incomplete reminder should write no Sheets rows');
assert.ok(await timeOnly.kv.get(PENDING_KEY), 'time-only incomplete reminder should store pending reminder');
assert.equal(timeOnly.kv.counters.list, 0, 'time-only incomplete reminder should not call KV.list');
assert.match(timeOnly.messages.at(-1)?.text || '', /\u062a\u0627\u0631\u06cc\u062e \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648/);

const dateOnly = await runConversation([INPUT_DATE_ONLY]);
assert.deepEqual(dateOnly.sheets.appendTargets(), [], 'date-only incomplete reminder should write no Sheets rows');
assert.ok(await dateOnly.kv.get(PENDING_KEY), 'date-only incomplete reminder should store pending reminder');
assert.equal(dateOnly.kv.counters.list, 0, 'date-only incomplete reminder should not call KV.list');
assert.match(dateOnly.messages.at(-1)?.text || '', /\u0633\u0627\u0639\u062a \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648/);

const completedFromTime = await runConversation([INPUT_TIME_ONLY, FOLLOWUP_DATE]);
assert.deepEqual(completedFromTime.sheets.appendTargets(), [REMINDERS], 'time-only pending completion should write only Reminders');
assert.equal(await completedFromTime.kv.get(PENDING_KEY), null, 'completed reminder should delete pending reminder');
assert.equal(completedFromTime.kv.counters.list, 0, 'pending completion should not call KV.list');
assertNoForbiddenRows(completedFromTime.sheets);

const completedFromDate = await runConversation([INPUT_DATE_ONLY, FOLLOWUP_TIME]);
assert.deepEqual(completedFromDate.sheets.appendTargets(), [REMINDERS], 'date-only pending completion should write only Reminders');
assert.equal(await completedFromDate.kv.get(PENDING_KEY), null, 'completed reminder should delete pending reminder');
assert.equal(completedFromDate.kv.counters.list, 0, 'date completion should not call KV.list');
assertNoForbiddenRows(completedFromDate.sheets);

const completedFromDateNight = await runConversation([INPUT_DATE_ONLY, FOLLOWUP_TIME_NIGHT]);
assert.deepEqual(completedFromDateNight.sheets.appendTargets(), [REMINDERS], 'night time follow-up should write only Reminders');
assert.equal(await completedFromDateNight.kv.get(PENDING_KEY), null, 'night time completion should delete pending reminder');
assert.equal(completedFromDateNight.kv.counters.list, 0, 'night time completion should not call KV.list');
assertNoForbiddenRows(completedFromDateNight.sheets);

const completedFromBareTime = await runConversation([INPUT_DATE_ONLY, FOLLOWUP_TIME_BARE]);
assert.deepEqual(completedFromBareTime.sheets.appendTargets(), [REMINDERS], 'bare numeric time follow-up should write only Reminders');
assert.equal(await completedFromBareTime.kv.get(PENDING_KEY), null, 'bare numeric time completion should delete pending reminder');
assert.equal(completedFromBareTime.kv.counters.list, 0, 'bare numeric time completion should not call KV.list');
assertNoForbiddenRows(completedFromBareTime.sheets);

const stillPendingAfterDate = await runConversation([INPUT_ACTION_ONLY, FOLLOWUP_DATE]);
assert.deepEqual(stillPendingAfterDate.sheets.appendTargets(), [], 'action plus date follow-up should remain incomplete without time');
assert.ok(await stillPendingAfterDate.kv.get(PENDING_KEY), 'action plus date follow-up should keep pending reminder');
assert.equal(stillPendingAfterDate.kv.counters.list, 0, 'action plus date follow-up should not call KV.list');
assert.match(stillPendingAfterDate.messages.at(-1)?.text || '', /\u0633\u0627\u0639\u062a \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648/);

const completedAfterDateThenTime = await runConversation([INPUT_ACTION_ONLY, FOLLOWUP_DATE, FOLLOWUP_TIME_NIGHT]);
assert.deepEqual(completedAfterDateThenTime.sheets.appendTargets(), [REMINDERS], 'action/date/time sequence should write only Reminders');
assert.equal(await completedAfterDateThenTime.kv.get(PENDING_KEY), null, 'action/date/time sequence should delete pending reminder');
assert.equal(completedAfterDateThenTime.kv.counters.list, 0, 'action/date/time sequence should not call KV.list');
assertNoForbiddenRows(completedAfterDateThenTime.sheets);

const completeReminder = await runConversation([INPUT_COMPLETE]);
assert.deepEqual(completeReminder.sheets.appendTargets(), [REMINDERS], 'complete reminder should write only Reminders');
assert.equal(completeReminder.kv.counters.list, 0, 'complete reminder should not call KV.list');
assertNoForbiddenRows(completeReminder.sheets);

const cleanContext = await runConversation([
  INPUT_DATE_ONLY,
  FOLLOWUP_TIME_NIGHT,
  INPUT_DATE_ONLY_MILAD,
  FOLLOWUP_TIME_NIGHT,
  INPUT_DATE_ONLY_HOSSEIN,
  FOLLOWUP_TIME_NIGHT
]);
assert.deepEqual(cleanContext.sheets.appendTargets(), [REMINDERS, REMINDERS, REMINDERS], 'three separate pending reminders should save three reminder rows');
assert.equal(await cleanContext.kv.get(PENDING_KEY), null, 'pending reminder should be clear after the last success');
assert.equal(cleanContext.kv.counters.list, 0, 'clean context scenario should not call KV.list');
assertNoForbiddenRows(cleanContext.sheets);
assertCleanReminderNames(cleanContext.sheets.rows(REMINDERS));

// Reminder routing must not intercept an accounting message, and this Reminder
// suite must not define the canonical accounting destination (that lives in
// accounting-write-evidence-tests). It only proves the negative + legacy = zero.
const accounting = await runConversation([ACCOUNTING_INPUT]);
assert.equal(accounting.sheets.rows(REMINDERS).length, 0, 'accounting message must not create a Reminder row');
assert.ok(!accounting.sheets.appendTargets().includes(REMINDERS), 'reminder routing must not intercept accounting input');
const accountingPendingRaw = await accounting.kv.get(PENDING_KEY);
const accountingPendingKind = accountingPendingRaw ? JSON.parse(accountingPendingRaw).kind : null;
assert.notEqual(accountingPendingKind, 'reminder_completion', 'accounting message must not create reminder pending state');
assert.equal(accounting.sheets.rows(ACCOUNTING_ENTRIES).length, 0, 'legacy AccountingEntries must receive zero rows');
assert.equal(accounting.sheets.rows('Logs').length, 0, 'successful accounting should not write Logs');
assert.equal(accounting.sheets.rows('AuditTrail').length, 0, 'successful accounting should not write AuditTrail');
assert.equal(accounting.kv.counters.list, 0, 'successful accounting should not call KV.list');

console.log(JSON.stringify({
  ok: true,
  pending_key: PENDING_KEY,
  scenarios: {
    time_only_targets: timeOnly.sheets.appendTargets(),
    date_only_targets: dateOnly.sheets.appendTargets(),
    completed_from_time_targets: completedFromTime.sheets.appendTargets(),
    completed_from_date_targets: completedFromDate.sheets.appendTargets(),
    completed_from_date_night_targets: completedFromDateNight.sheets.appendTargets(),
    completed_from_bare_time_targets: completedFromBareTime.sheets.appendTargets(),
    still_pending_after_date_targets: stillPendingAfterDate.sheets.appendTargets(),
    completed_after_date_then_time_targets: completedAfterDateThenTime.sheets.appendTargets(),
    complete_reminder_targets: completeReminder.sheets.appendTargets(),
    clean_context_targets: cleanContext.sheets.appendTargets(),
    accounting_targets: accounting.sheets.appendTargets()
  },
  kv_list_calls: {
    time_only: timeOnly.kv.counters.list,
    date_only: dateOnly.kv.counters.list,
    completed_from_time: completedFromTime.kv.counters.list,
    completed_from_date: completedFromDate.kv.counters.list,
    completed_from_date_night: completedFromDateNight.kv.counters.list,
    completed_from_bare_time: completedFromBareTime.kv.counters.list,
    still_pending_after_date: stillPendingAfterDate.kv.counters.list,
    completed_after_date_then_time: completedAfterDateThenTime.kv.counters.list,
    complete_reminder: completeReminder.kv.counters.list,
    clean_context: cleanContext.kv.counters.list,
    accounting: accounting.kv.counters.list
  }
}, null, 2));

async function runConversation(inputs) {
  const kv = createMemoryKV();
  const sheets = createBoundarySheets();
  const messages = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = String(options.method || 'GET').toUpperCase();

    if (href.includes('oauth2.googleapis.com/token')) {
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
      messages.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: { message_id: messages.length } });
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
    for (let index = 0; index < inputs.length; index += 1) {
      await handleTelegramUpdate({
        update_id: 9700 + index,
        message: {
          message_id: index + 1,
          chat: { id: '1' },
          text: inputs[index]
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
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  return { kv, sheets, messages };
}

function assertNoForbiddenRows(sheets) {
  for (const sheetName of FORBIDDEN_TARGETS) {
    assert.equal(sheets.rows(sheetName).length, 0, `${sheetName} should not receive rows`);
  }
}

function assertCleanReminderNames(rows) {
  const names = ['\u0639\u0644\u06cc', '\u0645\u06cc\u0644\u0627\u062f', '\u062d\u0633\u06cc\u0646'];
  assert.equal(rows.length, names.length, 'clean context test should have one row per name');
  rows.forEach((row, index) => {
    const description = row[1] || '';
    assert.ok(description.includes(names[index]), `row ${index + 1} should include only its own reminder name`);
    names
      .filter((_, otherIndex) => otherIndex !== index)
      .forEach(otherName => assert.ok(!description.includes(otherName), `row ${index + 1} should not leak ${otherName}`));
  });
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

function createMemoryKV() {
  const values = new Map();
  const counters = {
    get: 0,
    put: 0,
    delete: 0,
    list: 0
  };

  return {
    counters,
    async put(key, value) {
      counters.put += 1;
      values.set(key, value);
    },
    async get(key) {
      counters.get += 1;
      return values.get(key) || null;
    },
    async delete(key) {
      counters.delete += 1;
      values.delete(key);
    },
    async list() {
      counters.list += 1;
      throw new Error('KV.list should not be called during normal reminder runtime');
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
