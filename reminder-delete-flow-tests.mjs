import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { handleReminders } from './reminders.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';

const REMINDERS = 'Reminders';
const LOGS = 'Logs';
const DELETED = '\u062d\u0630\u0641\u200c\u0634\u062f\u0647';
const ACTIVE = '\u0641\u0639\u0627\u0644';
const CONFIRM_DELETE_ALL = '\u0628\u0644\u0647 \u0647\u0645\u0647 \u0631\u0627 \u062d\u0630\u0641 \u06a9\u0646';
const CHAT_ID = '1';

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
  await testDeleteByCode();
  await testDeleteByLegacyIdWithPendingReminder();
  await testDeleteByDeliveryId();
  await testExactDeleteByLongIdDoesNotListKv();
  await testExactDeleteByLongIdNoHeaderSetup();
  await testExactDeleteSheetsQuotaError();
  await testDeleteByTitleSingleConfirmation();
  await testDeleteByPersonMultipleSelection();
  await testDeleteByDateSingleConfirmation();
  await testUnknownDeleteCodeDoesNotAskForDateTime();
  await testBulkDeleteKvListQuotaError();
  await testDeleteTitleNotFound();
  await testDeleteDateNotFound();
  await testDeleteAllNoActiveNotFound();
  await testDeleteAllRequiresConfirmationAndCancel();
  await testDeleteAllYadavarVariantRequiresConfirmation();
  await testDeleteAllConfirmed();
  await testDuplicateIgnoredAfterDelete();
  await testNormalReminderAndAccountingStillWork();
  await testUnclearTextReply();
} finally {
  Date.now = originalDateNow;
  globalThis.fetch = originalFetch;
}

console.log(JSON.stringify({
  ok: true,
  tests: [
    'delete_by_code',
    'delete_by_legacy_id_with_pending_reminder',
    'delete_by_delivery_id',
    'exact_delete_by_long_id_no_kv_list',
    'exact_delete_by_long_id_no_header_setup',
    'exact_delete_sheets_quota_error',
    'delete_by_title_single_confirmation',
    'delete_by_person_multiple_selection',
    'delete_by_date_single_confirmation',
    'unknown_delete_code_no_datetime_prompt',
    'bulk_delete_kv_list_quota_error',
    'delete_title_not_found',
    'delete_date_not_found',
    'delete_all_no_active_not_found',
    'delete_all_confirmation_cancel',
    'delete_all_yadavar_variant',
    'delete_all_confirmed',
    'duplicate_ignored_after_delete',
    'normal_reminder_accounting',
    'unclear_text'
  ]
}, null, 2));

async function testDeleteByCode() {
  resetState();
  await seedReminder({ code: '2847', key: 'reminder_seed_2847', title: '\u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc' });

  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u06f2\u06f8\u06f4\u06f7');

  const rows = sheets.rows(REMINDERS);
  assert.equal(rows[0][5], DELETED, 'delete by code should mark sheet row deleted');
  assert.equal(await kv.get('reminder_seed_2847'), null, 'delete by code should remove active KV reminder');
  assert.match(lastReply(), /\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u062f/);
  assert.match(lastReply(), /\u06f2\u06f8\u06f4\u06f7/);

  telegramMessages.length = 0;
  await handleReminders(env());
  assert.equal(telegramMessages.length, 0, 'deleted reminder should not be delivered later');
}

