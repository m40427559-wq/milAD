const TRACE_TTL_SECONDS = 7 * 24 * 60 * 60;
const ERROR_LIST_LIMIT = 10;
const TELEGRAM_API = 'https://api.telegram.org/bot';
const DEFAULT_ALERT_SUPPRESS_SECONDS = 15 * 60;

export function createTrace(update = {}, message = {}) {
  const traceId = `trc_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  return {
    trace_id: traceId,
    update_id: update.update_id || '',
    message_id: message.message_id || '',
    raw_message: message.text || message.caption || '',
    chat_id: message.chat?.id ? String(message.chat.id) : '',
    authorized: false,
    parser_result: '',
    transaction_type: '',
    category: '',
    amount: '',
    currency: '',
    scope: '',
    confidence: '',
    target_sheet: '',
    target_row: '',
    final_status: 'started',
    error_message: '',
    stages: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

export async function recordTraceStage(env, trace, stage, patch = {}) {
  if (!trace) return;
  Object.assign(trace, patch);
  trace.updated_at = new Date().toISOString();
  trace.stages = Array.isArray(trace.stages) ? trace.stages : [];
  trace.stages.push({
    stage,
    at: trace.updated_at,
    status: patch.final_status || patch.status || ''
  });

  if (trace.skip_persistence) return;

  await persistTrace(env, trace);
  if (stage === 'failed' || patch.final_status === 'failed') {
    await rememberErrorTrace(env, trace);
  }
}

export async function markTraceFailed(env, trace, error, patch = {}) {
  const failedStage = patch.stage || patch.failed_stage || lastStageName(trace) || 'failed';
  const errorMessage = error?.message || patch.error_message || String(error || 'خطای نامشخص');
  const errorType = patch.error_type || error?.name || classifyError(errorMessage);
  await recordTraceStage(env, trace, 'failed', {
    ...patch,
    failed_stage: failedStage,
    error_type: errorType,
    final_status: 'failed',
    error_message: errorMessage
  });
  if (trace?.skip_persistence) return;
  await sendCriticalAlert(env, {
    trace_id: trace?.trace_id || patch.trace_id || '',
    stage: failedStage,
    error_type: errorType,
    error_message: errorMessage,
    raw_message: trace?.raw_message || patch.raw_message || '',
    timestamp: new Date().toISOString()
  });
}

export async function getLastTrace(env) {
  return readJson(env, 'trace:last');
}

export async function getTrace(env, traceId) {
  return readJson(env, `trace:${traceId}`);
}

export async function getErrorTraces(env) {
  return (await readJson(env, 'trace:errors')) || [];
}

export async function getLastCriticalError(env) {
  return readJson(env, 'alert:last_error');
}

export async function getLastSuccessfulTrace(env) {
  return readJson(env, 'trace:last_success');
}

export async function sendCriticalAlert(env, details = {}) {
  const ownerChatId = ownerChatIdFor(env);
  const token = env?.TELEGRAM_TOKEN;
  const error = normalizeCriticalError(details);
  await rememberCriticalError(env, error);

  if (!ownerChatId || !token) {
    await writeJson(env, 'alert:last_delivery_error', {
      ...error,
      delivery_error: 'OWNER_CHAT_ID/TELEGRAM_TOKEN is not configured',
      updated_at: new Date().toISOString()
    });
    return { sent: false, reason: 'missing_owner_or_token' };
  }

  const dedupe = await shouldSuppressAlert(env, error);
  if (dedupe.suppressed) {
    return { sent: false, reason: 'suppressed_duplicate', count: dedupe.count };
  }

  try {
    const res = await fetch(`${TELEGRAM_API}${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: ownerChatId,
        text: formatCriticalAlert(error),
        parse_mode: 'HTML'
      })
    });
    if (!res.ok) {
      const body = await res.text();
      await writeJson(env, 'alert:last_delivery_error', {
        ...error,
        delivery_error: `Telegram alert failed: ${body}`,
        updated_at: new Date().toISOString()
      });
      return { sent: false, reason: 'telegram_alert_failed' };
    }
    await writeJson(env, 'alert:last_sent', {
      ...error,
      sent_at: new Date().toISOString()
    });
    return { sent: true };
  } catch (err) {
    await writeJson(env, 'alert:last_delivery_error', {
      ...error,
      delivery_error: err.message || String(err),
      updated_at: new Date().toISOString()
    });
    return { sent: false, reason: 'alert_exception' };
  }
}

export function appendTrace(text, trace) {
  const traceId = typeof trace === 'string' ? trace : trace?.trace_id;
  if (!traceId) return text || '';
  const body = String(text || '').trim();
  if (body.includes(`کد پیگیری: ${traceId}`)) return body;
  return `${body}\n\nکد پیگیری: ${traceId}`;
}

