// ============================================
// Reminder System
// ============================================

import { sendMessage } from './telegram.js';
import { readSheetRows, readSheetRowsNoEnsure, updateSheetRowByNumberNoEnsure } from './sheets.js';
import { buildReminderTaskText, splitReminderTaskAndDetails, extractReminderPerson } from './reminderTextParser.js';

// Re-export shared reminder text helpers so existing importers keep working.
export { buildReminderTaskText as reminderTaskText, splitReminderTaskAndDetails };

const REMINDER_PREFIX = 'reminder_';
const REMINDER_CODE_PREFIX = 'reminder-code:';
const REMINDER_DEDUPE_PREFIX = 'reminder_dedupe:';
const LAST_FIRED_PREFIX = 'reminder:last_fired:';
const REMINDER_TTL_SECONDS = 180 * 24 * 60 * 60;
const REMINDER_DEDUPE_TTL_SECONDS = REMINDER_TTL_SECONDS;
const LAST_FIRED_TTL_SECONDS = 14 * 24 * 60 * 60;
const DEFAULT_TIMEZONE = 'Asia/Tehran';
const DEFAULT_REMINDER_HOUR = 9;
const REMINDER_SHEET_NAME = 'Reminders';
const DELETED_SHEET_STATUS = '\u062d\u0630\u0641\u200c\u0634\u062f\u0647';
const DELETE_ALL_CONFIRMATION_TEXT = '\u0628\u0644\u0647 \u0647\u0645\u0647 \u0631\u0627 \u062d\u0630\u0641 \u06a9\u0646';
const DELETE_ONE_CONFIRMATION_TEXT = '\u0628\u0644\u0647 \u062d\u0630\u0641 \u06a9\u0646';
const ACTIVE_SHEET_STATUSES = new Set(['فعال', 'active']);
const INACTIVE_SHEET_STATUSES = new Set([
  'حذفشده',
  'لغوشده',
  'اصلاحشده',
  'انجامشده',
  'بایگانیشده',
  'cancelled',
  'deleted',
  'edited',
  'completed',
  'archived'
]);
INACTIVE_SHEET_STATUSES.add(DELETED_SHEET_STATUS);
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export async function saveReminder(env, data, chatId, options = {}) {
  const reminderCode = data.reminder_code || makeReminderCode();
  const reminderId = `${REMINDER_PREFIX}${Date.now()}_${reminderCode}`;
  const now = new Date().toISOString();
  const rawDateTime = data.datetime || data.reminder_datetime || '';
  const timezone = reminderTimezone(env);
  // forceTime resolves a previously-ambiguous hour after the user picks a daypart.
  const validation = validateReminderInput(data, { timeZone: timezone, forceTime: options.forceTime });
  if (!validation.complete) {
    return {
      saved: false,
      ...validation
    };
  }
  const timestamp = validation.timestamp;
  const rawText = data.raw_text || data.description || rawDateTime;
  const taskText = buildReminderTaskText(rawText || rawDateTime);
  const title = data.title || data.task || taskText;
  const description = data.details || '';
  const person = data.person || extractReminderPerson(rawText) || '';
  const category = reminderCategory(title || rawText || rawDateTime);
  const signature = reminderSignature({
    raw_text: rawText,
    description,
    title,
    person
  }, timestamp);
  const existing = await findExistingActiveReminder(env, chatId, signature);
  if (existing) {
    return {
      saved: false,
      duplicate: true,
      existingReminder: existing
    };
  }

  const reminder = {
    id: reminderId,
    reminder_code: reminderCode,
    chatId,
    title,
    category,
    description,
    person,
    datetime: rawDateTime,
    timestamp,
    raw_text: rawText,
    status: 'pending',
    sent: false,
    sent_count: 0,
    snooze_count: 0,
    timezone,
    created_at: now,
    updated_at: now,
    last_sent_at: '',
    history: [
      {
        action: 'created',
        at: now,
        datetime: rawDateTime,
        timestamp
      }
    ]
  };

  await env.KV.put(reminderId, JSON.stringify(reminder), {
    expirationTtl: REMINDER_TTL_SECONDS
  });
  await env.KV.put(reminderCodeKey(chatId, reminderCode), reminderId, {
    expirationTtl: REMINDER_TTL_SECONDS
  });

  await registerReminderSignature(env, chatId, signature, reminderId);
  await saveReminderToSheets(env, reminder);
  return {
    saved: true,
    reminder
  };
}

export function validateReminderInput(data, options = {}) {
  const source = data?.datetime || data?.reminder_datetime || data?.raw_text || data?.description || '';
  const parsed = parseReminderDateTime(source, options);
  if (parsed.matched && parsed.reason !== 'time_only') {
    return {
      complete: true,
      timestamp: parsed.timestamp,
      reason: parsed.reason || ''
    };
  }

  if (parsed.matched && parsed.reason === 'time_only') {
    return {
      complete: false,
      reason: 'missing_date',
      message: reminderIncompleteMessage('missing_date')
    };
  }

  if (parsed.reason === 'ambiguous_time') {
    return {
      complete: false,
      reason: 'ambiguous_time',
      ambiguous_hour: parsed.ambiguous_hour,
      ambiguous_minute: parsed.ambiguous_minute,
      message: reminderIncompleteMessage('ambiguous_time')
    };
  }

  return {
    complete: false,
    reason: parsed.reason || 'missing_datetime',
    message: reminderIncompleteMessage(parsed.reason || 'missing_datetime')
  };
}

// Resolve a previously-ambiguous reminder time once the user supplies the daypart
// (button or text), then re-derive the full datetime. Returns null if unresolved.
export function resolveAmbiguousReminderTime(text, ambiguousHour, daypartWord, options = {}) {
  const hour = applyDaypart(Number(ambiguousHour), String(daypartWord || ''));
  if (!Number.isFinite(hour)) return null;
  return parseReminderDateTime(text, { ...options, forceTime: { hour, minute: Number(options.minute || 0) } });
}

function reminderSignature(data, timestamp) {
  const title = normalizeReminderField(data.title || '');
  const description = normalizeReminderField(data.description || buildReminderTaskText(data.raw_text || data.datetime || data.reminder_datetime || ''));
  const person = normalizeReminderField(data.person || '');
  const when = String(Number(timestamp || 0));
  return `${title}|${person}|${when}|${description}`;
}

function normalizeReminderField(value) {
  return normalizeText(String(value || '')).replace(/\s+/g, ' ').trim();
}

function dedupeKey(chatId, signature) {
  return `${REMINDER_DEDUPE_PREFIX}${chatId}:${signatureHash(signature)}`;
}

