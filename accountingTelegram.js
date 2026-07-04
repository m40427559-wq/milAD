import { createSheetsAccountingCore } from './accountingCore.js';

export async function saveParsedItemToAccountingCore(env, item, context = {}) {
  if (context.source === 'telegram') requireTelegramRequestIdentity(context.requestIdentity || context.request_identity);
  const defaultAccountId = env.DEFAULT_ACCOUNT_ID || 'acc_business_cash_toman';
  const core = createSheetsAccountingCore(env, {
    actor: context.chatId || env.AUTHORIZED_CHAT_ID || 'admin',
    defaultAccountId,
    requestContext: context.requestContext || null
  });
  const transaction = await core.createPendingFromParsedItem({
    ...item,
    account_id: item.account_id || defaultAccountId
  }, {
    actor: context.chatId || env.AUTHORIZED_CHAT_ID || 'admin',
    chat_id: context.chatId || '',
    raw_text: context.rawText || item.raw_text || '',
    source: context.source || 'text',
    parser_used: context.parserUsed || item.parser_used || 'rules',
    idempotency_key: context.idempotencyKey || '',
    request_identity: context.requestIdentity || context.request_identity || null,
    operation_step: context.operationStep || context.operation_step || item.type || 'parsed_item'
  });
  return {
    transaction,
    message: formatAccountingCoreResult(transaction),
    duplicate: Boolean(transaction?.__idempotent_replay)
  };
}

export async function findParsedItemReplayInAccountingCore(env, context = {}) {
  const core = createSheetsAccountingCore(env, {
    actor: context.chatId || env.AUTHORIZED_CHAT_ID || 'admin',
    defaultAccountId: env.DEFAULT_ACCOUNT_ID || 'acc_business_cash_toman',
    requestContext: context.requestContext || null
  });
  return core.findParsedItemReplay({
    request_identity: context.requestIdentity || context.request_identity || null,
    operation_step: context.operationStep || context.operation_step || 'parsed_item'
  });
}

export async function saveInternalTransferToAccountingCore(env, transfer, context = {}) {
  if (context.source === 'telegram') requireTelegramRequestIdentity(context.requestIdentity || context.request_identity);
  const core = createSheetsAccountingCore(env, {
    actor: context.chatId || env.AUTHORIZED_CHAT_ID || 'admin',
    defaultAccountId: env.DEFAULT_ACCOUNT_ID || 'acc_business_cash_toman',
    requestContext: context.requestContext || null
  });
  const result = await core.createInternalTransfer({
    fromAccountId: transfer.source_account_id || transfer.from?.account_id,
    toAccountId: transfer.destination_account_id || transfer.to?.account_id,
    amount: transfer.amount_original,
    baseCurrencyAmount: transfer.amount_rial,
    currencyId: transfer.currency_original || 'TOMAN',
    rawText: context.rawText || transfer.raw_text || '',
    parserUsed: context.parserUsed || 'account_transfer',
    source: context.source || 'text',
    chatId: context.chatId || '',
    requestIdentity: context.requestIdentity || context.request_identity || null,
    operationStep: context.operationStep || context.operation_step || 'internal_transfer',
    actor: context.chatId || env.AUTHORIZED_CHAT_ID || 'admin',
    descriptionOut: `Internal transfer out to ${transfer.to?.name || transfer.destination_account_id || ''}`.trim(),
    descriptionIn: `Internal transfer in from ${transfer.from?.name || transfer.source_account_id || ''}`.trim(),
    confidence: transfer.confidence || '1'
  });

  requireInternalTransferWriteEvidence(result.transactions);
  return {
    status: result.duplicate ? 'duplicate_returned' : 'written',
    message: formatInternalTransferResult(result.transactions),
    transaction: result.transaction,
    transactions: result.transactions,
    target_sheet: 'Transactions',
    target_row: result.transactions.map(row => row.__target_row).join(','),
    duplicate: Boolean(result.duplicate)
  };
}

function requireTelegramRequestIdentity(identity = {}) {
  const chatId = String(identity?.chat_id || '').trim();
  const updateId = String(identity?.update_id || '').trim();
  const messageId = String(identity?.message_id || '').trim();
  const sourceEventId = String(identity?.source_event_id || '').trim();
  if (
    identity?.source_type !== 'telegram' ||
    !chatId ||
    !updateId ||
    !messageId ||
    sourceEventId !== `telegram:${chatId}:${updateId}:${messageId}`
  ) {
    const error = new Error('Telegram accounting write requires complete request identity');
    error.code = 'MISSING_REQUEST_IDENTITY';
    throw error;
  }
}

export function formatAccountingCoreResult(transaction) {
  if (!transaction) return 'تراکنش حسابداری ثبت نشد.';
  if (transaction.status === 'posted') {
    return [
      'تراکنش حسابداری ثبت شد.',
      '',
      `شناسه: ${transaction.transaction_id}`,
      `وضعیت: ثبت شده`
    ].join('\n');
  }
  const blockers = String(transaction.posting_blockers || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  const blockerText = blockers.length
    ? `\nنیاز به تکمیل: ${blockers.join('، ')}`
    : '';
  return [
    'تراکنش حسابداری به صورت پیش نویس ثبت شد.',
    '',
    `شناسه: ${transaction.transaction_id}`,
    `وضعیت: در انتظار تکمیل${blockerText}`
  ].join('\n');
}

function requireInternalTransferWriteEvidence(transactions = []) {
  if (!Array.isArray(transactions) || transactions.length !== 2) {
    throw new Error('Internal transfer write requires exactly two Transactions rows');
  }
  const types = transactions.map(row => String(row.transaction_type || '').toLowerCase()).sort();
  if (types[0] !== 'transfer_in' || types[1] !== 'transfer_out') {
    throw new Error('Internal transfer write missing transfer_in/transfer_out rows');
  }
  const correlationIds = new Set(transactions.map(row => row.correlation_id).filter(Boolean));
  if (correlationIds.size !== 1) {
    throw new Error('Internal transfer rows must share correlation_id');
  }
  for (const transaction of transactions) {
    if (transaction.__target_sheet !== 'Transactions' || !transaction.__target_row) {
      throw new Error('Internal transfer write missing Transactions row evidence');
    }
    if (!transaction.transaction_id || !transaction.correlation_id) {
      throw new Error('Internal transfer write missing transaction identifiers');
    }
    if (transaction.status !== 'posted') {
      throw new Error(`Internal transfer row is not posted: ${transaction.status || 'missing'}`);
    }
    if (!transaction.account_id || !transaction.amount || !transaction.base_currency_amount) {
      throw new Error('Internal transfer write missing required transaction fields');
    }
  }
}

function formatInternalTransferResult(transactions = []) {
  const out = transactions.find(row => String(row.transaction_type || '').toLowerCase() === 'transfer_out');
  const input = transactions.find(row => String(row.transaction_type || '').toLowerCase() === 'transfer_in');
  return [
    'انتقال داخلی ثبت شد.',
    '',
    `از حساب: ${out?.account_id || ''}`,
    `به حساب: ${input?.account_id || ''}`,
    `مبلغ: ${Number(out?.amount || input?.amount || 0).toLocaleString('fa-IR')} تومان`
  ].join('\n');
}
