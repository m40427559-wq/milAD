const DEFAULT_PENDING_TTL_SECONDS = 300;
const EXPIRY_MARKER_TTL_SECONDS = 600;

export function createPendingStateRepository(env, options = {}) {
  const pendingTtlSeconds = Number(options.pendingTtlSeconds || DEFAULT_PENDING_TTL_SECONDS);

  return {
    async get(identity) {
      const chatId = chatIdFromIdentity(identity);
      if (!chatId) return null;
      try {
        const raw = await env.KV.get(pendingKey(chatId));
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },

    async save(identity, state, ttlSeconds = pendingTtlSeconds) {
      const chatId = requireChatId(identity);
      const normalized = {
        ...state,
        chat_id: String(state?.chat_id || chatId),
        updated_at: new Date().toISOString()
      };
      await env.KV.put(pendingKey(chatId), JSON.stringify(normalized), { expirationTtl: ttlSeconds });
      if (normalized.kind === 'unknown_account_registration') {
        await env.KV.put(accountRegistrationExpiryKey(chatId), '1', { expirationTtl: EXPIRY_MARKER_TTL_SECONDS });
      } else {
        await env.KV.delete(accountRegistrationExpiryKey(chatId));
      }
      if (normalized.kind === 'insufficient_funds') {
        await env.KV.put(insufficientFundsExpiryKey(chatId), '1', { expirationTtl: EXPIRY_MARKER_TTL_SECONDS });
      } else {
        await env.KV.delete(insufficientFundsExpiryKey(chatId));
      }
      return normalized;
    },

    async clear(identity) {
      const chatId = requireChatId(identity);
      await env.KV.delete(pendingKey(chatId));
      await env.KV.delete(accountRegistrationExpiryKey(chatId));
      await env.KV.delete(insufficientFundsExpiryKey(chatId));
    },

    async consumeExpiredFunding(identity) {
      const chatId = requireChatId(identity);
      const key = insufficientFundsExpiryKey(chatId);
      const marker = await env.KV.get(key);
      if (!marker) return false;
      await env.KV.delete(key);
      return true;
    },

    async consumeExpiredAccountRegistration(identity) {
      const chatId = requireChatId(identity);
      const key = accountRegistrationExpiryKey(chatId);
      const marker = await env.KV.get(key);
      if (!marker) return false;
      await env.KV.delete(key);
      return true;
    }
  };
}

export function pendingKey(chatId) {
  return `pending_${String(chatId || '').trim()}`;
}

export function insufficientFundsExpiryKey(chatId) {
  return `pending_insufficient_funds_expiry_${String(chatId || '').trim()}`;
}

export function accountRegistrationExpiryKey(chatId) {
  return `pending_account_registration_expiry_${String(chatId || '').trim()}`;
}

function requireChatId(identity) {
  const chatId = chatIdFromIdentity(identity);
  if (!chatId) {
    const error = new Error('Pending State Repository requires chat identity');
    error.code = 'MISSING_PENDING_IDENTITY';
    throw error;
  }
  return chatId;
}

function chatIdFromIdentity(identity) {
  if (typeof identity === 'string' || typeof identity === 'number') return String(identity).trim();
  return String(identity?.chatId || identity?.chat_id || identity?.requestIdentity?.chat_id || '').trim();
}
