import assert from 'node:assert/strict';

const [{ handleReminders }] = await Promise.all([
  import('./reminders.js')
]);

const REMINDERS = 'Reminders';
const TELEGRAM_SEND_MESSAGES = [];
const SHEET_OPERATIONS = [];
const { privateKey } = await import('node:crypto');
const { generateKeyPairSync } = await import('node:crypto');
const generatedKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = generatedKey.privateKey.export({ type: 'pkcs8', format: 'pem' });

const originalFetch = globalThis.fetch;

globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  const method = String(options.method || 'GET').toUpperCase();
  if (href.includes('oauth2.googleapis.com/token')) {
    return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
  }
  if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
    TELEGRAM_SEND_MESSAGES.push(JSON.parse(options.body || '{}'));
    return jsonResponse({ ok: true, result: { message_id: TELEGRAM_SEND_MESSAGES.length } });
  }

  if (href.includes('sheets.googleapis.com')) {
    return sheets.handle(href, method, options.body);
  }

  return jsonResponse({});
};

const kv = createMemoryKV();
const sheets = createBoundarySheets();

await runAllTests();

async function runAllTests() {
  await testDueReminderSentWhenSheetRowActive();
  await testDueReminderNotSentWhenSheetRowMissing();
  await testDueReminderNotSentWhenSheetStatusDeleted();
  await testDueReminderNotSentWhenSheetStatusEdited();
  await testDueReminderNotSentWhenSheetStatusCompleted();
  console.log('reminder-delivery-reconciliation-tests: OK');
  cleanup();
}

async function testDueReminderSentWhenSheetRowActive() {
  resetState();
  const reminderId = 'reminder_1001';
  const now = Date.now() - 1000;
  await kv.put(reminderId, JSON.stringify({
    id: reminderId,
    reminder_code: reminderId,
    chatId: '1',
    title: 'یادآوری تست',
    description: 'متن تست',
    timestamp: now,
    status: 'pending',
    sent: false,
    sent_count: 0,
    snooze_count: 0,
    timezone: 'Asia/Tehran',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_sent_at: '',
    history: []
  }));

  sheets.setRows(REMINDERS, [
    ['کد یادآوری', 'عنوان / کار', 'شخص', 'تاریخ و ساعت یادآوری', 'توضیحات', 'وضعیت', 'متن اصلی', 'زمان ثبت'],
    [reminderId, 'یادآوری تست', '', '1402/01/01 ساعت 09:00', 'متن تست', 'فعال', 'یادآوری تست', new Date().toISOString()]
  ]);

  await handleReminders({ KV: kv, GOOGLE_SHEET_ID: 'sheet-id', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: privateKeyPem });

  assert.equal(TELEGRAM_SEND_MESSAGES.length, 1, 'Active reminder should be sent');
  const reminderRaw = await kv.get(reminderId);
  const reminder = JSON.parse(reminderRaw);
  assert.equal(reminder.sent, true, 'KV reminder should be marked sent');
  assert.equal(reminder.status, 'pending', 'KV reminder status should remain pending when successfully sent');
  assert.ok(reminder.last_sent_at, 'last_sent_at should be populated');
  assert.equal(sheets.appendTargets().includes('Logs'), false, 'Reminder delivery must not write Logs on normal success');
}

async function testDueReminderNotSentWhenSheetRowMissing() {
  resetState();
  const reminderId = 'reminder_1002';
  const now = Date.now() - 1000;
  await kv.put(reminderId, JSON.stringify({
    id: reminderId,
    reminder_code: reminderId,
    chatId: '1',
    title: 'یادآوری حذف شده',
    description: 'این باید ارسال نشود',
    timestamp: now,
    status: 'pending',
    sent: false,
    sent_count: 0,
    snooze_count: 0,
    timezone: 'Asia/Tehran',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_sent_at: '',
    history: []
  }));

  sheets.setRows(REMINDERS, [
    ['کد یادآوری', 'عنوان / کار', 'شخص', 'تاریخ و ساعت یادآوری', 'توضیحات', 'وضعیت', 'متن اصلی', 'زمان ثبت']
  ]);

  await handleReminders({ KV: kv, GOOGLE_SHEET_ID: 'sheet-id', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: privateKeyPem });

  assert.equal(TELEGRAM_SEND_MESSAGES.length, 0, 'Reminder with missing sheet row should not be sent');
  const reminder = JSON.parse(await kv.get(reminderId));
  assert.equal(reminder.status, 'cancelled', 'KV reminder should be cancelled when sheet row is missing');
}

