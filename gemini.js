// ============================================
// gemini.js - quota-aware Gemini integration
// ============================================

const MODELS = ['gemini-2.5-flash'];
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_GEMINI_RETRIES = 2;

const SYSTEM_PROMPT = `تو یک دستیار مالی حرفه‌ای فارسی‌زبان هستی.

قوانین تبدیل مبلغ به ریال:
- تومان و تومن در 10 ضرب می‌شوند.
- ریال بدون تبدیل ذخیره می‌شود.
- اگر واحد پول مشخص نیست، فقط وقتی متن مالی رایج ایرانی است تومان فرض کن و confidence را پایین‌تر بگذار.

account_scope باید فقط یکی از این‌ها باشد:
personal, business, unknown

قانون scope:
- شخصی، خانه، غذا، درمان، موبایل، اینترنت، خرید شخصی => personal
- صادرات، کشاورزی، دامداری، سورتینگ، حمل‌ونقل، سردخانه، راننده، کامیون، بسته‌بندی، شرکت، تجارت و هزینه‌های کاری => business

اگر account_scope برابر business است، در صورت امکان business_project را یکی از این‌ها بگذار:
export, agriculture, livestock, sorting, transportation, cold_storage, packing, trade, company

type باید یکی از این‌ها باشد:
expense, income, debt, receivable, reminder, report, unknown

خروجی فقط JSON آرایه باشد:
[{
  "type": "expense",
  "amount_rial": 600000,
  "amount_original": 60000,
  "currency_original": "TOMAN",
  "amount_display": "60,000 تومان",
  "category": "food",
  "description": "نان",
  "person": "",
  "account_scope": "personal",
  "business_project": "",
  "customer_name": "",
  "date": "today",
  "datetime": "",
  "confidence": 0.95,
  "needs_clarification": false,
  "clarification_question": ""
}]

فقط JSON آرایه. بدون توضیح.`;

export class GeminiServiceError extends Error {
  constructor(status, body, message) {
    super(message || `Gemini HTTP ${status}`);
    this.name = 'GeminiServiceError';
    this.status = status;
    this.body = body || '';
  }
}

export function isGeminiQuotaError(err) {
  return err?.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(err?.body || '');
}

export function isGeminiUnavailableError(err) {
  return isGeminiQuotaError(err) || err?.status === 503 || /UNAVAILABLE/i.test(err?.body || '');
}

export function getGeminiUserMessage(err) {
  if (isGeminiQuotaError(err)) {
    return 'ظرفیت هوش مصنوعی امروز یا این لحظه پر شده. پیام‌های ساده بدون هوش مصنوعی پردازش می‌شوند، اما پیام‌های پیچیده را چند دقیقه بعد بفرستید.';
  }
  if (err?.status === 503 || /UNAVAILABLE/i.test(err?.body || '')) {
    return 'هوش مصنوعی موقتاً شلوغ است. چند دقیقه دیگر دوباره امتحان کنید.';
  }
  return 'هوش مصنوعی موقتاً در دسترس نیست. پیام ساده‌تر بفرستید یا چند دقیقه دیگر دوباره امتحان کنید.';
}

async function fetchWithRetry(url, options, maxRetries = MAX_GEMINI_RETRIES) {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.ok) return res;

      const body = await res.text();
      console.error(`Gemini error body (${res.status}):`, body);
      lastError = new GeminiServiceError(res.status, body);

      if (!shouldRetry(res.status, body, attempt, maxRetries)) {
        throw lastError;
      }

      const wait = retryDelayMs(attempt);
      console.warn(`Gemini ${res.status}, retry ${attempt + 1}/${maxRetries} after ${Math.round(wait)}ms`);
      await delay(wait);
    } catch (err) {
      lastError = err;
      if (err instanceof GeminiServiceError) throw err;
      if (attempt >= maxRetries) break;

      const wait = retryDelayMs(attempt);
      console.warn(`Gemini network error, retry ${attempt + 1}/${maxRetries} after ${Math.round(wait)}ms`, err.message);
      await delay(wait);
    }
  }

  throw lastError;
}

function shouldRetry(status, body, attempt, maxRetries) {
  if (attempt >= maxRetries) return false;
  if (status === 429 && /RESOURCE_EXHAUSTED|daily|quota/i.test(body || '')) return false;
  return status === 429 || status === 503 || status >= 500;
}

function retryDelayMs(attempt) {
  const base = 1200 * Math.pow(2, attempt);
  const jitter = Math.random() * 700;
  return base + jitter;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function extractJSONArray(raw) {
  if (!raw) return null;
  const attempts = [
    () => JSON.parse(raw.trim()),
    () => JSON.parse(raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim()),
    () => {
      const s = raw.indexOf('[');
      const e = raw.lastIndexOf(']');
      if (s === -1 || e === -1) throw new Error('array not found');
      return JSON.parse(raw.slice(s, e + 1));
    },
    () => {
      const s = raw.indexOf('{');
      const e = raw.lastIndexOf('}');
      if (s === -1 || e === -1) throw new Error('object not found');
      return [JSON.parse(raw.slice(s, e + 1))];
    }
  ];

  for (const attempt of attempts) {
    try {
      const parsed = attempt();
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {}
  }

  return null;
}

export async function parseMessageWithGemini(text, env) {
  const model = MODELS[0];
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${env.GEMINI_API_KEY}`;
  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `${SYSTEM_PROMPT}\n\nپیام: ${text}` }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 700 }
    })
  });

  const data = await res.json();
  if (data.error) {
    const body = JSON.stringify(data.error);
    console.error('Gemini response error body:', body);
    throw new GeminiServiceError(data.error.code || 0, body, data.error.message);
  }

  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return [fallback(text)];

  const parsed = extractJSONArray(raw);
  if (!parsed) return [fallback(text)];

  const ts = new Date().toISOString();
  return parsed.map(item => ({ ...item, timestamp: ts, raw_text: text, parser_used: 'gemini' }));
}

export async function transcribeAudio(audioBase64, env) {
  const model = MODELS[0];
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${env.GEMINI_API_KEY}`;
  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [
        { text: 'این فایل صوتی فارسی است. فقط متن آن را بنویس.' },
        { inline_data: { mime_type: 'audio/ogg', data: audioBase64 } }
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: 300 }
    })
  });

  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

export async function parseImageWithGemini(imageBase64, mimeType, env) {
  const model = MODELS[0];
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${env.GEMINI_API_KEY}`;
  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [
        { text: `این تصویر یا PDF یک فیش، فاکتور یا سند مالی فارسی است. اطلاعات مالی را استخراج کن.\n${SYSTEM_PROMPT}` },
        { inline_data: { mime_type: mimeType, data: imageBase64 } }
      ] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 700 }
    })
  });

  const data = await res.json();
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return [fallback('image')];

  const parsed = extractJSONArray(raw);
  if (!parsed) return [fallback('image')];

  const ts = new Date().toISOString();
  return parsed.map(item => ({ ...item, timestamp: ts, parser_used: 'gemini_image' }));
}

function fallback(text) {
  return {
    type: 'unknown',
    raw_text: text,
    timestamp: new Date().toISOString(),
    needs_clarification: false,
    parser_used: 'gemini'
  };
}