export function formatTraceDebug(trace) {
  if (!trace) return 'ردی برای نمایش پیدا نشد.';
  return [
    'آخرین وضعیت پیام:',
    `کد پیگیری: ${trace.trace_id || ''}`,
    `پیام: ${trace.raw_message || ''}`,
    `chat_id: ${trace.chat_id || ''}`,
    `مجاز: ${trace.authorized ? 'بله' : 'خیر'}`,
    `نتیجه parser: ${shortJson(trace.parser_result)}`,
    `نوع تراکنش: ${trace.transaction_type || ''}`,
    `دسته: ${trace.category || ''}`,
    `مبلغ: ${trace.amount || ''}`,
    `ارز: ${trace.currency || ''}`,
    `حوزه: ${trace.scope || ''}`,
    `اطمینان: ${trace.confidence || ''}`,
    `شیت هدف: ${trace.target_sheet || ''}`,
    `ردیف هدف: ${trace.target_row || ''}`,
    `وضعیت نهایی: ${trace.final_status || ''}`,
    `خطا: ${trace.error_message || ''}`
  ].join('\n');
}

export function formatTraceStages(trace) {
  if (!trace) return 'ردی برای نمایش پیدا نشد.';
  const stages = (trace.stages || [])
    .map((stage, index) => `${index + 1}. ${stage.stage} | ${stage.at}${stage.status ? ` | ${stage.status}` : ''}`)
    .join('\n') || 'مرحله‌ای ثبت نشده است.';
  return `${formatTraceDebug(trace)}\n\nمراحل:\n${stages}`;
}

export function formatErrorTraces(errors) {
  if (!errors?.length) return 'خطای اخیر ثبت نشده است.';
  return [
    'خطاهای اخیر:',
    ...errors.map((trace, index) => `${index + 1}. ${trace.trace_id} | ${trace.raw_message || ''} | ${trace.error_message || ''}`)
  ].join('\n');
}

export function formatCriticalError(error) {
  if (!error) return 'خطای بحرانی اخیر ثبت نشده است.';
  return [
    'آخرین خطای بحرانی:',
    '',
    `زمان: ${formatTehranTime(error.timestamp || error.updated_at)}`,
    `کد پیگیری: ${error.trace_id || 'ندارد'}`,
    `مرحله: ${error.stage || ''}`,
    `نوع خطا: ${error.error_type || ''}`,
    `پیام خطا: ${error.error_message || ''}`,
    `پیام کاربر: ${error.raw_message || ''}`,
    `تعداد تکرار در بازه سرکوب: ${error.repeat_count || 1}`
  ].join('\n');
}

export function formatTraceSummary(trace, emptyText = 'ثبت نشده است.') {
  if (!trace) return emptyText;
  return [
    `کد پیگیری: ${trace.trace_id || ''}`,
    `پیام: ${trace.raw_message || ''}`,
    `نوع: ${trace.transaction_type || ''}`,
    `دسته: ${trace.category || ''}`,
    `مبلغ: ${trace.amount || ''}`,
    `وضعیت: ${trace.final_status || ''}`,
    `خطا: ${trace.error_message || ''}`
  ].join('\n');
}

async function persistTrace(env, trace) {
  if (!env?.KV || !trace?.trace_id) return;
  try {
    const value = JSON.stringify(trace);
    await env.KV.put(`trace:${trace.trace_id}`, value, { expirationTtl: TRACE_TTL_SECONDS });
    await env.KV.put('trace:last_any', value, { expirationTtl: TRACE_TTL_SECONDS });
    if (!isDiagnosticCommand(trace.raw_message)) {
      await env.KV.put('trace:last', value, { expirationTtl: TRACE_TTL_SECONDS });
    }
    if (trace.chat_id && !isDiagnosticCommand(trace.raw_message)) {
      await env.KV.put(`trace:last:${trace.chat_id}`, value, { expirationTtl: TRACE_TTL_SECONDS });
    }
    if (isSuccessfulTrace(trace)) {
      await env.KV.put('trace:last_success', value, { expirationTtl: TRACE_TTL_SECONDS });
    }
  } catch (err) {
    console.error('trace_persist_failed', err.message);
    await sendCriticalAlert(env, {
      trace_id: trace?.trace_id || '',
      stage: 'diagnostics_failure',
      error_type: err.name || 'DiagnosticsError',
      error_message: err.message,
      raw_message: trace?.raw_message || '',
      timestamp: new Date().toISOString()
    });
  }
}

async function rememberErrorTrace(env, trace) {
  if (!env?.KV || !trace?.trace_id) return;
  try {
    const errors = (await readJson(env, 'trace:errors')) || [];
    const next = [
      {
        trace_id: trace.trace_id,
        raw_message: trace.raw_message || '',
        chat_id: trace.chat_id || '',
        error_message: trace.error_message || '',
        final_status: trace.final_status || 'failed',
        updated_at: trace.updated_at || new Date().toISOString()
      },
      ...errors.filter(item => item.trace_id !== trace.trace_id)
    ].slice(0, ERROR_LIST_LIMIT);
    await env.KV.put('trace:errors', JSON.stringify(next), { expirationTtl: TRACE_TTL_SECONDS });
  } catch (err) {
    console.error('trace_error_index_failed', err.message);
    await sendCriticalAlert(env, {
      trace_id: trace?.trace_id || '',
      stage: 'diagnostics_failure',
      error_type: err.name || 'DiagnosticsError',
      error_message: err.message,
      raw_message: trace?.raw_message || '',
      timestamp: new Date().toISOString()
    });
  }
}

