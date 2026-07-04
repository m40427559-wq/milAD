// reminderTextParser.js
// Single deterministic owner of reminder TEXT interpretation: action detection,
// task/detail separation, task-text cleanup, and person extraction.
//
// Scope: text only. This module has NO date/time parsing, NO persistence, and NO
// Telegram or KV dependency. The reminder domain (reminders.js) still owns pending
// state, date/time completion, persistence, delivery, and edit/delete behavior.
import { normalizeText } from './normalizer.js';

// Non-global so repeated .test() calls stay stateless.
const REMINDER_ACTION_PATTERN = /(یادم بنداز|یادآوری کن|یاداور|یادآور|زنگ\s+بزنم?|زنگ\s+می\s*‌?\s*زنم|تماس\s+بگیرم?|تماس\s+می\s*‌?\s*گیرم)/u;
const REMINDER_ACTION_PHRASE_PATTERN = /(پیام\s+بدم|پیام\s+بدهم|پیام\s+بده|انجام\s+بدم|انجام\s+بدهم|انجام\s+بده)/u;

export function isReminderAction(text) {
  const normalized = normalizeText(text);
  return REMINDER_ACTION_PATTERN.test(normalized) || REMINDER_ACTION_PHRASE_PATTERN.test(normalized);
}

// Strip date/weekday/relative/time tokens and reminder action verbs so only the
// underlying task remains. Persian variants preserved.
export function normalizeReminderTaskText(text) {
  return normalizeText(text)
    .replace(/([0-9]{4})[\/\-.]([0-9]{1,2})[\/\-.]([0-9]{1,2})/g, ' ')
    .replace(/پس‌فردا|پس فردا|فردا|امروز|امشب/g, ' ')
    .replace(/(?:شنبه|یکشنبه|دوشنبه|سه(?:‌| )?شنبه|چهارشنبه|پنجشنبه|جمعه)(?:\s+این)?(?:\s+هفته)?/g, ' ')
    .replace(/(?:یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|یازده|دوازده|\d+)\s*روز\s*(?:دیگه|دیگر|بعد)?/g, ' ')
    .replace(/(?:یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|یازده|دوازده|\d+)?\s*هفته\s*(?:دیگه|دیگر|بعد)?/g, ' ')
    .replace(/ساعت\s*(?:یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|یازده|دوازده|\d{1,2})(?::\d{1,2})?\s*(?:صبح|ظهر|عصر|شب|بعدازظهر|بعد از ظهر|بامداد)?/g, ' ')
    .replace(/(?:یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|یازده|دوازده|\d{1,2})\s*(?:صبح|ظهر|عصر|شب|بعدازظهر|بعد از ظهر|بامداد)/g, ' ')
    .replace(/یادم بنداز|یادآوری کن|یاداور|یادآور/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitReminderTaskAndDetails(text) {
  const cleanedText = normalizeText(text);
  const match = cleanedText.match(/^(.*?)(?:\s+)(بابت|برای|واسه|جهت|در مورد|در خصوص)\s+(.+)$/u);
  if (match) {
    return {
      task: match[1].trim(),
      details: `${match[2]} ${match[3]}`.trim()
    };
  }
  return { task: cleanedText.trim(), details: '' };
}

// Cleaned task text with natural Persian ordering: "به <person> <action>" becomes
// "<action> به <person>" so multi-word names stay intact.
export function buildReminderTaskText(text) {
  const s = normalizeReminderTaskText(text);

  const leadMatch = s.match(/^(?:به|با|برای)\s+(.+)$/u);
  if (leadMatch) {
    const rest = leadMatch[1].trim();
    const actionKeywords = /(?:زنگ|تماس|پیام|ارسال|فرست|بفرست|پیام‌ده|پیام)/g;
    let lastIdx = -1;
    let m2;
    while ((m2 = actionKeywords.exec(rest)) !== null) {
      lastIdx = m2.index;
    }
    if (lastIdx >= 0) {
      const person = rest.slice(0, lastIdx).trim();
      const action = rest.slice(lastIdx).trim();
      if (person && action) return `${action} به ${person}`;
    }
    const parts = rest.split(/\s+/);
    if (parts.length >= 2) {
      const person = parts.slice(0, parts.length - 1).join(' ');
      const action = parts.slice(parts.length - 1).join(' ');
      return `${action} به ${person}`;
    }
  }

  return s;
}

export function extractReminderPerson(text) {
  const normalizedText = normalizeText(String(text || ''));
  const match = normalizedText.match(/(?:به|با|برای)\s+([\p{L}‌]+(?:\s+[\p{L}‌]+)*)/u);
  return match?.[1] ? match[1].trim() : '';
}