function signatureHash(signature) {
  let hash = 0;
  for (const char of String(signature || '')) {
    hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

async function findExistingActiveReminder(env, chatId, signature) {
  const key = dedupeKey(chatId, signature);
  const raw = await env.KV.get(key);
  if (!raw) return null;

  let existing;
  try {
    existing = JSON.parse(raw);
  } catch {
    await env.KV.delete(key);
    return null;
  }

  if (existing.signature !== signature || !existing.reminderId) {
    await env.KV.delete(key);
    return null;
  }

  const reminderRaw = await env.KV.get(existing.reminderId);
  if (!reminderRaw) {
    await env.KV.delete(key);
    return null;
  }

  let reminder;
  try {
    reminder = JSON.parse(reminderRaw);
  } catch {
    await env.KV.delete(key);
    return null;
  }

  if (!isActiveReminder(reminder)) {
    await env.KV.delete(key);
    return null;
  }

  return reminder;
}

async function registerReminderSignature(env, chatId, signature, reminderId) {
  const key = dedupeKey(chatId, signature);
  await env.KV.put(key, JSON.stringify({ reminderId, signature }), {
    expirationTtl: REMINDER_DEDUPE_TTL_SECONDS
  });
}

export async function handleReminders(env) {
  const now = Date.now();
  const list = await env.KV.list({ prefix: REMINDER_PREFIX });

  for (const key of list.keys) {
    const raw = await env.KV.get(key.name);
    if (!raw) continue;

    const reminder = JSON.parse(raw);
    if (!isActiveReminder(reminder) || reminder.sent) continue;

    if (reminder.timestamp && reminder.timestamp <= now) {
      const sheetStatus = await getReminderSheetStatus(env, reminder);
      if (!sheetStatus || !isSheetReminderActive(sheetStatus)) {
        await cancelReminderForMissingSheetRow(env, reminder, sheetStatus);
        continue;
      }

      const deliveryId = `rem_${Date.now()}_${String(reminder.id || '').slice(-6)}`;
      await sendMessage(env, reminder.chatId, [
        'یادآوری:',
        reminder.description || reminder.title || 'بدون عنوان',
        '',
        `کد پیگیری: ${deliveryId}`
      ].join('\n'));

      reminder.sent = true;
      reminder.sent_count = Number(reminder.sent_count || 0) + 1;
      reminder.last_sent_at = new Date().toISOString();
      reminder.updated_at = reminder.last_sent_at;
      reminder.history = appendHistory(reminder, {
        action: 'sent',
        at: reminder.last_sent_at,
        timestamp: reminder.timestamp,
        delivery_id: deliveryId
      });
      await env.KV.put(key.name, JSON.stringify(reminder), {
        expirationTtl: REMINDER_TTL_SECONDS
      });
      await env.KV.put(`${LAST_FIRED_PREFIX}${reminder.chatId}`, reminder.id, {
        expirationTtl: LAST_FIRED_TTL_SECONDS
      });
    }
  }
}

async function getReminderSheetStatus(env, reminder) {
  try {
    const rows = await readSheetRows(env, REMINDER_SHEET_NAME);
    if (!Array.isArray(rows) || rows.length < 2) return null;

    const header = rows[0].map(String);
    const codeIndex = header.indexOf('کد یادآوری');
    const statusIndex = header.indexOf('وضعیت');
    if (codeIndex === -1 || statusIndex === -1) return null;

    for (let i = 1; i < rows.length; i += 1) {
      const row = rows[i] || [];
      const code = String(row[codeIndex] || '').trim();
      if (code && code === String(reminder.reminder_code || reminder.id || '').trim()) {
        return String(row[statusIndex] || '').trim();
      }
    }
  } catch (err) {
    console.error('reminder_sheet_status_read_failed', err.message);
  }
  return null;
}

function normalizeSheetStatus(status) {
  return normalizeText(String(status || ''))
    .replace(/\s+/g, '')
    .replace(/[ -]/g, '')
    .replace(/‌/g, '')
    .trim();
}

function isSheetReminderActive(status) {
  if (!status) return false;
  const normalized = normalizeSheetStatus(status);
  return ACTIVE_SHEET_STATUSES.has(normalized) && !INACTIVE_SHEET_STATUSES.has(normalized);
}

async function cancelReminderForMissingSheetRow(env, reminder, sheetStatus) {
  const now = new Date().toISOString();
  reminder.status = 'cancelled';
  reminder.updated_at = now;
  reminder.history = appendHistory(reminder, {
    action: 'cancelled',
    at: now,
    reason: sheetStatus ? 'sheet_status_inactive' : 'sheet_row_missing',
    sheet_status: sheetStatus || ''
  });
  await env.KV.put(reminder.id, JSON.stringify(reminder), {
    expirationTtl: REMINDER_TTL_SECONDS
  });
}

export async function handleReminderCommand(env, chatId, text, trace = null) {
  const normalizedText = normalizeText(text);

  if (isReminderDeleteAllCommand(normalizedText)) {
    let activeReminders;
    try {
      activeReminders = await listReminders(env, chatId, 'all');
    } catch (err) {
      if (isKvListLimitError(err)) return kvListUnavailableResult('reminder_delete_all');
      throw err;
    }
    if (!activeReminders.length) {
      return {
        handled: true,
        type: 'reminder_delete_all',
        status: 'not_found',
        skip_log: true,
        target_sheet: 'none',
        message: '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0641\u0639\u0627\u0644\u06cc \u0628\u0631\u0627\u06cc \u062d\u0630\u0641 \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.'
      };
    }
    await env.KV.put(`pending_${chatId}`, JSON.stringify({
      kind: 'reminder_delete_all_confirmation',
      count: activeReminders.length,
      timestamp: new Date().toISOString(),
      chat_id: chatId
    }), { expirationTtl: 10 * 60 });
    return {
      handled: true,
      type: 'reminder_delete_all',
      status: 'confirmation_required',
      target_sheet: 'Reminders',
      message: [
        `${activeReminders.length.toLocaleString('fa-IR')} \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0641\u0639\u0627\u0644 \u067e\u06cc\u062f\u0627 \u0634\u062f.`,
        '\u0647\u0645\u0647 \u062d\u0630\u0641 \u0634\u0648\u0646\u062f\u061f',
        '',
        `\u0628\u0631\u0627\u06cc \u062a\u0623\u06cc\u06cc\u062f \u0628\u0646\u0648\u06cc\u0633: ${DELETE_ALL_CONFIRMATION_TEXT}`
      ].join('\n')
    };
  }

  const deleteCode = extractReminderDeleteCode(normalizedText);
  if (deleteCode) {
    const result = await deleteReminderByCode(env, chatId, deleteCode, text, trace);
    if (!result.deleted) {
      return {
        handled: true,
        type: 'reminder_delete',
        status: 'not_found',
        skip_log: true,
        target_sheet: 'none',
        message: '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0628\u0627 \u0627\u06cc\u0646 \u06a9\u062f \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.'
      };
    }
    return {
      handled: true,
      type: 'reminder_delete',
      status: 'deleted',
      skip_log: true,
      target_sheet: 'Reminders',
      reminder: result.reminder,
      message: [
        '\u2705 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u062f',
        `\u06a9\u062f: ${formatReminderCodeForReply(result.code)}`,
        `\u06a9\u0627\u0631: ${result.task || ''}`
      ].join('\n').trim()
    };
  }

  const deleteDate = isReminderDeleteDateCommand(normalizedText);
  if (deleteDate) {
    let matches;
    try {
      matches = await findActiveReminderMatches(env, chatId, { kind: 'date', query: normalizedText });
    } catch (err) {
      if (isKvListLimitError(err)) return kvListUnavailableResult('reminder_delete_date');
      throw err;
    }
    return handleReminderMatchResult(env, chatId, matches, {
      type: 'reminder_delete_date',
      notFoundMessage: '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0641\u0639\u0627\u0644\u06cc \u0628\u0631\u0627\u06cc \u0627\u06cc\u0646 \u062a\u0627\u0631\u06cc\u062e \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.'
    });
  }

  const deleteTitle = extractReminderDeleteTitle(normalizedText);
  if (deleteTitle) {
    let matches;
    try {
      matches = await findActiveReminderMatches(env, chatId, { kind: 'text', query: deleteTitle });
    } catch (err) {
      if (isKvListLimitError(err)) return kvListUnavailableResult('reminder_delete_title');
      throw err;
    }
    return handleReminderMatchResult(env, chatId, matches, {
      type: 'reminder_delete_title',
      notFoundMessage: '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0628\u0627 \u0627\u06cc\u0646 \u0639\u0646\u0648\u0627\u0646 \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.'
    });
  }

  const listKind = detectReminderListCommand(normalizedText);
  if (listKind) {
    const reminders = await listReminders(env, chatId, listKind);
    return {
      handled: true,
      type: 'reminder_list',
      status: 'listed',
      target_sheet: 'KV:reminders',
      message: formatReminderList(reminders, listKind, reminderTimezone(env))
    };
  }

  const instruction = parseReminderRescheduleInstruction(normalizedText, {
    now: Date.now(),
    timeZone: reminderTimezone(env)
  });
  if (!instruction.matched) {
    return { handled: false };
  }

  const reminder = await findReminderForReschedule(env, chatId);
  if (!reminder) {
    return {
      handled: true,
      type: 'reminder_reschedule',
      status: 'not_found',
      target_sheet: 'KV:reminders',
      message: 'یادآوری فعالی برای جابه‌جایی پیدا نشد.'
    };
  }

  const oldValue = {
    timestamp: reminder.timestamp,
    datetime: reminder.datetime,
    status: reminder.status,
    sent: reminder.sent
  };
  const nextTimestamp = instruction.timestamp;
  const nextIso = new Date(nextTimestamp).toISOString();
  reminder.timestamp = nextTimestamp;
  reminder.datetime = nextIso;
  reminder.sent = false;
  reminder.status = 'snoozed';
  reminder.snooze_count = Number(reminder.snooze_count || 0) + 1;
  reminder.updated_at = new Date().toISOString();
  reminder.history = appendHistory(reminder, {
    action: 'rescheduled',
    at: reminder.updated_at,
    by_text: text,
    trace_id: trace?.trace_id || '',
    from: oldValue,
    to: {
      timestamp: nextTimestamp,
      datetime: nextIso,
      status: reminder.status,
      sent: reminder.sent
    }
  });

  await env.KV.put(reminder.id, JSON.stringify(reminder), {
    expirationTtl: REMINDER_TTL_SECONDS
  });
  await env.KV.put(`${LAST_FIRED_PREFIX}${chatId}`, reminder.id, {
    expirationTtl: LAST_FIRED_TTL_SECONDS
  });

  await logReminderAction(env, 'REMINDER_RESCHEDULE', reminder, oldValue, {
    timestamp: nextTimestamp,
    datetime: nextIso,
    raw_text: text
  });

  return {
    handled: true,
    type: 'reminder_reschedule',
    status: 'rescheduled',
    target_sheet: 'KV:reminders',
    reminder,
    message: [
      'یادآوری بروزرسانی شد.',
      '',
      'موضوع:',
      reminder.description || reminder.title || 'بدون عنوان',
      '',
      'زمان جدید:',
      formatJalaliDateTime(nextTimestamp, reminder.timezone || reminderTimezone(env))
    ].join('\n')
  };
}

export function isReminderDeleteCommand(text) {
  const normalizedText = normalizeText(text);
  return isReminderDeleteAllCommand(normalizedText) ||
    Boolean(extractReminderDeleteCode(normalizedText)) ||
    isReminderDeleteDateCommand(normalizedText) ||
    Boolean(extractReminderDeleteTitle(normalizedText));
}

export function isReminderDeleteAllConfirmation(text) {
  return normalizeText(text) === DELETE_ALL_CONFIRMATION_TEXT;
}

export function isReminderDeleteOneConfirmation(text) {
  return normalizeText(text) === DELETE_ONE_CONFIRMATION_TEXT;
}

export async function deleteAllActiveReminders(env, chatId, rawCommand = '', trace = null) {
  let reminders;
  try {
    reminders = await listReminders(env, chatId, 'all');
  } catch (err) {
    if (isKvListLimitError(err)) {
      return { deleted: 0, requested: 0, list_unavailable: true, message: kvListUnavailableMessage() };
    }
    throw err;
  }
  let deleted = 0;
  for (const reminder of reminders) {
    const code = reminder.reminder_code || reminder.id || '';
    const result = await deleteReminderByCode(env, chatId, code, rawCommand, trace);
    if (result.deleted) deleted += 1;
  }
  return { deleted, requested: reminders.length };
}

export async function deleteReminderByCode(env, chatId, code, rawCommand = '', trace = null) {
  const normalizedCode = normalizeReminderCode(code);
  if (!normalizedCode) return { deleted: false };

  const found = await findReminderByCode(env, chatId, normalizedCode);
  const sheetResult = await markReminderSheetDeleted(env, normalizedCode);
  const reminder = found?.reminder || reminderFromSheetRow(sheetResult.row, normalizedCode, chatId);
  if (!reminder && !sheetResult.updated) return { deleted: false };

  if (found?.key && found?.reminder) {
    await cancelReminderKv(env, found.key, found.reminder, rawCommand, trace);
  }
  if (found?.codeKey) {
    await env.KV.delete(found.codeKey);
  }

  return {
    deleted: true,
    code: reminder?.reminder_code || code,
    reminder,
    task: reminder?.description || reminder?.title || sheetResult.task || ''
  };
}

async function handleReminderMatchResult(env, chatId, matches, options) {
  if (!matches.length) {
    return {
      handled: true,
      type: options.type,
      status: 'not_found',
      skip_log: true,
      target_sheet: 'none',
      message: options.notFoundMessage
    };
  }

  if (matches.length === 1) {
    const reminder = matches[0];
    await env.KV.put(`pending_${chatId}`, JSON.stringify({
      kind: 'reminder_delete_one_confirmation',
      reminder_code: reminder.reminder_code || reminder.id || '',
      reminder,
      timestamp: new Date().toISOString(),
      chat_id: chatId
    }), { expirationTtl: 10 * 60 });
    return {
      handled: true,
      type: options.type,
      status: 'confirmation_required',
      target_sheet: 'Reminders',
      reminder,
      message: [
        '\u0627\u06cc\u0646 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u0648\u062f\u061f',
        formatReminderMatchLine(reminder, 1).replace(/^۱\. /, ''),
        '',
        `\u0628\u0631\u0627\u06cc \u062a\u0623\u06cc\u06cc\u062f \u0628\u0646\u0648\u06cc\u0633: ${DELETE_ONE_CONFIRMATION_TEXT}`
      ].join('\n')
    };
  }

  await env.KV.put(`pending_${chatId}`, JSON.stringify({
    kind: 'reminder_delete_selection',
    matches: matches.map(reminder => ({
      reminder_code: reminder.reminder_code || reminder.id || '',
      title: reminder.title || '',
      description: reminder.description || '',
      datetime: reminder.datetime || '',
      reminder_datetime: reminder.reminder_datetime || '',
      timestamp: reminder.timestamp || 0
    })),
    timestamp: new Date().toISOString(),
    chat_id: chatId
  }), { expirationTtl: 10 * 60 });

  return {
    handled: true,
    type: options.type,
    status: 'selection_required',
    target_sheet: 'Reminders',
    message: [
      '\u0686\u0646\u062f \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u067e\u06cc\u062f\u0627 \u06a9\u0631\u062f\u0645:',
      '',
      matches.map((reminder, index) => formatReminderMatchLine(reminder, index + 1)).join('\n'),
      '',
      '\u0634\u0645\u0627\u0631\u0647 \u0645\u0648\u0631\u062f \u0631\u0627 \u0628\u0641\u0631\u0633\u062a.'
    ].join('\n')
  };
}

async function findActiveReminderMatches(env, chatId, criteria) {
  const reminders = await listReminders(env, chatId, 'all');
  if (criteria.kind === 'date') {
    return reminders.filter(reminder => reminderMatchesDate(reminder, criteria.query));
  }
  const query = normalizeSearchText(criteria.query);
  if (!query) return [];
  return reminders.filter(reminder => normalizeSearchText([
    reminder.title,
    reminder.description,
    reminder.person,
    reminder.raw_text
  ].filter(Boolean).join(' ')).includes(query));
}

function reminderMatchesDate(reminder, query) {
  const timestamp = Number(reminder.timestamp || 0);
  if (!timestamp) return false;
  const timeZone = reminder.timezone || DEFAULT_TIMEZONE;
  if (/(?:\u0641\u0631\u062f\u0627)/.test(query)) return timestampInDay(timestamp, 1, timeZone);
  if (/(?:\u0627\u0645\u0631\u0648\u0632|\u0627\u0645\u0634\u0628)/.test(query)) return timestampInDay(timestamp, 0, timeZone);
  if (/(?:\u067e\u0633\u200c?\u0641\u0631\u062f\u0627)/.test(query)) return timestampInDay(timestamp, 2, timeZone);
  const weekday = detectPersianWeekday(query);
  if (weekday) {
    const local = localDateParts(timestamp, timeZone);
    const reminderWeekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
    return reminderWeekday === weekday.jsDay;
  }
  return false;
}

function timestampInDay(timestamp, offsetDays, timeZone) {
  const { start, end } = dayBounds(Date.now(), timeZone, offsetDays);
  return timestamp >= start && timestamp < end;
}

function formatReminderMatchLine(reminder, index) {
  const title = reminder.description || reminder.title || reminder.raw_text || '\u0628\u062f\u0648\u0646 \u0639\u0646\u0648\u0627\u0646';
  const when = reminder.reminder_datetime || (reminder.timestamp ? formatJalaliDateTime(reminder.timestamp, reminder.timezone || DEFAULT_TIMEZONE) : reminder.datetime || '');
  return `${toPersianDigits(index)}. ${title}${when ? ` \u2014 ${when}` : ''}`;
}

function normalizeSearchText(value) {
  return normalizeText(String(value || ''))
    .replace(/\u00e2\u20ac\u0152/g, '')
    .replace(/\u200c/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function findReminderByCode(env, chatId, code) {
  const codeKey = reminderCodeKey(chatId, code);
  const mappedId = await env.KV.get(codeKey);
  if (mappedId) {
    const raw = await env.KV.get(mappedId);
    if (raw) {
      return { key: mappedId, codeKey, reminder: JSON.parse(raw) };
    }
    await env.KV.delete(codeKey);
  }

  const directKeys = [code, `${REMINDER_PREFIX}${code}`];
  for (const key of directKeys) {
    const raw = await env.KV.get(key);
    if (!raw) continue;
    const reminder = JSON.parse(raw);
    if (String(reminder.chatId) === String(chatId) && reminderCodeMatches(reminder, code)) {
      return { key, codeKey: reminderCodeKey(chatId, reminder.reminder_code || code), reminder };
    }
  }

  return null;
}

function kvListUnavailableResult(type) {
  return {
    handled: true,
    type,
    status: 'list_unavailable',
    skip_log: true,
    target_sheet: 'none',
    message: kvListUnavailableMessage()
  };
}

function kvListUnavailableMessage() {
  return '\u0641\u0639\u0644\u0627\u064b \u0627\u0645\u06a9\u0627\u0646 \u0628\u0631\u0631\u0633\u06cc \u0647\u0645\u0647 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627 \u0648\u062c\u0648\u062f \u0646\u062f\u0627\u0631\u062f.\n\u0628\u0639\u062f\u0627\u064b \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062a\u062d\u0627\u0646 \u06a9\u0646 \u06cc\u0627 \u0628\u0627 \u06a9\u062f \u062d\u0630\u0641 \u06a9\u0646.';
}

function isKvListLimitError(err) {
  const message = String(err?.message || err || '');
  return /KV\s*list\(\)\s*limit\s*exceeded|list\(\)\s*limit\s*exceeded/i.test(message);
}

async function cancelReminderKv(env, key, reminder, rawCommand, trace) {
  const now = new Date().toISOString();
  const deletedReminder = {
    ...reminder,
    status: 'deleted',
    sent: true,
    updated_at: now,
    history: appendHistory(reminder, {
      action: 'deleted',
      at: now,
      by_text: rawCommand || '',
      trace_id: trace?.trace_id || ''
    })
  };
  await env.KV.put(key, JSON.stringify(deletedReminder), {
    expirationTtl: REMINDER_TTL_SECONDS
  });
  await env.KV.delete(key);

  const lastFiredKey = `${LAST_FIRED_PREFIX}${reminder.chatId}`;
  if (await env.KV.get(lastFiredKey) === reminder.id) {
    await env.KV.delete(lastFiredKey);
  }
}

async function markReminderSheetDeleted(env, code) {
  const rows = await readSheetRowsNoEnsure(env, REMINDER_SHEET_NAME);
  if (!Array.isArray(rows) || rows.length < 2) return { updated: false };
  const header = rows[0].map(String);
  const codeIndex = header.indexOf('\u06a9\u062f \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc');
  const statusIndex = header.indexOf('\u0648\u0636\u0639\u06cc\u062a');
  const taskIndex = header.indexOf('\u0639\u0646\u0648\u0627\u0646 / \u06a9\u0627\u0631');
  const effectiveCodeIndex = codeIndex >= 0 ? codeIndex : 0;
  const effectiveStatusIndex = statusIndex >= 0 ? statusIndex : 5;
  const effectiveTaskIndex = taskIndex >= 0 ? taskIndex : 1;

  for (let i = 1; i < rows.length; i += 1) {
    const row = [...(rows[i] || [])];
    if (!reminderCodeValueMatches(row[effectiveCodeIndex], code)) continue;
    row[effectiveStatusIndex] = DELETED_SHEET_STATUS;
    await updateSheetRowByNumberNoEnsure(env, REMINDER_SHEET_NAME, i + 1, row);
    return {
      updated: true,
      row,
      task: String(row[effectiveTaskIndex] || '').trim()
    };
  }
  return { updated: false };
}

function reminderFromSheetRow(row, code, chatId) {
  if (!row) return null;
  return {
    id: '',
    reminder_code: String(row[0] || code),
    chatId,
    title: String(row[1] || ''),
    person: String(row[2] || ''),
    datetime: String(row[3] || ''),
    description: String(row[4] || row[1] || ''),
    status: 'deleted',
    raw_text: String(row[6] || '')
  };
}

function isReminderDeleteAllCommand(text) {
  const compact = compactReminderCommand(text);
  return (compact.includes('\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc') || compact.includes('\u06cc\u0627\u062f\u0622\u0648\u0631')) &&
    (compact.includes('\u0647\u0645\u0647') || compact.includes('\u06a9\u0644')) &&
    (compact.includes('\u062d\u0630\u0641') || compact.includes('\u067e\u0627\u06a9'));
}

function extractReminderDeleteCode(text) {
  if (!/(?:\u062d\u0630\u0641|\u067e\u0627\u06a9|\u067e\u0627\u06a9\u0634\s+\u06a9\u0646|\u0627\u0634\u062a\u0628\u0627\u0647\s+\u0634\u062f)/.test(text)) return '';
  if (!hasReminderWord(text) && !/\u06a9\u062f/.test(text)) return '';
  const match = text.match(/(?:\u06a9\u062f\s*)?([0-9]{3,}|reminder_[0-9_a-z]+|rem_[0-9_a-z]+)/i);
  return match ? normalizeReminderCode(match[1]) : '';
}

function isReminderDeleteDateCommand(text) {
  if (!isDeleteIntent(text) || !hasReminderWord(text)) return false;
  return /(\u0641\u0631\u062f\u0627|\u0627\u0645\u0631\u0648\u0632|\u0627\u0645\u0634\u0628|\u067e\u0633\u200c?\u0641\u0631\u062f\u0627|\u0634\u0646\u0628\u0647|\u06cc\u06a9\u0634\u0646\u0628\u0647|\u062f\u0648\u0634\u0646\u0628\u0647|\u0633\u0647\u200c?\u0634\u0646\u0628\u0647|\u0686\u0647\u0627\u0631\u0634\u0646\u0628\u0647|\u067e\u0646\u062c\u0634\u0646\u0628\u0647|\u062c\u0645\u0639\u0647)/.test(text);
}

function extractReminderDeleteTitle(text) {
  if (!isDeleteIntent(text) || !hasReminderWord(text)) return '';
  if (extractReminderDeleteCode(text) || isReminderDeleteAllCommand(text) || isReminderDeleteDateCommand(text)) return '';
  let title = text
    .replace(/\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc(?:\u200c|\s)?\u0647\u0627(?:\u06cc)?|\u06cc\u0627\u062f\u0622\u0648\u0631\u0647\u0627(?:\u06cc)?|\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc|\u06cc\u0627\u062f\u0622\u0648\u0631/g, ' ')
    .replace(/\u062d\u0630\u0641\s*\u06a9\u0646|\u062d\u0630\u0641|\u067e\u0627\u06a9\s*\u06a9\u0646|\u067e\u0627\u06a9|\u0631\u0648/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return title;
}

function isDeleteIntent(text) {
  return /(?:\u062d\u0630\u0641|\u067e\u0627\u06a9)/.test(text);
}

function hasReminderWord(text) {
  return /(?:\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc|\u06cc\u0627\u062f\u0622\u0648\u0631)/.test(text);
}

function reminderCodeKey(chatId, code) {
  return `${REMINDER_CODE_PREFIX}${chatId}:${normalizeReminderCode(code)}`;
}

function makeReminderCode() {
  return String(Date.now()).slice(-4).padStart(4, '0');
}

function reminderCodeMatches(reminder, code) {
  return reminderCodeValueMatches(reminder?.reminder_code, code) || reminderCodeValueMatches(reminder?.id, code);
}

function reminderCodeValueMatches(value, code) {
  const left = normalizeReminderCode(value);
  const right = normalizeReminderCode(code);
  return Boolean(left && right && left === right);
}

function normalizeReminderCode(value) {
  const normalized = normalizeText(String(value || '')).trim();
  if (!normalized) return '';
  if (/^(?:reminder|rem)_[0-9_a-z]+$/i.test(normalized)) return normalized;
  const digits = normalized.match(/\d+/g)?.join('') || '';
  return digits || normalized;
}

function toPersianDigits(value) {
  return String(value || '').replace(/\d/g, digit => PERSIAN_DIGITS[Number(digit)] || digit);
}

function formatReminderCodeForReply(value) {
  const code = String(value || '');
  return /^(?:reminder|rem)_/i.test(code) ? code : toPersianDigits(code);
}

function compactReminderCommand(text) {
  return normalizeText(text)
    .replace(/\u00e2\u20ac\u0152/g, '')
    .replace(/\u200c/g, '')
    .replace(/\s+/g, '');
}

export function parseReminderRescheduleInstruction(text, options = {}) {
  const normalizedText = normalizeText(text);
  if (!looksLikeReminderReschedule(normalizedText)) {
    return { matched: false };
  }

  return parseReminderDateTime(normalizedText, {
    ...options,
    allowTimeOnly: true
  });
}

export function parseReminderDateTime(text, options = {}) {
  const normalizedText = normalizeText(text);
  const timeZone = options.timeZone || DEFAULT_TIMEZONE;
  const now = Number(options.now || Date.now());
  // forceTime resolves a previously-ambiguous time (after the user picks a daypart).
  const parsedTime = options.forceTime || parseClockTime(normalizedText);

  // A bare 1–12 hour without a daypart cannot be resolved deterministically.
  // Fail closed with the ambiguity so the caller can ask which period is meant.
  if (parsedTime && parsedTime.ambiguous) {
    return {
      matched: false,
      reason: 'ambiguous_time',
      ambiguous_hour: parsedTime.hour,
      ambiguous_minute: parsedTime.minute
    };
  }

  const explicitTime = options.forceTime || parseClockTime(normalizedText);
  const periodTime = !explicitTime ? parseTimePeriod(normalizedText) : null;
  const parsedTime = explicitTime || periodTime;

  const explicitJalali = normalizedText.match(/([0-9]{4})[\/\-.]([0-9]{1,2})[\/\-.]([0-9]{1,2})/);
  if (explicitJalali) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    const [year, month, day] = explicitJalali.slice(1).map(value => Number(value));
    return {
      matched: true,
      reason: 'specific_date',
      timestamp: zonedTimeToUtcMillis(...jalaliToGregorian(year, month, day), parsedTime.hour, parsedTime.minute, timeZone)
    };
  }

  const weeks = parseRelativeCount(normalizedText, ['هفته', 'week', 'weeks']);
  if (weeks) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    return buildFutureLocalDate(now, weeks * 7, parsedTime, timeZone, 'relative_weeks');
  }

  if (/(هفته بعد|هفته دیگه|هفته دیگر|next week)/.test(normalizedText)) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    return buildFutureLocalDate(now, 7, parsedTime, timeZone, 'next_week');
  }

  const days = parseRelativeCount(normalizedText, ['روز', 'day', 'days']);
  if (days) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    return buildFutureLocalDate(now, days, parsedTime, timeZone, 'relative_days');
  }

  if (/(پس‌فردا|پس فردا)/.test(normalizedText)) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    return buildFutureLocalDate(now, 2, parsedTime, timeZone, 'day_after_tomorrow');
  }

  if (/(فردا|tomorrow)/.test(normalizedText)) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    return buildFutureLocalDate(now, 1, parsedTime, timeZone, 'tomorrow');
  }

  if (/(امروز|امشب|today|tonight)/.test(normalizedText)) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    return buildFutureLocalDate(now, 0, parsedTime, timeZone, 'today');
  }

  const hours = parseRelativeHours(normalizedText);
  if (hours) {
    return {
      matched: true,
      reason: 'relative_hours',
      timestamp: now + hours * 60 * 60 * 1000
    };
  }

  const weekday = detectPersianWeekday(normalizedText);
  if (weekday) {
    if (!parsedTime) return { matched: false, reason: 'missing_time' };
    return buildWeekdayDate(now, weekday, parsedTime, timeZone);
  }

  if (parsedTime) {
    return buildTimeOnlyDate(now, parsedTime, timeZone);
  }

  return { matched: false, reason: 'missing_datetime' };
}

