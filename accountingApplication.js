import { getAccountBalanceSnapshot } from './account-balance-service.mjs';
import {
  findParsedItemReplayInAccountingCore,
  saveInternalTransferToAccountingCore,
  saveParsedItemToAccountingCore
} from './accountingTelegram.js';
import { requireTelegramRequestIdentity } from './requestContext.js';

export async function postFinancialItem(env, item, context = {}) {
  const requestContext = requireRequestContext(context.requestContext);
  const requestIdentity = requireTelegramRequestIdentity(context.requestIdentity || requestContext.requestIdentity);
  const operationStep = String(context.operationStep || item?.operation_step || item?.type || 'parsed_item').trim();
  if (!operationStep) throw new Error('Accounting operation step is required');

  if (item?.type === 'expense') {
    const replay = await findParsedItemReplayInAccountingCore(env, {
      chatId: context.chatId || requestContext.chat_id,
      requestIdentity,
      operationStep,
      requestContext
    });
    if (replay) {
      requestContext.idempotencyResults.set(operationStep, replay);
      return replayResult(replay);
    }
    await requireSufficientExpenseBalance(env, item, context, requestContext);
  }

  const coreResult = await saveParsedItemToAccountingCore(env, item, {
    chatId: context.chatId || requestContext.chat_id,
    rawText: context.rawText || item?.raw_text || '',
    parserUsed: context.parserUsed || item?.parser_used || 'rules',
    source: 'telegram',
    traceId: context.traceId || '',
    requestIdentity,
    operationStep,
    requestContext,
    telegram_user_id: requestContext.telegram_user_id,
    business_id: requestContext.business_id,
    membership_role: requestContext.membership_role,
    permissions: requestContext.permissions
  });
  requestContext.idempotencyResults.set(operationStep, coreResult);
  if (!coreResult.duplicate) patchTransactionSnapshot(requestContext, coreResult.transaction);
  requireTransactionWriteEvidence(coreResult.transaction);
  return {
    message: coreResult.message,
    transaction: coreResult.transaction,
    target_sheet: coreResult.transaction?.__target_sheet || 'Transactions',
    target_row: coreResult.transaction?.__target_row || '',
    duplicate: Boolean(coreResult.duplicate)
  };
}

export async function postInternalTransfer(env, transfer, context = {}) {
  const requestContext = requireRequestContext(context.requestContext);
  const requestIdentity = requireTelegramRequestIdentity(context.requestIdentity || requestContext.requestIdentity);
  const result = await saveInternalTransferToAccountingCore(env, transfer, {
    ...context,
    chatId: context.chatId || requestContext.chat_id,
    source: 'telegram',
    requestIdentity,
    requestContext,
    telegram_user_id: requestContext.telegram_user_id,
    business_id: requestContext.business_id,
    membership_role: requestContext.membership_role,
    permissions: requestContext.permissions
  });
  for (const transaction of result.transactions || []) patchTransactionSnapshot(requestContext, transaction);
  return result;
}

export function financialWriteStatus(result) {
  return result?.duplicate ? 'duplicate_returned' : 'written';
}

export function isInsufficientFundsError(error) {
  return error?.code === 'INSUFFICIENT_FUNDS';
}

async function requireSufficientExpenseBalance(env, item, context, requestContext) {
  const accountId = String(item?.account_id || '').trim();
  const expenseAmount = Number(item?.amount_rial || 0);
  if (!accountId || !expenseAmount) return;

  if (typeof context.loadAccounts !== 'function' || typeof context.loadTransactions !== 'function') {
    const error = new Error('Balance Guard requires request-scoped account and transaction loaders');
    error.code = 'BALANCE_CONTEXT_UNAVAILABLE';
    throw error;
  }
  const [runtimeAccounts, entries] = await Promise.all([
    context.loadAccounts(),
    context.loadTransactions()
  ]);
  const snapshot = await getAccountBalanceSnapshot({ accountId, runtimeAccounts, entries });
  if (!snapshot) {
    const error = new Error(`Balance unavailable for account ${accountId}`);
    error.code = 'BALANCE_UNAVAILABLE';
    throw error;
  }
  const currentBalance = Number(snapshot.balance_irr || 0);
  if (currentBalance >= expenseAmount) return;

  const details = {
    kind: 'insufficient_funds',
    raw_text: context.rawText || item.raw_text || '',
    parsed_expense_item: item,
    item,
    account_id: accountId,
    account_name: snapshot.account_name || item.account_name || item.paid_by_account || accountId,
    current_balance: currentBalance,
    expense_amount: expenseAmount,
    shortage_amount: expenseAmount - currentBalance,
    parser_used: context.parserUsed || item.parser_used || 'rules',
    chat_id: String(context.chatId || requestContext.chat_id || ''),
    timestamp: new Date().toISOString()
  };
  if (typeof context.pendingState?.save !== 'function') {
    const error = new Error('Insufficient-funds workflow requires a Pending State port');
    error.code = 'PENDING_STATE_UNAVAILABLE';
    throw error;
  }
  await context.pendingState.save(details);
  const error = new Error(`Insufficient funds for ${accountId}`);
  error.code = 'INSUFFICIENT_FUNDS';
  error.details = details;
  throw error;
}

function requireRequestContext(requestContext) {
  if (!requestContext || typeof requestContext !== 'object') {
    const error = new Error('Accounting Application requires a per-invocation Request Context');
    error.code = 'MISSING_REQUEST_CONTEXT';
    throw error;
  }
  return requestContext;
}

function replayResult(transaction) {
  return {
    message: '',
    transaction,
    target_sheet: transaction?.__target_sheet || 'Transactions',
    target_row: transaction?.__target_row || '',
    duplicate: true
  };
}

function patchTransactionSnapshot(requestContext, transaction) {
  if (!transaction?.transaction_id || !Array.isArray(requestContext.transactionsSnapshot)) return;
  const normalized = {
    ...transaction,
    __rowNumber: Number(transaction.__rowNumber || transaction.__target_row || 0) || undefined
  };
  const index = requestContext.transactionsSnapshot.findIndex(
    candidate => String(candidate.transaction_id || '') === String(transaction.transaction_id)
  );
  if (index === -1) requestContext.transactionsSnapshot.push(normalized);
  else requestContext.transactionsSnapshot[index] = { ...requestContext.transactionsSnapshot[index], ...normalized };
}

function requireTransactionWriteEvidence(transaction = {}) {
  if (transaction.__target_sheet !== 'Transactions') throw new Error('Accounting write did not target Transactions');
  if (!transaction.__target_row) throw new Error('Accounting write missing Transactions row evidence');
  if (!transaction.transaction_id || !transaction.correlation_id) {
    throw new Error('Accounting write missing transaction identifiers');
  }
  if (transaction.status !== 'posted') {
    throw new Error(`Accounting write did not create a posted Transaction: ${transaction.status || 'missing'}`);
  }
  if (!transaction.account_id || !transaction.amount || !transaction.base_currency_amount) {
    throw new Error('Accounting write missing required transaction fields');
  }
}