async function rememberCriticalError(env, error) {
  const existing = await readJson(env, 'alert:last_error');
  const same = existing && existing.fingerprint === error.fingerprint;
  await writeJson(env, 'alert:last_error', {
    ...error,
    repeat_count: same ? Number(existing.repeat_count || 1) + 1 : 1,
    updated_at: new Date().toISOString()
  });
}

async function shouldSuppressAlert(env, error) {
  if (!env?.KV) return { suppressed: false, count: 1 };
  const seconds = Number(env.ERROR_ALERT_SUPPRESS_SECONDS || DEFAULT_ALERT_SUPPRESS_SECONDS);
  const key = `alert:suppress:${error.fingerprint}`;
  const existing = await readJson(env, key);
  if (existing) {
    const count = Number(existing.count || 1) + 1;
    await writeJson(env, key, { ...existing, count, last_seen_at: new Date().toISOString() }, seconds);
    return { suppressed: true, count };
  }
  await writeJson(env, key, { fingerprint: error.fingerprint, count: 1, first_seen_at: new Date().toISOString() }, seconds);
  return { suppressed: false, count: 1 };
}

async function readJson(env, key) {
  if (!env?.KV) return null;
  try {
    const raw = await env.KV.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function writeJson(env, key, value, expirationTtl = TRACE_TTL_SECONDS) {
  if (!env?.KV) return;
  try {
    await env.KV.put(key, JSON.stringify(value), { expirationTtl });
  } catch (err) {
    console.error('diagnostics_write_failed', err.message);
  }
}

function normalizeCriticalError(details = {}) {
  const errorMessage = details.error_message || details.message || 'خطای نامشخص';
  const errorType = details.error_type || classifyError(errorMessage);
  const stage = details.stage || 'unknown';
  const rawMessage = details.raw_message || '';
  const traceId = details.trace_id || '';
  const timestamp = details.timestamp || new Date().toISOString();
  const fingerprint = stableHash(`${stage}|${errorType}|${errorMessage}`);
  return {
    timestamp,
    trace_id: traceId,
    stage,
    error_type: errorType,
    error_message: errorMessage,
    raw_message: rawMessage,
    fingerprint,
    repeat_count: details.repeat_count || 1
  };
}

function formatCriticalAlert(error) {
  return [
    '🚨 BOT ERROR',
    '',
    'Time:',
    formatTehranTime(error.timestamp),
    '',
    'Trace:',
    error.trace_id || 'بدون کد پیگیری',
    '',
    'Stage:',
    error.stage || 'unknown',
    '',
    'Error Type:',
    error.error_type || 'Error',
    '',
    'Error:',
    error.error_message || '',
    '',
    'Message:',
    error.raw_message || ''
  ].join('\n');
}

function ownerChatIdFor(env) {
  return String(env?.OWNER_CHAT_ID || env?.AUTHORIZED_CHAT_ID || '').trim();
}

function lastStageName(trace) {
  const stages = Array.isArray(trace?.stages) ? trace.stages : [];
  const last = [...stages].reverse().find(stage => stage.stage !== 'telegram_reply_completed');
  return last?.stage || '';
}

function classifyError(message = '') {
  const text = String(message || '').toLowerCase();
  if (text.includes('sheets') || text.includes('google') || text.includes('oauth')) return 'GoogleApiError';
  if (text.includes('telegram')) return 'TelegramApiError';
  if (text.includes('parser')) return 'ParserError';
  if (text.includes('validation')) return 'ValidationError';
  if (text.includes('timeout')) return 'TimeoutError';
  if (text.includes('subrequests')) return 'WorkerLimitError';
  return 'Error';
}

function stableHash(value) {
  let hash = 2166136261;
  const text = String(value || '');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function formatTehranTime(value) {
  const date = value ? new Date(value) : new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`;
}

function isSuccessfulTrace(trace) {
  if (!trace || isDiagnosticCommand(trace.raw_message)) return false;
  const status = String(trace.final_status || '');
  return ['shadow_logged', 'written', 'saved', 'accepted'].includes(status);
}

function shortJson(value) {
  if (!value) return '';
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text.length > 500 ? `${text.slice(0, 500)}...` : text;
  } catch {
    return String(value || '');
  }
}

function isDiagnosticCommand(text = '') {
  const value = String(text || '').trim();
  return value.startsWith('/debug') || value === '/health_full' || value === '/last_error' || value === '/system_status';
}