async function testDeleteByLegacyIdWithPendingReminder() {
  resetState();
  const legacyId = 'reminder_1781472946806';
  await seedReminder({ code: legacyId, key: legacyId, title: '\u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc' });
  await kv.put(`pending_${CHAT_ID}`, JSON.stringify({
    kind: 'reminder_completion',
    raw_text: '\u0641\u0631\u062f\u0627 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc',
    missing: 'missing_time'
  }));

  await sendTelegram(`\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc ${legacyId}`);

  assert.equal(sheets.rows(REMINDERS)[0][5], DELETED, 'legacy id delete should mark sheet row deleted');
  assert.equal(await kv.get(legacyId), null, 'legacy id delete should remove KV reminder');
  assert.match(lastReply(), /\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u062f/);
  assert.ok(lastReply().includes(`\u06a9\u062f: ${legacyId}`), 'legacy id should remain readable in reply');
  assert.ok(!lastReply().includes('\u0633\u0627\u0639\u062a'), 'delete command must not ask for reminder time');
  assert.ok(!lastReply().includes('\u062a\u0627\u0631\u06cc\u062e'), 'delete command must not ask for reminder date');
}

async function testDeleteByDeliveryId() {
  resetState();
  const deliveryId = 'rem_1781476209368_067476';
  await seedReminder({ code: deliveryId, key: deliveryId, title: '\u062a\u0645\u0627\u0633 \u0628\u0627 \u062d\u0633\u06cc\u0646' });

  await sendTelegram(`\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc ${deliveryId}`);

  assert.equal(sheets.rows(REMINDERS)[0][5], DELETED, 'delivery id delete should mark sheet row deleted');
  assert.equal(await kv.get(deliveryId), null, 'delivery id delete should remove KV reminder');
  assert.ok(lastReply().includes(`\u06a9\u062f: ${deliveryId}`), 'delivery id should remain readable in reply');
}