async function testDueReminderNotSentWhenSheetStatusDeleted() {
  await deliveryBlockedByInactiveStatus('reminder_1003', 'حذف‌شده');
}

async function testDueReminderNotSentWhenSheetStatusEdited() {
  await deliveryBlockedByInactiveStatus('reminder_1004', 'اصلاح‌شده');
}

async function testDueReminderNotSentWhenSheetStatusCompleted() {
  await deliveryBlockedByInactiveStatus('reminder_1005', 'انجام‌شده');
}

async function deliveryBlockedByInactiveStatus(reminderId, status) {
  resetState();
  const now = Date.now() - 1000;
  await kv.put(reminderId, JSON.stringify({
    id: reminderId,
    reminder_code: reminderId,
    chatId: '1',
    title: `یادآوری ${status}`,
    description: 'این باید ارسال نشود',
    timestamp: now,
    status: 'pending',
    sent: false,
    sent_count: 0,
    snooze_count: 0,
    timezone: 'Asia/Tehran',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_sent_at: '',
    history: []
  }));

  sheets.setRows(REMINDERS, [
    ['کد یادآوری', 'عنوان / کار', 'شخص', 'تاریخ و ساعت یادآوری', 'توضیحات', 'وضعیت', 'متن اصلی', 'زمان ثبت'],
    [reminderId, `یادآوری ${status}`, '', '1402/01/01 ساعت 09:00', 'متن تست', status, `یادآوری ${status}`, new Date().toISOString()]
  ]);

  await handleReminders({ KV: kv, GOOGLE_SHEET_ID: 'sheet-id', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: privateKeyPem });

  assert.equal(TELEGRAM_SEND_MESSAGES.length, 0, `Reminder with status ${status} should not be sent`);
  const reminder = JSON.parse(await kv.get(reminderId));
  assert.equal(reminder.status, 'cancelled', `KV reminder should be cancelled when sheet status is ${status}`);
}

function resetState() {
  TELEGRAM_SEND_MESSAGES.length = 0;
  SHEET_OPERATIONS.length = 0;
  sheets.reset();
}

function cleanup() {
  globalThis.fetch = originalFetch;
}

function createMemoryKV() {
  const values = new Map();
  return {
    async put(key, value, options) {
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

function createBoundarySheets() {
  const rowsBySheet = new Map();
  const appendTargets = [];
  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);
      if (method === 'GET') {
        if (href.includes('?fields=sheets.properties.title')) {
          return jsonResponse({ sheets: [{ properties: { title: REMINDERS } }] });
        }
        return jsonResponse({ values: [getSheetHeaders(sheetName), ...(rowsBySheet.get(sheetName) || [])] });
      }
      if (method === 'PUT') {
        const values = JSON.parse(body || '{}').values || [];
        if (href.includes('!A1:')) {
          appendTargets.push(`HEADER_WRITE:${sheetName}`);
          return jsonResponse({});
        }
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
        const rows = rowsBySheet.get(sheetName) || [];
        if (rowNumber >= 2 && values[0]) rows[rowNumber - 2] = values[0];
        rowsBySheet.set(sheetName, rows);
        appendTargets.push(`UPDATE:${sheetName}`);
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
    setRows(sheetName, rows) {
      rowsBySheet.set(sheetName, rows.slice(1));
    },
    rows(sheetName) {
      return rowsBySheet.get(sheetName) || [];
    },
    reset() {
      rowsBySheet.clear();
      appendTargets.length = 0;
    },
    appendTargets() {
      return appendTargets.slice();
    }
  };
}

function sheetNameFromUrl(href) {
  const match = href.match(/\/values\/([^!?]+)!/);
  return match ? decodeURIComponent(match[1]) : '';
}

function getSheetHeaders(sheetName) {
  return [
    'کد یادآوری',
    'عنوان / کار',
    'شخص',
    'تاریخ و ساعت یادآوری',
    'توضیحات',
    'وضعیت',
    'متن اصلی',
    'زمان ثبت'
  ];
}

function jsonResponse(value) {
  return {
    ok: true,
    json: async () => value,
    text: async () => JSON.stringify(value)
  };
}