export function formatJalaliDateTime(timestamp, timeZone = DEFAULT_TIMEZONE) {
  const date = new Date(timestamp);
  const dateParts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
  const timeParts = new Intl.DateTimeFormat('fa-IR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
  return `${dateParts} ساعت ${timeParts}`;
}

function parseDateTime(text, options = {}) {
  if (!text) return null;

  const parsed = parseReminderDateTime(text, {
    now: options.now || Date.now(),
    timeZone: options.timeZone || DEFAULT_TIMEZONE
  });
  if (parsed.matched) return parsed.timestamp;

  return null;
}

async function saveReminderToSheets(env, reminder) {
  const { saveReminderEntry } = await import('./sheets.js');
  const reminderDateTime = Number.isFinite(Number(reminder.timestamp))
    ? formatJalaliDateTime(Number(reminder.timestamp), reminder.timezone || DEFAULT_TIMEZONE)
    : '';
  await saveReminderEntry(env, {
    reminder_code: reminder.reminder_code || reminder.id,
    title: reminder.title,
    person: reminder.person || '',
    description: reminder.description || '',
    datetime: reminder.datetime,
    reminder_datetime: reminderDateTime,
    status: 'فعال',
    raw_text: reminder.raw_text,
    created_at: reminder.created_at
  });
}

function reminderCategory(text) {
  const normalizedText = normalizeText(text);
  if (/(زنگ|تماس)/.test(normalizedText)) return 'تماس';
  if (/(مشتری|فاکتور|بار|سفارش|حساب|پرداخت)/.test(normalizedText)) return 'کاری';
  if (/خرید/.test(normalizedText)) return 'خرید';
  if (/(پول|بدهی|قسط|واریز)/.test(normalizedText)) return 'مالی';
  return 'شخصی';
}

function reminderIncompleteMessage(reason) {
  if (reason === 'missing_time') {
    return 'ساعت یادآوری را هم بگو.\nمثلاً: فردا ساعت ۳ یادم بنداز زنگ بزنم به علی';
  }
  if (reason === 'missing_date') {
    return 'تاریخ یا روز یادآوری را هم بگو.\nمثلاً: فردا ساعت ۳ یادم بنداز زنگ بزنم به علی';
  }
  if (reason === 'ambiguous_time') {
    return 'ساعت را دقیق‌تر بگو؛ مثلاً «۳ صبح» یا «۳ عصر».';
  }
  return 'تاریخ و ساعت یادآوری را کامل بگو.\nمثلاً: فردا ساعت ۳ یادم بنداز زنگ بزنم به علی';
}

async function listReminders(env, chatId, kind) {
  const now = Date.now();
  const timeZone = reminderTimezone(env);
  const { start, end } = dayBounds(now, timeZone, kind === 'tomorrow' ? 1 : 0);
  const list = await env.KV.list({ prefix: REMINDER_PREFIX });
  const reminders = [];

  for (const key of list.keys) {
    const raw = await env.KV.get(key.name);
    if (!raw) continue;
    const reminder = JSON.parse(raw);
    if (String(reminder.chatId) !== String(chatId)) continue;
    if (!isActiveReminder(reminder) && kind !== 'all') continue;

    const timestamp = Number(reminder.timestamp || 0);
    if (kind === 'today' && (timestamp < start || timestamp >= end)) continue;
    if (kind === 'tomorrow' && (timestamp < start || timestamp >= end)) continue;
    if (kind === 'overdue' && (!timestamp || timestamp >= now || reminder.sent)) continue;
    reminders.push(reminder);
  }

  return reminders.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
}

function formatReminderList(reminders, kind, timeZone) {
  const titles = {
    today: 'یادآوری‌های امروز',
    tomorrow: 'یادآوری‌های فردا',
    all: 'همه یادآوری‌ها',
    overdue: 'یادآوری‌های عقب افتاده'
  };
  if (!reminders.length) return `${titles[kind] || 'یادآوری‌ها'}:\nموردی پیدا نشد.`;

  return [
    `${titles[kind] || 'یادآوری‌ها'}:`,
    '',
    reminders.slice(0, 20).map((reminder, index) => [
      `${(index + 1).toLocaleString('fa-IR')}. ${reminder.description || reminder.title || 'بدون عنوان'}`,
      `زمان: ${reminder.timestamp ? formatJalaliDateTime(reminder.timestamp, reminder.timezone || timeZone) : 'نامشخص'}`,
      `وضعیت: ${statusLabel(reminder.status)}`
    ].join('\n')).join('\n\n')
  ].join('\n');
}

function detectReminderListCommand(text) {
  const normalizedText = normalizeText(text).replace(/های/g, 'های');
  if (/^یادآوری\s*(های|‌های)?\s*امروز$/.test(normalizedText)) return 'today';
  if (/^یادآوری\s*(های|‌های)?\s*فردا$/.test(normalizedText)) return 'tomorrow';
  if (/^(همه\s+یادآوری\s*(ها|‌ها)|همه\s+یادآوری\s*(های|‌های)?|یادآوری\s*(ها|‌ها|های|‌های)?\s*همه)$/.test(normalizedText)) return 'all';
  if (/^یادآوری\s*(های|‌های)?\s*عقب\s*افتاده$/.test(normalizedText)) return 'overdue';
  return '';
}

function looksLikeReminderReschedule(text) {
  if (looksLikeReminderCreation(text)) return false;
  if (/یادم بنداز/.test(text)) return false;
  if (/(عقب\s*بنداز|عقب\s*بینداز|جابه?جا|تغییر|بروزرسانی|به\s*روز\s*رسانی|ویرایش|اصلاح|این\s+یادآوری|آن\s+یادآوری|همین\s+یادآوری|یادآوری\s+قبلی|یادآوری\s+قبل)/.test(text)) return true;
  return false;
}

function looksLikeReminderCreation(text) {
  return /(یادم\s*بنداز|یادآوری\s*کن|یاداور|یادآور|زنگ\s+بزنم?|زنگ\s+می\s*\u200c?\s*زنم|تماس\s+بگیرم?|تماس\s+می\s*\u200c?\s*گیرم)/.test(text);
}

async function findReminderForReschedule(env, chatId) {
  const directId = await env.KV.get(`${LAST_FIRED_PREFIX}${chatId}`);
  if (directId) {
    const raw = await env.KV.get(directId);
    if (raw) return JSON.parse(raw);
  }

  const list = await env.KV.list({ prefix: REMINDER_PREFIX });
  const candidates = [];
  for (const key of list.keys) {
    const raw = await env.KV.get(key.name);
    if (!raw) continue;
    const reminder = JSON.parse(raw);
    if (String(reminder.chatId) !== String(chatId)) continue;
    if (!isActiveReminder(reminder)) continue;
    if (reminder.sent || Number(reminder.timestamp || 0) <= Date.now()) {
      candidates.push(reminder);
    }
  }
  return candidates.sort((a, b) =>
    new Date(b.last_sent_at || b.updated_at || b.created_at || 0) - new Date(a.last_sent_at || a.updated_at || a.created_at || 0)
  )[0] || null;
}

async function logReminderAction(env, action, reminder, oldValue, newValue) {
  try {
    const { logToSheets } = await import('./sheets.js');
    await logToSheets(env, reminder.raw_text || reminder.description || '', 'rules', {
      action,
      record_type: 'reminder',
      reminder_id: reminder.id,
      chat_id: reminder.chatId,
      old_value: oldValue,
      new_value: newValue,
      status: reminder.status,
      updated_at: reminder.updated_at
    }, '', 1);
  } catch (err) {
    console.error('reminder_action_log_failed', err.message);
  }
}

function isActiveReminder(reminder) {
  return !['completed', 'cancelled'].includes(String(reminder.status || 'pending'));
}

function appendHistory(reminder, event) {
  const history = Array.isArray(reminder.history) ? reminder.history : [];
  return [...history, event].slice(-25);
}

function parseRelativeCount(text, units) {
  const unitPattern = units.join('|');
  const digitPattern = new RegExp(`(?:^|\\s)(\\d+)\\s*(?:${unitPattern})(?:\\s*(?:دیگه|دیگر|بعد))?`);
  const digitMatch = text.match(digitPattern);
  if (digitMatch) return Number(digitMatch[1]);

  const wordPattern = new RegExp(`(?:^|\\s)(یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده)\\s*(?:${unitPattern})(?:\\s*(?:دیگه|دیگر|بعد))?`);
  const wordMatch = text.match(wordPattern);
  if (wordMatch) return wordToNumber(wordMatch[1]);
  return 0;
}

function parseRelativeHours(text) {
  const digitMatch = text.match(/(?:^|\s)(\d+)\s*ساعت\s*(?:دیگه|دیگر|بعد)/);
  if (digitMatch) return Number(digitMatch[1]);

  const wordMatch = text.match(/(?:^|\s)(یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده)\s*ساعت\s*(?:دیگه|دیگر|بعد)/);
  if (wordMatch) return wordToNumber(wordMatch[1]);
  return 0;
}

// Returns null (no time found), { hour, minute } (resolved), or
// { hour, minute, ambiguous: true } when a bare 1–12 hour has no daypart.
// Policy: 13–23 (and 0) without a daypart are unambiguous 24-hour times; explicit
// صبح/ظهر/عصر/شب/بامداد are always honored (e.g. ۱۲ شب → 00:00, ۳ عصر → 15:00).
function parseClockTime(text) {
  const normalizedText = normalizeText(text);
  const timeNumberPattern = '(\\d{1,2}|یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|یازده|دوازده)';
  const meridiemGroup = '(صبح|ظهر|عصر|شب|بعدازظهر|بعد از ظهر|بامداد)';
  const clockPattern = new RegExp(`ساعت\\s*${timeNumberPattern}(?::(\\d{1,2}))?\\s*${meridiemGroup}?`);
  const standalonePattern = new RegExp(`(?:^|\\s)${timeNumberPattern}\\s*${meridiemGroup}(?:\\s|$)`);
  const match = normalizedText.match(clockPattern);
  const standaloneMatch = match ? null : normalizedText.match(standalonePattern);
  const source = match || standaloneMatch;
  if (!source) return null;
  const hour = /^\d+$/.test(source[1]) ? Number(source[1]) : wordToNumber(source[1]);
  const minute = match ? Number(source[2] || 0) : 0;
  const meridiem = match ? (source[3] || '') : (source[2] || '');
  if (!Number.isFinite(hour) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;

  if (!meridiem) {
    if (hour >= 1 && hour <= 12) return { hour, minute, ambiguous: true };
    return { hour, minute };
  }

  return { hour: applyDaypart(hour, meridiem), minute };
}

// Map a 1–12 hour + an explicit daypart word to a 0–23 hour.
export function applyDaypart(hour, meridiem) {
  if (meridiem === 'صبح' || meridiem === 'بامداد') return hour === 12 ? 0 : hour;
  if (meridiem === 'ظهر') return hour;
  if (meridiem === 'عصر' || meridiem === 'بعدازظهر' || meridiem === 'بعد از ظهر') {
    return hour < 12 ? hour + 12 : hour;
  }
  if (meridiem === 'شب') {
    if (hour === 12) return 0;
    return hour < 12 ? hour + 12 : hour;
  }
  return hour;
}

function buildFutureLocalDate(now, daysAhead, parsedTime, timeZone, reason) {
  const local = localDateParts(now, timeZone);
  const base = addDaysToLocalDate(local.year, local.month, local.day, daysAhead);
  const time = parsedTime || { hour: local.hour, minute: local.minute };
  return {
    matched: true,
    reason,
    timestamp: zonedTimeToUtcMillis(base.year, base.month, base.day, time.hour, time.minute, timeZone)
  };
}

function buildWeekdayDate(now, weekday, parsedTime, timeZone) {
  const local = localDateParts(now, timeZone);
  const currentWeekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
  let daysAhead = (weekday.jsDay - currentWeekday + 7) % 7;
  const time = parsedTime || { hour: DEFAULT_REMINDER_HOUR, minute: 0 };
  const candidate = addDaysToLocalDate(local.year, local.month, local.day, daysAhead);
  let timestamp = zonedTimeToUtcMillis(candidate.year, candidate.month, candidate.day, time.hour, time.minute, timeZone);
  if (daysAhead === 0 && timestamp <= now) {
    daysAhead = 7;
    const next = addDaysToLocalDate(local.year, local.month, local.day, daysAhead);
    timestamp = zonedTimeToUtcMillis(next.year, next.month, next.day, time.hour, time.minute, timeZone);
  }
  return { matched: true, reason: 'weekday', timestamp };
}

function buildTimeOnlyDate(now, parsedTime, timeZone) {
  const local = localDateParts(now, timeZone);
  let timestamp = zonedTimeToUtcMillis(local.year, local.month, local.day, parsedTime.hour, parsedTime.minute, timeZone);
  if (timestamp <= now) {
    const tomorrow = addDaysToLocalDate(local.year, local.month, local.day, 1);
    timestamp = zonedTimeToUtcMillis(tomorrow.year, tomorrow.month, tomorrow.day, parsedTime.hour, parsedTime.minute, timeZone);
  }
  return { matched: true, reason: 'time_only', timestamp };
}

function detectPersianWeekday(text) {
  const rules = [
    { name: 'شنبه', jsDay: 6 },
    { name: 'یکشنبه', jsDay: 0 },
    { name: 'دوشنبه', jsDay: 1 },
    { name: 'سه شنبه', jsDay: 2 },
    { name: 'سه‌شنبه', jsDay: 2 },
    { name: 'چهارشنبه', jsDay: 3 },
    { name: 'پنجشنبه', jsDay: 4 },
    { name: 'جمعه', jsDay: 5 }
  ];
  return rules.find(rule => text.includes(rule.name)) || null;
}

function dayBounds(now, timeZone, offsetDays = 0) {
  const local = localDateParts(now, timeZone);
  const target = addDaysToLocalDate(local.year, local.month, local.day, offsetDays);
  const next = addDaysToLocalDate(target.year, target.month, target.day, 1);
  return {
    start: zonedTimeToUtcMillis(target.year, target.month, target.day, 0, 0, timeZone),
    end: zonedTimeToUtcMillis(next.year, next.month, next.day, 0, 0, timeZone)
  };
}

function addDaysToLocalDate(year, month, day, days) {
  const date = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate()
  };
}

function localDateParts(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date(timestamp));
  const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute)
  };
}