async function testExactDeleteByLongIdDoesNotListKv() {
  resetState();
  const legacyId = 'reminder_1781472946806';
  await seedReminder({ code: legacyId, key: legacyId, title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc' });

  await sendTelegram(`\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc ${legacyId}`);

  assert.equal(kv.listCalls(), 0, 'exact long-id delete must not call KV.list');
  assert.equal(sheets.rows(REMINDERS)[0][5], DELETED, 'exact long-id delete should mark sheet row deleted');
  assert.equal(await kv.get(legacyId), null, 'exact long-id delete should remove KV reminder');
}

async function testExactDeleteByLongIdNoHeaderSetup() {
  resetState();
  const legacyId = 'reminder_1781472946806';
  await seedReminder({ code: legacyId, key: legacyId, title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc' });

  await sendTelegram(`\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc ${legacyId}`);

  const operations = sheets.operations();
  assert.deepEqual(operations, ['UPDATE:Reminders'], 'exact delete should only update the matching Reminders row');
  assert.ok(!operations.some(operation => operation.startsWith('HEADER:')), 'exact delete must not write headers');
  assert.ok(!operations.some(operation => operation.includes('EntityTypes')), 'exact delete must not touch EntityTypes');
  assert.ok(!operations.includes('BATCH_UPDATE'), 'exact delete must not call batchUpdate/setup');
  assert.equal(sheets.rows(LOGS).length, 0, 'exact delete should not write Logs');
  assert.equal(sheets.rows('AuditTrail').length, 0, 'exact delete should not write AuditTrail');
}

async function testExactDeleteSheetsQuotaError() {
  resetState();
  const legacyId = 'reminder_1781472946806';
  await seedReminder({ code: legacyId, key: legacyId, title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc' });
  sheets.failNextUpdateQuota();

  await sendTelegram(`\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc ${legacyId}`);

  assert.equal(lastReply(), '\u0641\u0639\u0644\u0627\u064b \u0645\u062d\u062f\u0648\u062f\u06cc\u062a Google Sheets \u067e\u0631 \u0634\u062f\u0647.\n\u06cc\u06a9 \u062f\u0642\u06cc\u0642\u0647 \u062f\u06cc\u06af\u0631 \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062a\u062d\u0627\u0646 \u06a9\u0646.');
  assert.ok(!lastReply().includes('BOT ERROR'), 'Sheets quota should not expose BOT ERROR');
  assertNoDateTimePrompt();
  assert.equal(sheets.rows(REMINDERS)[0][5], ACTIVE, 'quota failure should leave sheet row active');
  assert.ok(await kv.get(legacyId), 'quota failure should not remove KV reminder before sheet update succeeds');
  assert.equal(sheets.rows(LOGS).length, 0, 'quota failure should not write Logs');
  assert.equal(sheets.rows('AuditTrail').length, 0, 'quota failure should not write AuditTrail');
}

async function testDeleteByTitleSingleConfirmation() {
  resetState();
  await seedReminder({ code: '6666', key: 'reminder_seed_6666', title: '\u062f\u0627\u062f\u06af\u0627\u0647' });

  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062f\u0627\u062f\u06af\u0627\u0647');
  assert.match(lastReply(), /\u0627\u06cc\u0646 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u0648\u062f/);
  assert.equal(sheets.rows(REMINDERS)[0][5], ACTIVE, 'title match should wait for confirmation');

  await sendTelegram('\u0628\u0644\u0647 \u062d\u0630\u0641 \u06a9\u0646');
  assert.equal(sheets.rows(REMINDERS)[0][5], DELETED, 'title confirmation should delete reminder');
  assert.equal(await kv.get('reminder_seed_6666'), null, 'title confirmation should remove KV reminder');
}

async function testDeleteByPersonMultipleSelection() {
  resetState();
  await seedReminder({ code: '7771', key: 'reminder_seed_7771', title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc', person: '\u0639\u0644\u06cc' });
  await seedReminder({ code: '7772', key: 'reminder_seed_7772', title: '\u067e\u06cc\u0627\u0645 \u0628\u0647 \u0639\u0644\u06cc', person: '\u0639\u0644\u06cc' });

  await sendTelegram('\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627\u06cc \u0639\u0644\u06cc \u0631\u0648 \u062d\u0630\u0641 \u06a9\u0646');
  assert.match(lastReply(), /\u0686\u0646\u062f \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u067e\u06cc\u062f\u0627 \u06a9\u0631\u062f\u0645/);
  assert.match(lastReply(), /\u0634\u0645\u0627\u0631\u0647 \u0645\u0648\u0631\u062f \u0631\u0627 \u0628\u0641\u0631\u0633\u062a/);

  await sendTelegram('\u06f2');
  assert.equal(sheets.rows(REMINDERS)[0][5], ACTIVE, 'selection should not delete first reminder');
  assert.equal(sheets.rows(REMINDERS)[1][5], DELETED, 'selection should delete chosen reminder');
  assert.ok(await kv.get('reminder_seed_7771'), 'selection should keep unchosen KV reminder');
  assert.equal(await kv.get('reminder_seed_7772'), null, 'selection should remove chosen KV reminder');
}

async function testDeleteByDateSingleConfirmation() {
  resetState();
  Date.now = () => 1781438400000;
  await seedReminder({
    code: '8888',
    key: 'reminder_seed_8888',
    title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc',
    timestamp: 1781524800000
  });

  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627\u06cc \u0641\u0631\u062f\u0627');
  assert.match(lastReply(), /\u0627\u06cc\u0646 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u0648\u062f/);
  assert.equal(sheets.rows(REMINDERS)[0][5], ACTIVE, 'date match should wait for confirmation');

  await sendTelegram('\u0628\u0644\u0647 \u062d\u0630\u0641 \u06a9\u0646');
  assert.equal(sheets.rows(REMINDERS)[0][5], DELETED, 'date confirmation should delete reminder');
  assert.equal(await kv.get('reminder_seed_8888'), null, 'date confirmation should remove KV reminder');
}

async function testUnknownDeleteCodeDoesNotAskForDateTime() {
  resetState();
  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u06f2\u06f8\u06f4\u06f7');

  assert.equal(kv.listCalls(), 0, 'unknown exact numeric code delete must not call KV.list');
  assert.equal(lastReply(), '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0628\u0627 \u0627\u06cc\u0646 \u06a9\u062f \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.');
  assertNoDateTimePrompt();
  assertNoBusinessWrites();
  assertNoAppKvWrites();
}

async function testBulkDeleteKvListQuotaError() {
  resetState();
  kv.failListWithQuota();

  await sendTelegram('\u062d\u0630\u0641 \u06a9\u0644 \u06cc\u0627\u062f\u0622\u0648\u0631\u0647\u0627');

  assert.equal(lastReply(), '\u0641\u0639\u0644\u0627\u064b \u0627\u0645\u06a9\u0627\u0646 \u0628\u0631\u0631\u0633\u06cc \u0647\u0645\u0647 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627 \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.\n\u0628\u0639\u062f\u0627\u064b \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062a\u062d\u0627\u0646 \u06a9\u0646 \u06cc\u0627 \u0628\u0627 \u06a9\u062f \u062d\u0630\u0641 \u06a9\u0646.');
  assert.ok(!lastReply().includes('BOT ERROR'), 'KV list quota should not expose BOT ERROR');
  assertNoDateTimePrompt();
  assertNoBusinessWrites();
}

async function testDeleteTitleNotFound() {
  resetState();
  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc');

  assert.equal(lastReply(), '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0628\u0627 \u0627\u06cc\u0646 \u0639\u0646\u0648\u0627\u0646 \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.');
  assertNoDateTimePrompt();
  assertNoBusinessWrites();
  assertNoAppKvWrites();
}

async function testDeleteDateNotFound() {
  resetState();
  await sendTelegram('\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627\u06cc \u0641\u0631\u062f\u0627');

  assert.equal(lastReply(), '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0641\u0639\u0627\u0644\u06cc \u0628\u0631\u0627\u06cc \u0627\u06cc\u0646 \u062a\u0627\u0631\u06cc\u062e \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.');
  assertNoDateTimePrompt();
  assertNoBusinessWrites();
  assertNoAppKvWrites();
}

async function testDeleteAllNoActiveNotFound() {
  resetState();
  await sendTelegram('\u062d\u0630\u0641 \u06a9\u0644 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627');

  assert.equal(lastReply(), '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0641\u0639\u0627\u0644\u06cc \u0628\u0631\u0627\u06cc \u062d\u0630\u0641 \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.');
  assertNoDateTimePrompt();
  assertNoBusinessWrites();
  assertNoAppKvWrites();
}

async function testDeleteAllRequiresConfirmationAndCancel() {
  resetState();
  await seedReminder({ code: '1111', key: 'reminder_seed_1111', title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc' });
  await seedReminder({ code: '2222', key: 'reminder_seed_2222', title: '\u0632\u0646\u06af \u0628\u0647 \u0645\u06cc\u0644\u0627\u062f' });

  await sendTelegram('\u062d\u0630\u0641 \u06a9\u0644 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627');
  assert.match(lastReply(), /\u06f2 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0641\u0639\u0627\u0644 \u067e\u06cc\u062f\u0627 \u0634\u062f/);
  assert.match(lastReply(), /\u0647\u0645\u0647 \u062d\u0630\u0641 \u0634\u0648\u0646\u062f/);
  assert.equal(sheets.rows(REMINDERS).filter(row => row[5] === DELETED).length, 0, 'delete all should not delete before confirmation');

  await sendTelegram('\u0646\u0647');
  assert.equal(lastReply(), '\u062d\u0630\u0641 \u0627\u0646\u062c\u0627\u0645 \u0646\u0634\u062f.');
  assert.equal(sheets.rows(REMINDERS).filter(row => row[5] === DELETED).length, 0, 'cancel reply should not delete anything');
  assert.ok(await kv.get('reminder_seed_1111'), 'cancel should keep first KV reminder');
  assert.ok(await kv.get('reminder_seed_2222'), 'cancel should keep second KV reminder');
}

async function testDeleteAllYadavarVariantRequiresConfirmation() {
  resetState();
  await seedReminder({ code: '5555', key: 'reminder_seed_5555', title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc' });

  await sendTelegram('\u062d\u0630\u0641 \u06a9\u0644 \u06cc\u0627\u062f\u0622\u0648\u0631\u0647\u0627');

  assert.match(lastReply(), /\u06f1 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0641\u0639\u0627\u0644 \u067e\u06cc\u062f\u0627 \u0634\u062f/);
  assert.match(lastReply(), /\u0647\u0645\u0647 \u062d\u0630\u0641 \u0634\u0648\u0646\u062f/);
  assert.equal(sheets.rows(REMINDERS)[0][5], ACTIVE, 'yadavar delete-all variant should not delete before confirmation');
}

async function testDeleteAllConfirmed() {
  resetState();
  await seedReminder({ code: '3333', key: 'reminder_seed_3333', title: '\u0632\u0646\u06af \u0628\u0647 \u0639\u0644\u06cc' });
  await seedReminder({ code: '4444', key: 'reminder_seed_4444', title: '\u0632\u0646\u06af \u0628\u0647 \u062d\u0633\u06cc\u0646' });

  await sendTelegram('\u0647\u0645\u0647 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627\u06cc \u0641\u0639\u0627\u0644 \u0631\u0648 \u062d\u0630\u0641 \u06a9\u0646');
  await sendTelegram(CONFIRM_DELETE_ALL);

  assert.match(lastReply(), /\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627\u06cc \u0641\u0639\u0627\u0644 \u062d\u0630\u0641 \u0634\u062f\u0646\u062f/);
  assert.equal(sheets.rows(REMINDERS).filter(row => row[5] === DELETED).length, 2, 'confirmed delete all should mark all active rows deleted');
  assert.equal(await kv.get('reminder_seed_3333'), null, 'confirmed delete all should remove first KV reminder');
  assert.equal(await kv.get('reminder_seed_4444'), null, 'confirmed delete all should remove second KV reminder');
}

async function testDuplicateIgnoredAfterDelete() {
  resetState();
  Date.now = () => 1781438400000;
  const text = '\u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u06f3 \u06cc\u0627\u062f\u0645 \u0628\u0646\u062f\u0627\u0632 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc';

  await sendTelegram(text);
  const firstCode = sheets.rows(REMINDERS)[0][0];
  assert.equal(sheets.rows(REMINDERS).length, 1, 'first reminder should be saved');

  await sendTelegram(`\u062d\u0630\u0641 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc ${firstCode}`);
  Date.now = () => 1781438401000;
  await sendTelegram(text);

  const rows = sheets.rows(REMINDERS);
  assert.equal(rows.length, 2, 'same reminder text should save again after deletion');
  assert.equal(rows[0][5], DELETED, 'old duplicate candidate should be deleted');
  assert.equal(rows[1][5], ACTIVE, 'new reminder should be active');
}

async function testNormalReminderAndAccountingStillWork() {
  resetState();
  await sendTelegram('\u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u06f2 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc');
  assert.equal(sheets.rows(REMINDERS).length, 1, 'normal reminder creation should still save');
  assert.equal(sheets.rows(REMINDERS)[0][5], ACTIVE, 'normal reminder should remain active');

  await sendTelegram('\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631 \u062a\u0648\u0645\u0627\u0646');
  assert.equal(sheets.rows('AccountingEntries').length, 1, 'accounting should still save');
}

async function testUnclearTextReply() {
  resetState();
  await sendTelegram('\u0645\u0627\u062c\u0631\u0627\u06cc \u0646\u0627\u0645\u0634\u062e\u0635 \u06f1\u06f2\u06f3');
  assert.equal(lastReply(), '\u0645\u062a\u0646 \u0648\u0627\u0636\u062d \u0646\u06cc\u0633\u062a\u060c \u0644\u0637\u0641\u0627\u064b \u062f\u0642\u06cc\u0642\u200c\u062a\u0631 \u0628\u06af\u0648.');
}

async function seedReminder({ code, key, title, person = '', timestamp = Date.now() - 1000 }) {
  const reminder = {
    id: key,
    reminder_code: code,
    chatId: CHAT_ID,
    title,
    person,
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
  sheets.addRow(REMINDERS, [code, title, person, '1405/03/25 \u0633\u0627\u0639\u062a 15:00', '', ACTIVE, title, reminder.created_at]);
}

async function sendTelegram(text) {
  const updateId = 7000 + telegramMessages.length;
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

function assertNoDateTimePrompt() {
  assert.ok(!lastReply().includes('\u06a9\u0627\u0645\u0644 \u0628\u06af\u0648'), 'not-found delete should not ask for complete date/time');
  assert.ok(!lastReply().includes('\u0645\u062b\u0644\u0627\u064b'), 'not-found delete should not show date/time examples');
  assert.ok(!lastReply().includes('\u0633\u0627\u0639\u062a \u0631\u0627 \u0628\u06af\u0648'), 'not-found delete should not ask for time');
}

function assertNoBusinessWrites() {
  assert.equal(sheets.rows(REMINDERS).length, 0, 'not-found delete should not write Reminders');
  assert.equal(sheets.rows('AccountingEntries').length, 0, 'not-found delete should not write AccountingEntries');
  assert.equal(sheets.rows(LOGS).length, 0, 'not-found delete should not write Logs');
  assert.equal(sheets.rows('AuditTrail').length, 0, 'not-found delete should not write AuditTrail');
}

function assertNoAppKvWrites() {
  assert.deepEqual(kv.keys().filter(key =>
    key.startsWith('pending_') ||
    key.startsWith('reminder_') ||
    key.startsWith('reminder-code:') ||
    key.startsWith('reminder_dedupe:')
  ), [], 'not-found delete should not write reminder/pending KV data');
}

function resetState() {
  Date.now = originalDateNow;
  kv.clear();
  sheets.reset();
  telegramMessages.length = 0;
}

function createBoundarySheets() {
  const rowsBySheet = new Map();
  const operations = [];
  let failUpdateQuota = false;

  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);
      if (method === 'GET') {
        if (href.includes('?fields=sheets.properties.title')) {
          operations.push('GET_METADATA');
          return jsonResponse({
            sheets: [REMINDERS, LOGS, 'AccountingEntries', 'PersonalExpenses', 'BusinessExpenses', 'Income', 'Debts', 'Receivables', 'AuditTrail']
              .map(title => ({ properties: { title } }))
          });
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
        operations.push(rowNumber === 1 ? `HEADER:${sheetName}` : `UPDATE:${sheetName}`);
        return jsonResponse({});
      }
      if (method === 'POST' && href.includes(':append')) {
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        operations.push(`APPEND:${sheetName}`);
        return jsonResponse({ updates: { updatedRange: `${sheetName}!A${rows.length}:ZZ${rows.length}` } });
      }
      if (method === 'POST' && href.includes(':batchUpdate')) {
        operations.push('BATCH_UPDATE');
        return jsonResponse({});
      }
      return jsonResponse({});
    },
    addRow(sheetName, row) {
      const rows = rowsBySheet.get(sheetName) || [];
      rows.push(row);
      rowsBySheet.set(sheetName, rows);
    },
    rows(sheetName) {
      return rowsBySheet.get(sheetName) || [];
    },
    reset() {
      rowsBySheet.clear();
      operations.length = 0;
      failUpdateQuota = false;
    },
    operations() {
      return operations.slice();
    },
    failNextUpdateQuota() {
      failUpdateQuota = true;
    }
  };
}

function createMemoryKV() {
  const values = new Map();
  let listCount = 0;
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
      listCount += 1;
      if (failList) throw new Error('KV list() limit exceeded for the day');
      return {
        keys: [...values.keys()]
          .filter(key => key.startsWith(prefix))
          .map(name => ({ name }))
      };
    },
    clear() {
      values.clear();
      listCount = 0;
      failList = false;
    },
    keys() {
      return [...values.keys()];
    },
    listCalls() {
      return listCount;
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
