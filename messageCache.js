const GEMINI_CACHE_TTL_SECONDS = 5 * 60;

export async function getCachedGeminiResult(env, chatId, text) {
  if (!env.KV) return null;
  try {
    const key = await cacheKey(chatId, text);
    const raw = await env.KV.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.error('Gemini cache read failed:', err.message);
    return null;
  }
}

export async function setCachedGeminiResult(env, chatId, text, items) {
  if (!env.KV) return;
  try {
    const key = await cacheKey(chatId, text);
    await env.KV.put(key, JSON.stringify({
      status: 'ready',
      items,
      created_at: new Date().toISOString()
    }), { expirationTtl: GEMINI_CACHE_TTL_SECONDS });
  } catch (err) {
    console.error('Gemini cache write failed:', err.message);
  }
}

export async function markPendingGeminiResult(env, chatId, text, queueKey) {
  if (!env.KV) return;
  try {
    const key = await cacheKey(chatId, text);
    await env.KV.put(key, JSON.stringify({
      status: 'pending',
      queue_key: queueKey,
      created_at: new Date().toISOString()
    }), { expirationTtl: GEMINI_CACHE_TTL_SECONDS });
  } catch (err) {
    console.error('Gemini pending cache write failed:', err.message);
  }
}

async function cacheKey(chatId, text) {
  const normalized = String(text || '').trim().replace(/\s+/g, ' ');
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${chatId}:${normalized}`)
  );
  const hash = [...new Uint8Array(digest)]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
  return `gemini_cache_${hash}`;
}
