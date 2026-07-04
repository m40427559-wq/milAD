import { parseMessageWithGemini, getGeminiUserMessage } from './gemini.js';
import { getReport, logToSheets, saveToSheets } from './sheets.js';
import { validateParsedItem } from './ruleParser.js';

const TELEGRAM_API = 'https://api.telegram.org/bot';
const QUEUE_PREFIX = 'ai_pending_';
const QUEUE_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_QUEUE_ATTEMPTS = 3;
const MAX_ITEMS_PER_RUN = 1;

export async function enqueuePendingAiParse(env, chatId, text, reason = 'gemini_unavailable') {
  if (!env.KV) return '';

  const key = `${QUEUE_PREFIX}${chatId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    status: 'pending_ai_parse',
    chat_id: chatId,
    text,
    raw_text: text,
    reason,
    attempts: 0,
    next_attempt_at: Date.now() + 5 * 60 * 1000,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  await env.KV.put(key, JSON.stringify(record), { expirationTtl: QUEUE_TTL_SECONDS });
  return key;
}

export async function handlePendingAiQueue(env) {
  if (!env.KV) return;

  const list = await env.KV.list({ prefix: QUEUE_PREFIX });
  let processed = 0;

  for (const key of list.keys) {
    if (processed >= MAX_ITEMS_PER_RUN) break;

    const raw = await env.KV.get(key.name);
    if (!raw) continue;

    const record = JSON.parse(raw);
    if (record.status !== 'pending_ai_parse') continue;
    if (record.next_attempt_at && record.next_attempt_at > Date.now()) continue;

    processed += 1;
    await retryQueuedMessage(env, key.name, record);
  }
}

async function retryQueuedMessage(env, key, record) {
  const attempts = Number(record.attempts || 0) + 1;

  try {
    const parsed = await parseMessageWithGemini(record.text, env);
    const items = parsed.map(item => validateParsedItem(item, record.text, 'gemini_queue'));
    let handledCount = 0;

    for (const item of items) {
      if (!item || item.type === 'unknown' || item.type === 'report') {
        if (item?.type === 'report') {
          await sendTelegramMessage(env, record.chat_id, await getReport(
            env,
            item.period || 'daily',
            item.account_scope || 'all',
            item.report_type || 'summary',
            item.business_project || ''
          ));
          handledCount += 1;
        }
        continue;
      }
      await saveToSheets(env, item);
      handledCount += 1;
    }

    await logToSheets(env, record.text, 'gemini_queue', items, '', averageConfidence(items));
    await env.KV.delete(key);
    await sendTelegramMessage(
      env,
      record.chat_id,
      handledCount
        ? '✅ پیام قبلی که در صف هوش مصنوعی بود پردازش و ثبت شد.'
        : 'پیام قبلی از صف هوش مصنوعی پردازش شد، اما قابل ثبت نبود. لطفاً ساده‌تر بفرستید.'
    );
  } catch (err) {
    await logToSheets(env, record.text, 'gemini_queue', {}, err.body || err.message, 0);

    if (attempts >= MAX_QUEUE_ATTEMPTS) {
      record.status = 'ai_failed';
      record.error = err.body || err.message;
      record.attempts = attempts;
      record.updated_at = new Date().toISOString();
      await env.KV.put(key, JSON.stringify(record), { expirationTtl: 24 * 60 * 60 });
      await sendTelegramMessage(env, record.chat_id, getGeminiUserMessage(err));
      return;
    }

    record.attempts = attempts;
    record.last_error = err.body || err.message;
    record.next_attempt_at = Date.now() + retryDelayMs(attempts);
    record.updated_at = new Date().toISOString();
    await env.KV.put(key, JSON.stringify(record), { expirationTtl: QUEUE_TTL_SECONDS });
  }
}

function retryDelayMs(attempts) {
  const base = Math.min(60 * 60 * 1000, 5 * 60 * 1000 * Math.pow(2, attempts - 1));
  return base + Math.random() * 60 * 1000;
}

function averageConfidence(items) {
  const values = (items || []).map(item => Number(item.confidence || 0)).filter(Boolean);
  if (!values.length) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2));
}

async function sendTelegramMessage(env, chatId, text) {
  if (!chatId || !text) return;
  await fetch(`${TELEGRAM_API}${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
  });
}