function zonedTimeToUtcMillis(year, month, day, hour, minute, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offset = timeZoneOffsetMillis(new Date(utcGuess), timeZone);
  return utcGuess - offset;
}

function timeZoneOffsetMillis(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const asUtc = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), Number(map.hour), Number(map.minute), Number(map.second));
  return asUtc - date.getTime();
}

function jalaliToGregorian(jy, jm, jd) {
  jy += 1595;
  let days = -355668 + (365 * jy) + (Math.floor(jy / 33) * 8) + Math.floor(((jy % 33) + 3) / 4) + jd;
  days += jm < 7 ? (jm - 1) * 31 : ((jm - 7) * 30) + 186;
  let gy = 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const salA = [0, 31, isLeapGregorian(gy) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  for (gm = 1; gm <= 12 && gd > salA[gm]; gm++) gd -= salA[gm];
  return [gy, gm, gd];
}

function isLeapGregorian(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function wordToNumber(word) {
  const words = {
    یک: 1,
    یه: 1,
    دو: 2,
    سه: 3,
    چهار: 4,
    پنج: 5,
    شش: 6,
    شیش: 6,
    هفت: 7,
    هشت: 8,
    نه: 9,
    ده: 10,
    یازده: 11,
    دوازده: 12
  };
  return words[word] || 0;
}

function normalizeText(text) {
  return normalizeDigits(String(text || ''))
    .replace(/ك/g, 'ک')
    .replace(/ي/g, 'ی')
    .replace(/ۀ/g, 'ه')
    .replace(/ة/g, 'ه')
    .replace(/\u200c/g, '‌')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDigits(text) {
  return String(text || '').replace(/[۰-۹٠-٩]/g, ch => {
    const persianIndex = PERSIAN_DIGITS.indexOf(ch);
    if (persianIndex !== -1) return String(persianIndex);
    const arabicIndex = ARABIC_DIGITS.indexOf(ch);
    if (arabicIndex !== -1) return String(arabicIndex);
    return ch;
  });
}

function reminderTimezone(env) {
  return env?.USER_TIMEZONE || env?.DEFAULT_TIMEZONE || DEFAULT_TIMEZONE;
}

function statusLabel(status) {
  const labels = {
    pending: 'در انتظار',
    completed: 'انجام شده',
    cancelled: 'لغو شده',
    snoozed: 'به تعویق افتاده'
  };
  return labels[status] || 'در انتظار';
}
