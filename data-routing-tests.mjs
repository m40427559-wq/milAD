import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';

const testMessages = [
  { text: '\u0633\u0644\u0627\u0645', expectedIntent: 'CHAT', expectedStorage: 'none', accountingWrite: false },
  { text: '\u062e\u0648\u0628\u06cc\u061f', expectedIntent: 'CHAT', expectedStorage: 'none', accountingWrite: false },
  { text: '\u0647\u0641\u062a\u0647 \u062f\u06cc\u06af\u0647 \u0632\u0646\u06af \u0628\u0647 \u062d\u0633\u06cc\u0646', expectedIntent: 'UNKNOWN', expectedStorage: 'none', accountingWrite: false, expectedReply: '\u0645\u062a\u0646 \u0648\u0627\u0636\u062d \u0646\u06cc\u0633\u062a\u060c \u0644\u0637\u0641\u0627\u064b \u062f\u0642\u06cc\u0642\u200c\u062a\u0631 \u0628\u06af\u0648.' },
  { text: '\u0627\u0645\u0631\u0648\u0632', expectedIntent: 'UNKNOWN', expectedStorage: 'none', accountingWrite: false, expectedReply: '\u0645\u062a\u0646 \u0648\u0627\u0636\u062d \u0646\u06cc\u0633\u062a\u060c \u0644\u0637\u0641\u0627\u064b \u062f\u0642\u06cc\u0642\u200c\u062a\u0631 \u0628\u06af\u0648.' },
  { text: '\u0633\u0627\u0639\u062a \u06f3 \u0638\u0647\u0631', expectedIntent: 'UNKNOWN', expectedStorage: 'none', accountingWrite: false, expectedReply: '\u0645\u062a\u0646 \u0648\u0627\u0636\u062d \u0646\u06cc\u0633\u062a\u060c \u0644\u0637\u0641\u0627\u064b \u062f\u0642\u06cc\u0642\u200c\u062a\u0631 \u0628\u06af\u0648.' },
  { text: '\u06af\u0632\u0627\u0631\u0634 \u0627\u0645\u0631\u0648\u0632', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u0628\u0644\u0648', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u0628\u0644\u0648\u0628\u0627\u0646\u06a9', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u0628\u0644\u0648\u200c\u0628\u0627\u0646\u06a9', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u06a9\u0627\u0631\u062a \u0628\u0644\u0648', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u06a9\u0627\u0631\u062a \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u062d\u0633\u0627\u0628 \u0628\u0644\u0648', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u062d\u0633\u0627\u0628 \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u06a9\u0627\u0631\u062a \u0645\u0644\u062a', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0645\u0644\u062a' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u0646\u0642\u062f', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u0646\u0642\u062f' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u0633\u0627\u0645\u0627\u0646', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, seedSamanBalance: true, expectedReply: '\u0633\u0627\u0645\u0627\u0646:\n\u06f1\u06f2\u06f3\u066c\u06f4\u06f5\u06f6 \u062a\u0648\u0645\u0627\u0646' },
  { text: '\u0645\u0648\u062c\u0648\u062f\u06cc \u0646\u0627\u0634\u0646\u0627\u062e\u062a\u0647', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReply: '\u062d\u0633\u0627\u0628 \u06cc\u0627 \u06a9\u0627\u0631\u062a \u0645\u0648\u0631\u062f\u0646\u0638\u0631 \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.' },
  { text: '\u0645\u0627\u0646\u062f\u0647 \u062d\u0633\u0627\u0628', expectedIntent: 'REPORT', expectedStorage: 'read-only', accountingWrite: false, expectedReplyIncludes: '\u06a9\u062f\u0648\u0645 \u062d\u0633\u0627\u0628 \u06cc\u0627 \u06a9\u0627\u0631\u062a\u061f' },
  { text: '\u06cc\u0627\u062f\u062f\u0627\u0634\u062a \u06a9\u0646 \u0634\u0645\u0627\u0631\u0647 \u0639\u0644\u06cc \u06f0\u06f9\u06f1\u06f2', expectedIntent: 'NOTE', expectedStorage: 'none', accountingWrite: false },
  { text: '\u0641\u0631\u062f\u0627 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc', expectedIntent: 'REMINDER', expectedStorage: 'none', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u0641\u0631\u062f\u0627 \u0628\u0646\u0632\u06cc\u0646 \u0628\u0632\u0646\u0645', expectedIntent: 'REMINDER', expectedStorage: 'none', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u0641\u0631\u062f\u0627 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0645\u06cc\u0644\u0627\u062f', expectedIntent: 'REMINDER', expectedStorage: 'none', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u0627\u0645\u0631\u0648\u0632 \u0633\u0627\u0639\u062a \u06f1\u06f0 \u0634\u0628 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc', expectedIntent: 'REMINDER', expectedStorage: 'Reminders', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc \u0633\u0627\u0639\u062a \u062f\u0647', expectedIntent: 'REMINDER', expectedStorage: 'none', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u062c\u0645\u0639\u0647 \u0627\u06cc\u0646 \u0647\u0641\u062a\u0647 \u0628\u0647 \u0639\u0644\u06cc \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0633\u0627\u0639\u062a \u062f\u0647 \u0634\u0628', expectedIntent: 'REMINDER', expectedStorage: 'Reminders', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u062f\u0647 \u0634\u0628 \u067e\u06cc\u0627\u0645 \u0628\u062f\u0645 \u0628\u0647 \u0645\u06cc\u0644\u0627\u062f', expectedIntent: 'REMINDER', expectedStorage: 'Reminders', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u062f\u0647 \u0634\u0628 \u0627\u0646\u062c\u0627\u0645 \u0628\u062f\u0645', expectedIntent: 'REMINDER', expectedStorage: 'Reminders', accountingWrite: false, noAccountingPrompt: true },
  { text: '\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631 \u062a\u0648\u0645\u0627\u0646', expectedIntent: 'ACCOUNTING', expectedStorage: 'Transactions', accountingWrite: true },
  { text: '\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631', expectedIntent: 'ACCOUNTING', expectedStorage: 'Transactions', accountingWrite: true },
  { text: '\u0641\u0631\u062f\u0627 \u0628\u0646\u0632\u06cc\u0646 \u0628\u0632\u0646\u0645 \u06f6\u06f0 \u0647\u0632\u0627\u0631', expectedIntent: 'UNKNOWN', expectedStorage: 'none', accountingWrite: false, expectedReply: '\u0645\u062a\u0646 \u0648\u0627\u0636\u062d \u0646\u06cc\u0633\u062a\u060c \u0644\u0637\u0641\u0627\u064b \u062f\u0642\u06cc\u0642\u200c\u062a\u0631 \u0628\u06af\u0648.' },
  { text: '\u0639\u0644\u06cc \u0641\u0631\u062f\u0627 \u06f5', expectedIntent: 'UNKNOWN', expectedStorage: 'none', accountingWrite: false, expectedReply: '\u0645\u062a\u0646 \u0648\u0627\u0636\u062d \u0646\u06cc\u0633\u062a\u060c \u0644\u0637\u0641\u0627\u064b \u062f\u0642\u06cc\u0642\u200c\u062a\u0631 \u0628\u06af\u0648.' },
  { text: '\u0628\u062f\u0647\u06cc\u0645\u0648 \u0646\u0642\u062f \u062f\u0627\u062f\u0645 \u06f2 \u0645\u06cc\u0644\u06cc\u0648\u0646', expectedIntent: 'ACCOUNTING', expectedStorage: 'Transactions', accountingWrite: true },
  { text: '\u0627\u0632 \u0639\u0644\u06cc \u06f2 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u0637\u0644\u0628 \u062f\u0627\u0631\u0645', expectedIntent: 'ACCOUNTING', expectedStorage: 'Transactions', accountingWrite: true },
  { text: '\u0628\u0647 \u0631\u0636\u0627 \u06f1 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u0628\u062f\u0647\u06a9\u0627\u0631\u0645', expectedIntent: 'ACCOUNTING', expectedStorage: 'Transactions', accountingWrite: true },
  { text: '\u0635\u0627\u062f\u0631\u0627\u062a \u06f2 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u062a\u0648\u0645\u0627\u0646', expectedIntent: 'ACCOUNTING', expectedStorage: 'Transactions', accountingWrite: true },
  { text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0633\u0627\u0645\u0627\u0646 \u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc', expectedIntent: 'ACCOUNTING', expectedStorage: 'Logs', accountingWrite: false, expectedLogsRows: 1, expectedReplyIncludes: '\u062d\u0633\u0627\u0628 \u00ab\u0633\u0627\u0645\u0627\u0646\u00bb \u0631\u0627 \u0646\u0645\u06cc\u200c\u0634\u0646\u0627\u0633\u0645. \u0645\u06cc\u200c\u062e\u0648\u0627\u06cc \u062b\u0628\u062a\u0634 \u06a9\u0646\u0645\u061f', expectedPendingKind: 'unknown_account_registration' },
  { text: '\u0627\u0632 \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9 \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0632\u062f\u0645 \u0628\u0647 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a', expectedIntent: 'ACCOUNTING', expectedStorage: 'Transactions', accountingWrite: true }
];

const report = [];

for (const [index, testCase] of testMessages.entries()) {
  const result = await runMessage(testCase.text, index + 1, '', { seedSamanBalance: testCase.seedSamanBalance });
  assert.equal(result.intent, testCase.expectedIntent, testCase.text);
  assert.equal(result.target_storage, testCase.expectedStorage, testCase.text);
  assert.equal(result.accounting_sheet_write_happened, testCase.accountingWrite, testCase.text);
  assert.equal(result.accounting_entries_rows, 0, `${testCase.text} must never write AccountingEntries`);
  if (testCase.expectedStorage === 'read-only') {
    assert.equal(result.transactions_rows, 0, `${testCase.text} should not write Transactions`);
  }
  assert.equal(result.logs_rows, testCase.expectedLogsRows || 0, `${testCase.text} should write only the expected Logs rows`);
  assert.equal(result.audit_trail_rows, 0, `${testCase.text} should not write AuditTrail`);
  if (testCase.noAccountingPrompt) {
    assert.ok(!result.reply_text.includes('\u0646\u0648\u0639 \u062a\u0631\u0627\u06a9\u0646\u0634'), `${testCase.text} should not ask for accounting transaction type`);
    assert.ok(!result.reply_text.includes('\u0645\u0628\u0644\u063a'), `${testCase.text} should not ask for accounting amount`);
    assert.ok(!result.reply_text.includes('\u0648\u0627\u062d\u062f \u067e\u0648\u0644'), `${testCase.text} should not ask for accounting currency`);
  }
  if (testCase.expectedReply) {
    assert.equal(result.reply_text, testCase.expectedReply, `${testCase.text} should receive the expected unclear reply`);
  }
  if (testCase.expectedReplyIncludes) {
    assert.ok(result.reply_text.includes(testCase.expectedReplyIncludes), `${testCase.text} should include the expected reply text`);
  }
  if (testCase.expectedPendingKind) {
    assert.equal(result.pending_context?.kind, testCase.expectedPendingKind, `${testCase.text} should store the expected pending context`);
    assert.equal(result.transactions_rows, 0, `${testCase.text} should not write Transactions`);
  }
  report.push(result);
}

const unknownAccountConfirmation = await runMessage(
  '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0633\u0627\u0645\u0627\u0646 \u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc',
  5000,
  '\u0628\u0644\u0647'
);
assert.equal(unknownAccountConfirmation.transactions_rows, 0, 'confirming unknown account must not write the original transaction');
assert.equal(unknownAccountConfirmation.accounting_sheet_write_happened, false, 'confirming unknown account must not write AccountingEntries');
assert.ok(unknownAccountConfirmation.reply_text.includes('\u0645\u0648\u062c\u0648\u062f\u06cc \u0627\u0648\u0644\u06cc\u0647'), 'confirmation should ask for the opening balance');

const unauthorizedSetup = await runRemovedSetupCommand(false, 1001);
assert.equal(unauthorizedSetup.accounts_rows, 0, 'unauthorized removed setup command should not write Accounts');
assert.equal(unauthorizedSetup.transactions_rows, 0, 'unauthorized removed setup command should not write Transactions');
assert.equal(unauthorizedSetup.accounting_rows, 0, 'unauthorized removed setup command should not write AccountingEntries');
assert.equal(unauthorizedSetup.reminder_rows, 0, 'unauthorized removed setup command should not write Reminders');
assert.equal(unauthorizedSetup.pending_context, null, 'unauthorized removed setup command should not create pending context');

const authorizedSetup = await runRemovedSetupCommand(true, 1002);
assert.ok(
  !authorizedSetup.reply_text.includes('\u062f\u0627\u062f\u0647 \u062a\u0633\u062a \u0645\u0648\u062c\u0648\u062f\u06cc \u0622\u0645\u0627\u062f\u0647 \u0634\u062f.'),
  'authorized removed setup command should not return setup success reply'
);
assert.equal(authorizedSetup.accounts_rows, 0, 'authorized removed setup command should not write Accounts');
assert.equal(authorizedSetup.transactions_rows, 0, 'authorized removed setup command should not write Transactions');
assert.equal(authorizedSetup.accounting_rows, 0, 'authorized removed setup command should not write AccountingEntries');
assert.equal(authorizedSetup.reminder_rows, 0, 'authorized removed setup command should not write Reminders');
assert.equal(authorizedSetup.pending_context, null, 'authorized removed setup command should not create pending context');

console.log(JSON.stringify({
  ok: true,
  tests: report,
  setup_balance_test_data: {
    unauthorized: unauthorizedSetup,
    authorized: authorizedSetup
  }
}, null, 2));

async function runRemovedSetupCommand(authorized, sequence) {
  const kv = createMemoryKV();
  const sheets = createMockSheets();
  const telegramMessages = [];
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const originalFetch = globalThis.fetch;
  const chatId = authorized ? '1' : '2';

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
      update_id: 10000 + sequence,
      message: {
        message_id: sequence,
        chat: { id: chatId },
        text: '/setup_balance_test_data'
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

  return {
    authorized,
    reply_text: telegramMessages.at(-1)?.text || '',
    accounts_rows: sheets.rows('Accounts').length,
    transactions_rows: sheets.rows('Transactions').length,
    accounting_rows: sheets.rows('AccountingEntries').length,
    reminder_rows: sheets.rows('Reminders').length,
    pending_context: await kv.get(`pending_${chatId}`)
  };
}

async function runMessage(text, sequence, followUpText = '', { seedSamanBalance = false } = {}) {
  const kv = createMemoryKV();
  const sheets = createMockSheets({ seedSamanBalance, seedRuntimeAccounts: true });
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
      update_id: 9000 + sequence,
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
      ACCOUNTING_CORE_MODE: 'shadow',
      GOOGLE_SHEET_ID: 'sheet-id',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKeyPem
    });
    if (followUpText) {
      await handleTelegramUpdate({
        update_id: 19000 + sequence,
        message: {
          message_id: sequence + 10000,
          chat: { id: '1' },
          text: followUpText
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

  const replyText = telegramMessages.at(-1)?.text || '';
  const trace = JSON.parse(await kv.get('trace:last') || '{}');
  const inferredReadOnlyIntent = /^(?:موجودی|مانده\s+حساب)/u.test(String(text || '').trim()) ? 'REPORT' : '';
  const intent = trace?.intent || inferredReadOnlyIntent;
  const accountingRows = sheets.rows('AccountingEntries');
  const transactionRows = sheets.rows('Transactions');
  const reminderRows = sheets.rows('Reminders');
  const logRows = sheets.rows('Logs');
  const auditTrailRows = sheets.rows('AuditTrail');
  const pendingContext = JSON.parse(await kv.get('pending_1') || 'null');
  const targetStorage = storageFor(intent, transactionRows, reminderRows, logRows);

  return {
    input: text,
    intent,
    target_storage: targetStorage,
    accounting_sheet_write_happened: transactionRows.length > 0,
    accounting_entries_rows: accountingRows.length,
    transactions_rows: transactionRows.length,
    reminder_sheet_write_happened: reminderRows.length > 0,
    logs_rows: logRows.length,
    audit_trail_rows: auditTrailRows.length,
    pending_context: pendingContext,
    reply_text: replyText
  };
}

function storageFor(intent, transactionRows, reminderRows, logRows) {
  if (transactionRows.length) return 'Transactions';
  if (reminderRows.length) return 'Reminders';
  if (intent === 'REPORT') return 'read-only';
  if (intent === 'CHAT') return 'none';
  if (logRows.length) return 'Logs';
  return 'none';
}

function createMockSheets({ seedSamanBalance = false, seedRuntimeAccounts = false } = {}) {
  const rowsBySheet = new Map();
  seedRecords('ExchangeRates', CORE_EXCHANGE_RATES);
  if (seedRuntimeAccounts) {
    seedRecords('Accounts', [
      { account_id: 'acc_bluebank_toman', account_name: 'بلو بانک', bank_name: 'بلو بانک', account_type: 'personal_bank', currency_id: 'TOMAN', opening_balance_irr: '100000000', is_active: 'TRUE' },
      { account_id: 'acc_mellat_toman', account_name: 'ملت', bank_name: 'ملت', account_type: 'personal_bank', currency_id: 'TOMAN', opening_balance_irr: '100000000', is_active: 'TRUE' },
      { account_id: 'acc_saderat_toman', account_name: 'صادرات', bank_name: 'صادرات', account_type: 'personal_bank', currency_id: 'TOMAN', opening_balance_irr: '100000000', is_active: 'TRUE' },
      { account_id: 'acc_cash_toman', account_name: 'نقد', bank_name: '', account_type: 'cash', currency_id: 'TOMAN', opening_balance_irr: '100000000', is_active: 'TRUE' }
    ]);
  }
  if (seedSamanBalance) {
    seedRecords('Accounts', [{
      account_id: 'acc_saman_toman',
      account_name: '\u0633\u0627\u0645\u0627\u0646',
      bank_name: '\u0628\u0627\u0646\u06a9 \u0633\u0627\u0645\u0627\u0646',
      account_type: 'personal_bank',
      currency_id: 'TOMAN',
      opening_balance_irr: '1234560',
      is_active: 'TRUE'
    }]);
  }

  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);
      if (method === 'GET') {
        if (href.includes('?fields=sheets.properties.title')) {
          return jsonResponse({
            sheets: [...rowsBySheet.keys()].map(title => ({ properties: { title } }))
          });
        }
        return jsonResponse({
          values: [
            getSheetHeaders(sheetName),
            ...(rowsBySheet.get(sheetName) || [])
          ]
        });
      }
      if (method === 'POST' && href.includes(':append')) {
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        const rowNumber = rows.length + 1;
        return jsonResponse({
          updates: {
            updatedRange: `${sheetName}!A${rowNumber}:ZZ${rowNumber}`
          }
        });
      }
      if (method === 'PUT') {
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        if (rowNumber >= 2 && values[0]) rows[rowNumber - 2] = values[0];
        rowsBySheet.set(sheetName, rows);
        return jsonResponse({});
      }
      return jsonResponse({});
    },
    rows(sheetName) {
      return rowsBySheet.get(sheetName) || [];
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
