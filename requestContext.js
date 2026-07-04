export function createTelegramRequestContext(update = {}, message = {}, ownership = {}) {
  const chatId = String(message?.chat?.id || '').trim();
  const updateId = String(update?.update_id || '').trim();
  const messageId = String(message?.message_id || '').trim();
  const requestIdentity = {
    source_type: 'telegram',
    chat_id: chatId,
    update_id: updateId,
    message_id: messageId,
    source_event_id: chatId && updateId && messageId
      ? `telegram:${chatId}:${updateId}:${messageId}`
      : ''
  };

  return {
    telegram_user_id: String(ownership.telegram_user_id || message?.from?.id || '').trim(),
    chat_id: chatId,
    business_id: String(ownership.business_id || '').trim(),
    membership_role: String(ownership.membership_role || '').trim(),
    permissions: Array.isArray(ownership.permissions) ? [...ownership.permissions] : [],
    requestIdentity,
    accountsSnapshot: null,
    accountsPromise: null,
    transactionsSnapshot: null,
    transactionsPromise: null,
    accountIndex: new Map(),
    repositoryTables: new Map(),
    idempotencyResults: new Map(),
    accessTokenPromise: null,
    subrequestDiagnostics: {}
  };
}

export function requireTelegramRequestIdentity(identity = {}) {
  const chatId = String(identity.chat_id || '').trim();
  const updateId = String(identity.update_id || '').trim();
  const messageId = String(identity.message_id || '').trim();
  const expected = chatId && updateId && messageId
    ? `telegram:${chatId}:${updateId}:${messageId}`
    : '';
  if (
    identity.source_type !== 'telegram' ||
    !chatId ||
    !updateId ||
    !messageId ||
    !expected ||
    identity.source_event_id !== expected
  ) {
    const error = new Error('Telegram accounting write requires complete request identity');
    error.code = 'MISSING_REQUEST_IDENTITY';
    throw error;
  }
  return identity;
}
