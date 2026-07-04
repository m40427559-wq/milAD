// ============================================
// telegram.js - deterministic Telegram transport
// ============================================

import { routeIntentV13 } from './intentRouterV13.js';
import { getReport, listSheetTitles, logToSheets, searchTransactions } from './sheets.js';
import {
  deleteAllActiveReminders,
  deleteReminderByCode,
  handleReminderCommand,
  isReminderDeleteCommand,
  isReminderDeleteAllConfirmation,
  isReminderDeleteOneConfirmation,
  formatJalaliDateTime,
  saveReminder,
  validateReminderInput,
  applyDaypart,
  reminderTaskText
} from './reminders.js';
import { parseWithRules, validateParsedItem } from './ruleParser.js';
import {
  financialWriteStatus,
  isInsufficientFundsError,
  postFinancialItem,
  postInternalTransfer
} from './accountingApplication.js';
import { ACCOUNTING_CORE_SHEETS } from './accountingConfig.js';
import {
  buildFundingTransfer,
  buildIncomeFundingItem,
  FUNDING_METHODS,
  createFundingWorkflow,
  firstPresentation,
  STAGES
} from './fundingWorkflow.js';
import { createPendingStateRepository } from './pendingStateRepository.js';
import {
  applyAccountHints,
  formatDefaultAccountPrompt,
  formatDefaultAccountSetMessage,
  getUserDefaultAccountId,
  isDefaultAccountCommand,
  parseAccountCommand
} from './accountTracking.js';
import { getAccountBalanceReport, getAccountBalanceSnapshot, loadRuntimeAccounts, loadRuntimeTransactions, mergeRuntimeAccount } from './account-balance-service.mjs';
import { ensureOnboardedAccount, parseOpeningBalance } from './accountOnboarding.js';
import { createTelegramRequestContext } from './requestContext.js';
import {
  createTrace,
  formatErrorTraces,
  formatCriticalError,
  formatTraceDebug,
  formatTraceStages,
  formatTraceSummary,
  getErrorTraces,
  getLastCriticalError,
  getLastSuccessfulTrace,
  getLastTrace,
  getTrace,
  markTraceFailed,
  recordTraceStage
} from './diagnostics.js';

const TELEGRAM_API = 'https://api.telegram.org/bot';
const INVOCATION_FINANCIAL_CONTEXT = Symbol('invocation_financial_context');
const MSG_INSUFFICIENT = 'پیام دریافت شد، اما برای ثبت حسابداری کافی نیست. لطفاً نوع تراکنش، مبلغ، طرف حساب و واحد پول را مشخص کنید.';
const MSG_MULTIPLE_AMOUNTS = 'پیام چند مبلغ دارد.';
const MSG_MISSING_FIELDS = 'پیام ناقص است و ثبت نشد. لطفاً اطلاعات لازم را کامل بفرستید.';
const MSG_SHADOW_ACCEPTED = 'پیام دریافت و در حالت آزمایشی بررسی شد. ثبت قطعی هنوز انجام نشده است.';
const MSG_SHEETS_WRITTEN = 'ثبت شد. ردیف مربوطه در شیت ذخیره شد.';
const MSG_SHEETS_FAILED = 'پیام دریافت شد، اما ذخیره در شیت با خطا مواجه شد. لطفاً بعداً دوباره بررسی کنید.';
const MSG_AMOUNT_NOT_FOUND = 'متوجه مبلغ نشدم.';
const MSG_TYPE_NOT_FOUND = 'نوع تراکنش مشخص نیست.';
const MSG_CATEGORY_NOT_FOUND = 'دسته بندی قابل تشخیص نیست.';
const MSG_UNCLEAR_TEXT = 'متن واضح نیست. لطفاً پیام را ساده‌تر بنویس یا جزئیات بیشتری بده.';

const MSG_FUNDING_TRANSFER_SOURCE_PENDING = '\u06cc\u06a9 \u0647\u0632\u06cc\u0646\u0647 \u0646\u06cc\u0645\u0647\u200c\u062a\u0645\u0627\u0645 \u062f\u0627\u0631\u06cc.\n\u0646\u0627\u0645 \u062d\u0633\u0627\u0628 \u0645\u0628\u062f\u0623 \u0631\u0627 \u0628\u0641\u0631\u0633\u062a \u06cc\u0627 \u00ab\u0644\u063a\u0648\u00bb \u0628\u0632\u0646.';

// Account Onboarding confirmation buttons (text fallback preserved via isAccountRegistrationYes/No).
const ONBOARD_CONFIRM = Object.freeze({
  PREFIX: 'acct:onboard:v1',
  YES: 'acct:onboard:v1:yes',
  NO: 'acct:onboard:v1:no'
});
const MSG_STALE_CALLBACK = '\u0627\u06cc\u0646 \u0627\u0646\u062a\u062e\u0627\u0628 \u062f\u06cc\u06af\u0631 \u0645\u0639\u062a\u0628\u0631 \u0646\u06cc\u0633\u062a.\n\u0644\u0637\u0641\u0627\u064b \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0632 \u062f\u06a9\u0645\u0647\u200c\u0647\u0627\u06cc \u062c\u062f\u06cc\u062f \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646.';
const MSG_ADD_ACCOUNT_NAME_PROMPT = '\u0646\u0627\u0645 \u062d\u0633\u0627\u0628 \u062c\u062f\u06cc\u062f \u0631\u0627 \u0628\u0641\u0631\u0633\u062a \u062a\u0627 \u0627\u0636\u0627\u0641\u0647 \u0634\u0648\u062f\u060c \u06cc\u0627 \u00ab\u0644\u063a\u0648\u00bb \u0628\u0632\u0646.';

// Ambiguous reminder time (1\u201312 without a daypart): the user picks the period.
// Text fallback (\u0635\u0628\u062d/\u0638\u0647\u0631/\u0639\u0635\u0631/\u0634\u0628/\u0628\u0627\u0645\u062f\u0627\u062f) reaches the same resolution.
const REMTIME = Object.freeze({ PREFIX: 'remtime:v1', AM: 'remtime:v1:am', PM: 'remtime:v1:pm' });

function toFaDigits(value) {
  return String(value).replace(/\d/g, digit => '\u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9'[Number(digit)]);
}

// The two daypart words offered for a given ambiguous hour.
function ambiguousDaypartWords(hour) {
  if (hour === 12) return { am: '\u0638\u0647\u0631', pm: '\u0634\u0628' };
  return { am: '\u0635\u0628\u062d', pm: hour <= 6 ? '\u0639\u0635\u0631' : '\u0634\u0628' };
}

function ambiguousTimePresentation(hour) {
  const words = ambiguousDaypartWords(hour);
  const h = toFaDigits(hour);
  return {
    text: `\u0633\u0627\u0639\u062a ${h} \u0645\u0646\u0638\u0648\u0631\u062a \u06a9\u062f\u0627\u0645 \u0627\u0633\u062a\u061f`,
    replyMarkup: {
      inline_keyboard: [[
        { text: `${h} ${words.am}`, callback_data: REMTIME.AM },
        { text: `${h} ${words.pm}`, callback_data: REMTIME.PM }
      ]]
    }
  };
}

function extractDaypartWord(text) {
  const value = String(text || '');
  for (const word of ['\u0628\u0639\u062f\u0627\u0632\u0638\u0647\u0631', '\u0628\u0639\u062f \u0627\u0632 \u0638\u0647\u0631', '\u0635\u0628\u062d', '\u0638\u0647\u0631', '\u0639\u0635\u0631', '\u0634\u0628', '\u0628\u0627\u0645\u062f\u0627\u062f']) {
    if (value.includes(word)) return word;
  }
  return '';
}

export async function handleTelegramUpdate(update, env) {
  const callbackQuery = update.callback_query || null;
  const message = update.message || update.edited_message || callbackQuery?.message;
  if (!message) return;

  const trace = createTrace(update, message);
  if (message.text && isBalanceQuery(message.text)) trace.skip_persistence = true;
  const chatId = message.chat.id.toString();
  attachFinancialRequestContext(trace, createTelegramRequestContext(update, message, {
    telegram_user_id: callbackQuery?.from?.id || message?.from?.id || ''
  }));
  await recordTraceStage(env, trace, 'received_update', {
    raw_message: message.text || message.caption || callbackQuery?.data || '',
    chat_id: chatId,
    final_status: 'received'
  });
  console.log('telegram_update_received', JSON.stringify({
    update_id: update.update_id || '',
    trace_id: trace.trace_id,
    chat_id: chatId,
    has_text: Boolean(message.text),
    has_voice: Boolean(message.voice),
    has_photo: Boolean(message.photo),
    has_document: Boolean(message.document),
    has_callback: Boolean(callbackQuery)
  }));

  try {
    if (chatId !== env.AUTHORIZED_CHAT_ID) {
      console.log('telegram_unauthorized_chat', JSON.stringify({ update_id: update.update_id || '', trace_id: trace.trace_id, chat_id: chatId }));
      await recordTraceStage(env, trace, 'authorization_checked', {
        authorized: false,
        final_status: 'unauthorized'
      });
      await reply(env, chatId, 'دسترسی غیرمجاز است.', trace);
      return;
    }
    await recordTraceStage(env, trace, 'authorization_checked', {
      authorized: true,
      final_status: 'authorized'
    });
    console.log('telegram_authorized_chat', JSON.stringify({ update_id: update.update_id || '', trace_id: trace.trace_id, chat_id: chatId }));

    if (callbackQuery) return handleCallbackQuery(callbackQuery, env, trace);
    if (message.voice) return handleVoice(message, env, trace);
    if (message.photo) return handlePhoto(message, env, trace);
    if (message.document) return handleDocument(message, env, trace);
    if (message.text) return handleText(message, env, trace);

    await recordTraceStage(env, trace, 'failed', {
      final_status: 'unsupported_message',
      error_message: 'Unsupported Telegram message type'
    });
    return reply(env, chatId, 'این نوع پیام هنوز پشتیبانی نمی‌شود.', trace);
  } catch (err) {
    if (isInsufficientFundsError(err)) {
      await recordTraceStage(env, trace, 'validation_completed', {
        account_id: err.details?.account_id || '',
        final_status: 'insufficient_funds',
        error_message: err.message
      });
      return replyWithPresentation(env, chatId, fundingPresentationFromTrace(trace, err.details), trace);
    }
    console.error('telegram_handler_failed', JSON.stringify({ trace_id: trace.trace_id, chat_id: chatId, error: err.message }));
    await markTraceFailed(env, trace, err);
    return reply(env, chatId, formatUserError(trace), trace);
    return reply(env, chatId, 'پیام دریافت شد، اما پردازش با خطا مواجه شد. لطفاً دوباره امتحان کنید.', trace);
  }
}

// ─── Text Handler ─────────────────────────────────────────────

async function handleCallbackQuery(callbackQuery, env, trace) {
  const message = callbackQuery.message || {};
  const chatId = message.chat?.id?.toString?.() || '';
  const callbackData = String(callbackQuery.data || '');
  // Acknowledge exactly once, up front, then route by namespace. Each branch
  // produces at most one user-facing reply and stops further routing.
  await answerCallbackQuery(env, callbackQuery.id);

  // Account Onboarding confirmation buttons reuse the existing text owner.
  if (callbackData.startsWith(`${ONBOARD_CONFIRM.PREFIX}:`)) {
    return handleOnboardingConfirmationCallback(env, chatId, callbackData, trace);
  }

  // Ambiguous reminder time period selection.
  if (callbackData.startsWith(`${REMTIME.PREFIX}:`)) {
    return handleReminderTimeCallback(env, chatId, callbackData, trace);
  }

  // Funding (fund:v1:*) and account-selection (acctsel:v1:*) callbacks.
  const workflow = buildFundingWorkflow(env, chatId, trace);
  const result = await workflow.handleCallback(callbackData, {
    identity: getFundingIdentity(trace)
  });

  // ➕ افزودن حساب bridges into the existing Account Onboarding owner and
  // returns to funding source selection — it never posts a transfer.
  if (result.status === 'add_account_requested') {
    return startAddAccountFromFunding(env, chatId, result, trace);
  }

  await recordTraceStage(env, trace, 'validation_completed', {
    intent: 'FUNDING_WORKFLOW',
    funding_status: result.status,
    final_status: result.status === 'completed' ? 'written' : result.status
  });
  return replyWithPresentation(env, chatId, result.presentation, trace);
}

async function handleOnboardingConfirmationCallback(env, chatId, callbackData, trace) {
  const pending = await getPending(env, chatId);
  if (pending?.kind !== 'unknown_account_registration') {
    return reply(env, chatId, MSG_STALE_CALLBACK, trace);
  }
  // Translate the button into the same yes/no the text handler already accepts.
  const answerText = callbackData === ONBOARD_CONFIRM.NO ? 'نه' : 'بله';
  await handleUnknownAccountRegistration(env, chatId, answerText, pending, trace);
}

async function startAddAccountFromFunding(env, chatId, result, trace) {
  // Preserve the funding parent (workflow state only — no financial truth) so we
  // can return to source selection after onboarding completes or cancels.
  await setPending(env, chatId, {
    kind: 'unknown_account_registration',
    stage: 'await_name',
    return_to: 'funding_source_selection',
    funding_parent_state: result.state,
    chat_id: chatId,
    timestamp: new Date().toISOString()
  });
  await recordTraceStage(env, trace, 'validation_completed', {
    intent: 'ACCOUNT_ONBOARDING',
    final_status: 'add_account_awaiting_name'
  });
  return replyWithPresentation(env, chatId, {
    text: MSG_ADD_ACCOUNT_NAME_PROMPT,
    replyMarkup: { inline_keyboard: [[{ text: 'لغو', callback_data: ONBOARD_CONFIRM.NO }]] }
  }, trace);
}

// Persist an incomplete reminder and prompt for the missing part. Ambiguous time
// (1–12, no daypart) shows inline period buttons; other gaps use the text prompt.
async function setReminderIncompletePending(env, chatId, base, reminderValidation, trace) {
  const pending = {
    kind: 'reminder_completion',
    item: base.item,
    raw_text: base.raw_text,
    missing: reminderValidation.reason || 'missing_datetime',
    parser_used: base.parser_used || 'rules',
    timestamp: new Date().toISOString(),
    chat_id: chatId
  };
  if (reminderValidation.reason === 'ambiguous_time') {
    pending.ambiguous_hour = reminderValidation.ambiguous_hour;
    pending.ambiguous_minute = reminderValidation.ambiguous_minute || 0;
  }
  await setPending(env, chatId, pending);
  await recordTraceStage(env, trace, 'validation_completed', {
    final_status: 'needs_clarification',
    error_message: reminderValidation.message
  });
  if (reminderValidation.reason === 'ambiguous_time') {
    await replyWithPresentation(env, chatId, ambiguousTimePresentation(reminderValidation.ambiguous_hour), trace);
  } else {
    await reply(env, chatId, formatReminderIncompleteReplyUx(reminderValidation.reason), trace);
  }
}

// Resolve an ambiguous reminder time with the chosen daypart, then save exactly
// one reminder. Re-validates the full datetime; never writes before resolution.
async function completeAmbiguousReminder(env, chatId, pending, daypartWord, trace) {
  const resolvedHour = applyDaypart(Number(pending.ambiguous_hour), daypartWord);
  const reminderResult = await saveReminder(env, pending.item, chatId, {
    forceTime: { hour: resolvedHour, minute: Number(pending.ambiguous_minute || 0) }
  });
  if (reminderResult.duplicate) {
    await clearPending(env, chatId);
    await reply(env, chatId, formatReminderDuplicateReplyUx(reminderResult.existingReminder), trace);
    return true;
  }
  if (!reminderResult.saved) {
    await replyWithPresentation(env, chatId, ambiguousTimePresentation(pending.ambiguous_hour), trace);
    return true;
  }
  await clearPending(env, chatId);
  await recordTraceStage(env, trace, 'sheet_write_completed', {
    target_sheet: 'Reminders',
    final_status: 'saved'
  });
  await reply(env, chatId, formatReminderSuccessReplyUx(pending.item, reminderResult.reminder), trace);
  return true;
}

async function handleReminderTimeCallback(env, chatId, callbackData, trace) {
  const pending = await getPending(env, chatId);
  if (pending?.kind !== 'reminder_completion' || pending.missing !== 'ambiguous_time' || pending.ambiguous_hour == null) {
    // Stale: the pending was already resolved/cleared (e.g. a duplicate tap).
    return reply(env, chatId, MSG_STALE_CALLBACK, trace);
  }
  const words = ambiguousDaypartWords(Number(pending.ambiguous_hour));
  const word = callbackData === REMTIME.PM ? words.pm : words.am;
  return completeAmbiguousReminder(env, chatId, pending, word, trace);
}

async function handleText(message, env, trace) {
  const text = message.text.trim();
  const chatId = message.chat.id.toString();
  const legacyIntent = classifyIntent(text);
  const balanceQuery = isBalanceQuery(text);
  const intentRoute = legacyIntent === 'SYSTEM' || legacyIntent === 'CHAT'
    ? { intent: legacyIntent, confidence: legacyIntent === 'CHAT' ? 1 : 0, candidates: [], conflicts: [], requiresConfirmation: false, requiresClarification: false, reason: 'legacy_command_or_chat' }
    : routeIntentV13(text);
  const initialIntent = legacyIntent === 'SYSTEM' || legacyIntent === 'CHAT'
    ? legacyIntent
    : balanceQuery ? 'REPORT' : intentRoute.intent;
  await recordTraceStage(env, trace, 'intent_classified', {
    intent: initialIntent,
    router_result: intentRoute,
    final_status: 'intent_classified'
  });

  if (text === '/start') {
    await logMessageStatus(env, text, chatId, 'handled', 'command_start', 'command', [], 1);
    await recordTraceStage(env, trace, 'validation_completed', { final_status: 'command_start' });
    return reply(env, chatId, getWelcome(), trace);
  }
  if (text.startsWith('/debug') || text === '/health_full' || text === '/last_error' || text === '/system_status') {
    return handleAdminCommand(text, env, chatId, trace);
  }
  if (text === '/report_daily') return reply(env, chatId, await getReport(env, 'daily', 'all'), trace);
  if (text === '/report_monthly') return reply(env, chatId, await getReport(env, 'monthly', 'all'), trace);
  if (text === '/report_personal') return reply(env, chatId, await getReport(env, 'monthly', 'personal'), trace);
  if (text === '/report_business') return reply(env, chatId, await getReport(env, 'monthly', 'business'), trace);
  if (text === '/report_export') return reply(env, chatId, await getReport(env, 'monthly', 'business', 'summary', 'export'), trace);
  if (text === '/debts') return reply(env, chatId, await getReport(env, 'all', 'all', 'debts'), trace);
  if (text === '/receivables') return reply(env, chatId, await getReport(env, 'all', 'all', 'receivables'), trace);
  if (text.startsWith('/search ')) return reply(env, chatId, await searchTransactions(env, text.slice(8)), trace);
  if (text === '/help') return reply(env, chatId, getHelp(), trace);

  const pending = await getPending(env, chatId);
  if (!pending && await consumeExpiredAccountRegistration(env, chatId)) {
    return reply(env, chatId, 'مهلت ثبت حساب تمام شد. لطفاً تراکنش اصلی را دوباره بفرست.', trace);
  }
  if (!pending && await consumeExpiredInsufficientFunds(env, chatId)) {
    return reply(env, chatId, 'مهلت تأمین موجودی تمام شد. لطفاً تراکنش اصلی را دوباره بفرست.', trace);
  }
  // Balance queries stay read-only during Funding AND nested Add-Account
  // onboarding; they must not consume or advance the pending workflow.
  const pendingIsFundingScoped = pending?.kind === 'insufficient_funds'
    || (pending?.kind === 'unknown_account_registration' && pending?.return_to === 'funding_source_selection');
  if (pendingIsFundingScoped && balanceQuery) {
    const runtimeAccounts = await getInvocationAccounts(env, trace, getFinancialRequestContext(trace, chatId));
    const messageText = await getAccountBalanceReport({ env, queryText: text, runtimeAccounts });
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: 'REPORT',
      final_status: 'balance_query_read_only'
    });
    return reply(env, chatId, messageText, trace);
  }
  if (shouldBlockAccountingCommandDuringFunding(pending, initialIntent, text)) {
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: 'FUNDING_WORKFLOW',
      final_status: 'funding_pending_input_required'
    });
    return reply(env, chatId, MSG_FUNDING_TRANSFER_SOURCE_PENDING, trace);
  }
  if (pending?.kind === 'reminder_delete_all_confirmation' && await handlePendingResponse(env, chatId, text, pending, trace)) return;

  let reminderCommand;
  if (isReminderDeleteCommand(text)) {
    reminderCommand = await runReminderCommand(env, chatId, text, trace);
    if (reminderCommand?.handled) return finishReminderCommand(env, chatId, text, reminderCommand, trace);
  }

  if (pending && await handlePendingResponse(env, chatId, text, pending, trace)) return;

  if (isDefaultAccountCommand(text)) {
    await setPending(env, chatId, {
      kind: 'default_account_selection',
      timestamp: new Date().toISOString(),
      chat_id: chatId
    });
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: 'ACCOUNT_SETTINGS',
      final_status: 'needs_default_account_selection'
    });
    return reply(env, chatId, await formatDefaultAccountPrompt(env, chatId), trace);
  }

  if (intentRoute.requiresClarification && initialIntent === 'UNKNOWN') {
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: 'UNKNOWN',
      final_status: 'needs_clarification',
      error_message: MSG_UNCLEAR_TEXT
    });
    return reply(env, chatId, MSG_UNCLEAR_TEXT, trace);
  }

  if (initialIntent === 'CHAT') {
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: 'CHAT',
      final_status: 'chat_reply'
    });
    return reply(env, chatId, chatReply(text), trace);
  }

  if (initialIntent === 'NOTE') {
    await saveNote(env, chatId, text, trace);
    await recordTraceStage(env, trace, 'sheet_write_completed', {
      intent: 'NOTE',
      target_sheet: 'KV:notes',
      final_status: 'note_saved'
    });
    return reply(env, chatId, 'یادداشت ذخیره شد.', trace);
  }

  reminderCommand = await runReminderCommand(env, chatId, text, trace);
  if (reminderCommand?.handled) return finishReminderCommand(env, chatId, text, reminderCommand, trace);

  let accountCommand;
  try {
    accountCommand = parseAccountCommand(text);
  } catch (err) {
    await markTraceFailed(env, trace, err, {
      stage: 'parser_completed',
      error_type: 'ParserError',
      raw_message: text
    });
    return reply(env, chatId, 'پیام دریافت شد، اما پردازش با خطا مواجه شد. لطفاً دوباره امتحان کنید.', trace);
  }
  if (accountCommand) {
    const accountIntent = accountCommandIntent(accountCommand);
    await recordTraceStage(env, trace, 'parser_completed', {
      parser_result: accountCommand,
      intent: accountIntent,
      transaction_type: accountCommand.type,
      category: 'account',
      amount: accountCommand.amount_rial || '',
      currency: accountCommand.currency_original || '',
      scope: 'business',
      confidence: '1',
      final_status: 'account_command_parsed'
    });
    if (accountCommand.type === 'internal_transfer') {
      if (accountCommand.needs_clarification) {
        await recordTraceStage(env, trace, 'validation_completed', {
          intent: accountIntent,
          final_status: 'needs_clarification',
          error_message: accountCommand.clarification_question || 'internal transfer needs clarification'
        });
        return reply(env, chatId, accountCommand.clarification_question || MSG_UNCLEAR_TEXT, trace);
      }
      try {
        const requestContext = getFinancialRequestContext(trace, chatId);
        const transferResult = await postInternalTransfer(env, accountCommand, {
          chatId,
          rawText: text,
          parserUsed: 'account_transfer',
          traceId: trace?.trace_id || '',
          requestIdentity: requestContext.requestIdentity,
          operationStep: 'internal_transfer',
          requestContext
        });
        await recordTraceStage(env, trace, 'validation_completed', {
          intent: accountIntent,
          final_status: 'validated',
          transaction_type: accountCommand.type,
          amount: accountCommand.amount_rial || '',
          currency: accountCommand.currency_original || '',
          confidence: accountCommand.confidence || 1
        });
        await recordTraceStage(env, trace, 'sheet_write_completed', {
          intent: accountIntent,
          target_sheet: transferResult.target_sheet || 'Transactions',
          target_row: transferResult.target_row || '',
          transaction_id: transferResult.transaction?.transaction_id || '',
          correlation_id: transferResult.transaction?.correlation_id || '',
          final_status: transferResult.status || 'written'
        });
        return reply(env, chatId, transferResult.message || MSG_SHEETS_WRITTEN, trace);
      } catch (err) {
        await markTraceFailed(env, trace, err, {
          stage: 'sheet_write_completed',
          error_type: 'InternalTransferWriteError',
          raw_message: text,
          target_sheet: 'Transactions'
        });
        return reply(env, chatId, MSG_SHEETS_FAILED, trace);
      }
    }
    if (accountCommand.type === 'account_report') {
      const runtimeAccounts = await getInvocationAccounts(env, trace);
      const messageText = await getAccountBalanceReport({ env, queryText: text, runtimeAccounts });
      await recordTraceStage(env, trace, 'validation_completed', {
        intent: accountIntent,
        final_status: 'report_query'
      });
      return reply(env, chatId, messageText, trace);
    }
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: accountIntent,
      final_status: 'unsupported_legacy_account_command',
      error_message: 'Legacy account-balance mutation is disabled'
    });
    return reply(env, chatId, 'این دستور قدیمی موجودی غیرفعال است؛ برای ثبت مالی، تراکنش یا انتقال داخلی را بفرست.', trace);
  }

  let ruleResult;
  try {
    ruleResult = parseWithRules(text);
  } catch (err) {
    await markTraceFailed(env, trace, err, {
      stage: 'parser_completed',
      error_type: 'ParserError',
      raw_message: text
    });
    return reply(env, chatId, 'پیام دریافت شد، اما پردازش با خطا مواجه شد. لطفاً دوباره امتحان کنید.', trace);
  }
  console.log('telegram_parser_result', JSON.stringify({
    chat_id: chatId,
    raw_text: text,
    parser_used: 'rules',
    reason: ruleResult.reason || '',
    item_count: ruleResult.items?.length || 0,
    requires_clarification: Boolean(ruleResult.requires_clarification),
    unsupported_reason: ruleResult.unsupported_reason || '',
    confidence: ruleResult.confidence || 0
  }));
  const parsedIntent = intentFromRuleResult(ruleResult, initialIntent);
  await recordTraceStage(env, trace, 'parser_completed', {
    parser_result: ruleResult,
    intent: parsedIntent,
    transaction_type: ruleResult.items?.[0]?.type || '',
    category: ruleResult.items?.[0]?.category || '',
    amount: ruleResult.items?.[0]?.amount_display || ruleResult.items?.[0]?.amount_rial || '',
    currency: ruleResult.items?.[0]?.currency_original || '',
    scope: ruleResult.items?.[0]?.account_scope || '',
    confidence: ruleResult.confidence || 0,
    final_status: 'parsed'
  });
  if (shouldPersistDiagnosticsForIntent(parsedIntent) && ruleResult.items.length) {
    await logMessageStatus(env, text, chatId, 'parsed', ruleResult.reason || 'rules', 'rules', {
      intent: parsedIntent,
      items: ruleResult.items
    }, ruleResult.confidence);
  }

  if (ruleResult.items.length && hasUsableRuleResult(ruleResult.items)) {
    return processItems(ruleResult.items, env, chatId, text, 'rules', trace);
  }

  if (!ruleResult.items.length && initialIntent === 'REPORT') {
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: 'REPORT',
      final_status: 'report_query'
    });
    return reply(env, chatId, await getRoutedReport(env, text, trace), trace);
  }

  if (!ruleResult.items.length && initialIntent === 'REMINDER') {
    return processItems([buildRoutedReminderItem(text)], env, chatId, text, 'router_v13', trace);
  }

  if (!ruleResult.items.length && initialIntent === 'UNKNOWN') {
    await recordTraceStage(env, trace, 'validation_completed', {
      intent: 'UNKNOWN',
      final_status: 'needs_clarification',
      error_message: MSG_UNCLEAR_TEXT
    });
    return reply(env, chatId, MSG_UNCLEAR_TEXT, trace);
  }

  if (!ruleResult.items.length && ruleResult.reason === 'multiple_amounts') {
    await logMessageStatus(env, text, chatId, 'needs_clarification', 'multiple_amounts', 'rules', ruleResult, ruleResult.confidence);
    console.log('telegram_rejected', JSON.stringify({ chat_id: chatId, raw_text: text, reason: 'multiple_amounts' }));
    await recordTraceStage(env, trace, 'validation_completed', {
      final_status: 'needs_clarification',
      error_message: MSG_MULTIPLE_AMOUNTS
    });
    return reply(env, chatId, MSG_MULTIPLE_AMOUNTS, trace);
  }

  await logMessageStatus(
    env,
    text,
    chatId,
    'rejected',
    ruleResult.reason || 'unsupported_rule_based_input',
    'rules',
    ruleResult,
    ruleResult.confidence || 0
  );
  await recordTraceStage(env, trace, 'validation_completed', {
    final_status: 'unsupported_rule_based_input',
    error_message: 'No deterministic parser result; financial write rejected'
  });
  return reply(env, chatId, rejectionMessage(ruleResult.reason, ruleResult.items?.[0] || {}), trace);
}

async function processItems(items, env, chatId, rawText, parserUsed, trace) {
  if (!items?.length) {
    await logMessageStatus(env, rawText, chatId, 'rejected', 'empty_items', parserUsed, {}, 0);
    await recordTraceStage(env, trace, 'validation_completed', {
      final_status: 'rejected',
      error_message: rejectionMessage('empty_items')
    });
    return reply(env, chatId, rejectionMessage('empty_items'), trace);
  }

  if (items.length > 1) {
    return processMultipleItems(items, env, chatId, rawText, parserUsed, trace);
  }

  for (const rawItem of items) {
    let item;
    try {
      item = validateParsedItem(rawItem, rawText, parserUsed);
      item = attachTelegramRequestIdentity(item, trace, chatId, item.type || 'parsed_item');
      item = await applyAccountHintsForChat(env, chatId, item, rawText, trace);
    } catch (err) {
      await markTraceFailed(env, trace, err, {
        stage: 'validation_completed',
        error_type: 'ValidationError',
        raw_message: rawText
      });
      return reply(env, chatId, 'پیام دریافت شد، اما اعتبارسنجی آن با خطا مواجه شد. لطفاً دوباره امتحان کنید.', trace);
    }
    await recordTraceStage(env, trace, 'validation_completed', {
      transaction_type: item.type || '',
      category: item.category || '',
      amount: item.amount_display || item.amount_rial || '',
      currency: item.currency_original || '',
      scope: item.account_scope || '',
      confidence: item.confidence || 0,
      final_status: 'validated'
    });

    if (!item || item.type === 'unknown') {
      await logMessageStatus(env, rawText, chatId, 'rejected', 'unknown_type', parserUsed, item || {}, item?.confidence || 0);
      await recordTraceStage(env, trace, 'validation_completed', {
        final_status: 'rejected',
        error_message: rejectionMessage('unknown_type', item)
      });
      await reply(env, chatId, rejectionMessage('unknown_type', item), trace);
      continue;
    }

    if (item.type === 'report') {
      await reply(env, chatId, await getReport(
        env,
        item.period || 'daily',
        item.account_scope || 'all',
        item.report_type || 'summary',
        item.business_project || '',
        item.filters || {}
      ), trace);
      continue;
    }

    if ((item.type === 'expense' || item.type === 'income') && item.account_scope === 'unknown') {
      await setPending(env, chatId, { kind: 'scope_clarification', item });
      await logMessageStatus(env, rawText, chatId, 'needs_clarification', 'missing_scope', parserUsed, item, item.confidence);
      await recordTraceStage(env, trace, 'validation_completed', {
        final_status: 'needs_clarification',
        error_message: rejectionMessage('missing_scope', item)
      });
      await reply(env, chatId, rejectionMessage('missing_scope', item), trace);
      continue;
    }

    if ((item.type === 'debt' || item.type === 'receivable') && item.needs_clarification && item.clarification_question === 'شخصی است یا کاری؟') {
      await setPending(env, chatId, { kind: 'scope_clarification', item });
      await logMessageStatus(env, rawText, chatId, 'needs_clarification', 'missing_scope', parserUsed, item, item.confidence);
      await recordTraceStage(env, trace, 'validation_completed', {
        final_status: 'needs_clarification',
        error_message: rejectionMessage('missing_scope', item)
      });
      await reply(env, chatId, rejectionMessage('missing_scope', item), trace);
      continue;
    }

    if (item.needs_clarification && item.clarification_question) {
      const unknownAccount = item.account_resolution === 'unknown_account';
      const pendingKind = unknownAccount ? 'unknown_account_registration' : 'confirmation';
      await setPending(env, chatId, unknownAccount
        ? buildUnknownAccountPending(item, rawText, parserUsed, chatId)
        : { kind: pendingKind, item });
      await logMessageStatus(env, rawText, chatId, 'needs_clarification', item.clarification_question, parserUsed, item, item.confidence);
      await recordTraceStage(env, trace, 'validation_completed', {
        final_status: 'needs_clarification',
        error_message: rejectionMessage('needs_clarification', item)
      });
      if (unknownAccount) {
        await replyWithPresentation(env, chatId, unknownAccountConfirmationPresentation(item.unknown_account_text), trace);
      } else {
        await reply(env, chatId, rejectionMessage('needs_clarification', item), trace);
      }
      continue;
    }

    if (item.type === 'reminder') {
      const reminderValidation = validateReminderInput(item);
      if (!reminderValidation.complete) {
        await setReminderIncompletePending(env, chatId, { item, raw_text: rawText, parser_used: parserUsed }, reminderValidation, trace);
        continue;
      }
      const reminderResult = await saveReminder(env, item, chatId);
      if (reminderResult.duplicate) {
        await setPending(env, chatId, {
          kind: 'reminder_duplicate',
          item,
          existingReminder: reminderResult.existingReminder,
          raw_text: rawText,
          timestamp: new Date().toISOString(),
          chat_id: chatId
        });
        await recordTraceStage(env, trace, 'sheet_write_completed', {
          target_sheet: 'Reminders',
          final_status: 'duplicate'
        });
        await reply(env, chatId, formatReminderDuplicateReplyUx(reminderResult.existingReminder), trace);
        continue;
      }
      await recordTraceStage(env, trace, 'sheet_write_completed', {
        target_sheet: 'Reminders',
        final_status: 'saved'
      });
      await reply(env, chatId, formatReminderSuccessReplyUx(item, reminderResult?.reminder), trace);
      continue;
    }

    try {
      const result = await persistGuardedFinancialItem(env, item, chatId, rawText, parserUsed, trace);
      console.log('telegram_persist_success', JSON.stringify({
        chat_id: chatId,
        trace_id: trace?.trace_id || '',
        raw_text: rawText,
        parser_used: parserUsed,
        mode: 'canonical',
        transaction_id: result.transaction?.transaction_id || '',
        status: result.transaction?.status || 'written'
      }));
      await recordTraceStage(env, trace, 'sheet_write_completed', {
        target_sheet: result.target_sheet || result.transaction?.__target_sheet || targetSheetForItem(item, env),
        target_row: result.target_row || result.transaction?.__target_row || '',
        transaction_id: result.transaction?.transaction_id || '',
        correlation_id: result.transaction?.correlation_id || '',
        final_status: financialWriteStatus(result)
      });
      await reply(env, chatId, formatAcceptedMessage(item, result.message || MSG_SHEETS_WRITTEN), trace);
    } catch (err) {
      if (isInsufficientFundsError(err)) {
        await recordTraceStage(env, trace, 'validation_completed', {
          account_id: err.details?.account_id || '',
          final_status: 'insufficient_funds',
          error_message: err.message
        });
        await replyWithPresentation(env, chatId, fundingPresentationFromTrace(trace, err.details), trace);
        continue;
      }
      console.error('telegram_persist_failed', JSON.stringify({ trace_id: trace?.trace_id || '', chat_id: chatId, raw_text: rawText, error: err.message }));
      await logMessageStatus(env, rawText, chatId, 'rejected', 'sheets_write_failed', parserUsed, { item, error: err.message }, item.confidence);
      await markTraceFailed(env, trace, err, {
        stage: 'sheet_write_completed',
        error_type: 'GoogleApiError',
        target_sheet: targetSheetForItem(item, env)
      });
      await reply(env, chatId, formatUserError(trace), trace);
    }
  }
}

async function processMultipleItems(items, env, chatId, rawText, parserUsed, trace) {
  const saved = [];
  const clarifications = [];
  let unknownCount = 0;

  for (const [itemIndex, rawItem] of items.entries()) {
    let item;
    try {
      item = validateParsedItem(rawItem, rawText, parserUsed);
      item = attachTelegramRequestIdentity(item, trace, chatId, `${item.type || 'parsed_item'}:${itemIndex}`);
      item = await applyAccountHintsForChat(env, chatId, item, item.raw_text || rawText, trace);
    } catch (err) {
      await markTraceFailed(env, trace, err, {
        stage: 'validation_completed',
        error_type: 'ValidationError',
        raw_message: rawText
      });
      return reply(env, chatId, 'پیام دریافت شد، اما اعتبارسنجی آن با خطا مواجه شد. لطفاً دوباره امتحان کنید.', trace);
    }

    if (!item || item.type === 'unknown') {
      unknownCount += 1;
      continue;
    }

    if (item.type === 'report') {
      await reply(env, chatId, await getReport(
        env,
        item.period || 'daily',
        item.account_scope || 'all',
        item.report_type || 'summary',
        item.business_project || '',
        item.filters || {}
      ), trace);
      continue;
    }

    const needsScope = (
      ((item.type === 'expense' || item.type === 'income') && item.account_scope === 'unknown') ||
      ((item.type === 'debt' || item.type === 'receivable') && item.needs_clarification && item.clarification_question === 'شخصی است یا کاری؟')
    );

    if (needsScope || (item.needs_clarification && item.clarification_question)) {
      clarifications.push(item);
      if (clarifications.length === 1) {
        const unknownAccount = !needsScope && item.account_resolution === 'unknown_account';
        await setPending(env, chatId, unknownAccount
          ? {
              ...buildUnknownAccountPending(item, rawText, parserUsed, chatId),
              original_transcript: rawText,
              ambiguous_item: item,
              parsed_clear_items: saved
            }
          : {
              kind: needsScope ? 'scope_clarification' : 'confirmation',
              original_transcript: rawText,
              ambiguous_item: item,
              item,
              parsed_clear_items: saved,
              timestamp: new Date().toISOString(),
              chat_id: chatId
            });
      }
      continue;
    }

    try {
      if (item.type === 'reminder') {
        const reminderValidation = validateReminderInput(item);
        if (!reminderValidation.complete) {
          clarifications.push({ ...item, clarification_question: reminderValidation.message });
          continue;
        }
        const reminderResult = await saveReminder(env, item, chatId);
        if (reminderResult.duplicate) {
          clarifications.push({ ...item, clarification_question: formatReminderDuplicateReplyUx(reminderResult.existingReminder) });
          continue;
        }
        saved.push(item);
      } else {
        const result = await persistGuardedFinancialItem(env, item, chatId, rawText, parserUsed, trace);
        saved.push({ ...item, persist_result: result });
      }
    } catch (err) {
      await safeLog(env, rawText, parserUsed, item, err.message, item.confidence);
      await markTraceFailed(env, trace, err, {
        stage: 'sheet_write_completed',
        error_type: 'GoogleApiError',
        raw_message: rawText,
        target_sheet: targetSheetForItem(item, env)
      });
      clarifications.push({ ...item, clarification_question: 'ذخیره این مورد انجام نشد و نیاز به بررسی دارد.' });
    }
  }

  if (saved.length || clarifications.length || unknownCount) {
    await recordTraceStage(env, trace, 'validation_completed', {
      final_status: clarifications.length || unknownCount ? 'partial_validation' : 'validated',
      confidence: averageConfidence([...saved, ...clarifications])
    });
    await recordTraceStage(env, trace, 'sheet_write_completed', {
      target_sheet: saved[0]?.persist_result?.target_sheet || (saved.length ? 'Transactions' : ''),
      target_row: saved[0]?.persist_result?.target_row || '',
      transaction_id: saved[0]?.persist_result?.transaction?.transaction_id || '',
      correlation_id: saved[0]?.persist_result?.transaction?.correlation_id || '',
      final_status: saved.length ? financialWriteStatus(saved[0]?.persist_result) : 'needs_clarification'
    });
    await safeLog(env, rawText, parserUsed, {
      parser_used: parserUsed,
      voice_transcribed: false,
      multi_event_count: items.length,
      saved_count: saved.length,
      clarification_count: clarifications.length + unknownCount,
      saved,
      clarifications
    }, '', averageConfidence([...saved, ...clarifications]));
    return reply(env, chatId, formatBatchResult(saved, clarifications, unknownCount), trace);
  }

  return sendUnknownMessage(env, chatId, trace);
}

async function runReminderCommand(env, chatId, text, trace) {
  try {
    return await handleReminderCommand(env, chatId, text, trace);
  } catch (err) {
    await markTraceFailed(env, trace, err, {
      stage: 'sheet_write_completed',
      error_type: 'ReminderError',
      raw_message: text
    });
    if (isGoogleSheetsQuotaError(err)) {
      return {
        handled: true,
        type: 'reminder_command',
        status: 'error',
        skip_log: true,
        message: '\u0641\u0639\u0644\u0627\u064b \u0645\u062d\u062f\u0648\u062f\u06cc\u062a Google Sheets \u067e\u0631 \u0634\u062f\u0647.\n\u06cc\u06a9 \u062f\u0642\u06cc\u0642\u0647 \u062f\u06cc\u06af\u0631 \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062a\u062d\u0627\u0646 \u06a9\u0646.'
      };
    }
    return {
      handled: true,
      type: 'reminder_command',
      status: 'error',
      message: 'پیام دریافت شد، اما بروزرسانی یادآوری با خطا مواجه شد. لطفاً بعداً دوباره امتحان کنید.'
    };
  }
}

function isGoogleSheetsQuotaError(err) {
  const message = String(err?.message || err || '');
  return /quota|rate.?limit|Write requests per minute|RESOURCE_EXHAUSTED/i.test(message);
}

async function finishReminderCommand(env, chatId, text, reminderCommand, trace) {
  await recordTraceStage(env, trace, 'parser_completed', {
    parser_result: reminderCommand,
    intent: 'REMINDER',
    transaction_type: reminderCommand.type || 'reminder_command',
    category: 'reminder',
    confidence: 1,
    final_status: reminderCommand.status || 'reminder_command'
  });
  await recordTraceStage(env, trace, 'validation_completed', {
    intent: 'REMINDER',
    final_status: reminderCommand.status || 'reminder_command_validated'
  });
  await recordTraceStage(env, trace, 'sheet_write_completed', {
    intent: 'REMINDER',
    target_sheet: reminderCommand.target_sheet || 'KV:reminders',
    final_status: reminderCommand.status || 'reminder_command_completed'
  });
  if (!reminderCommand.skip_log) {
    await logMessageStatus(env, text, chatId, reminderCommand.status || 'handled', reminderCommand.type || 'reminder_command', 'rules', reminderCommand, 1);
  }
  return reply(env, chatId, reminderCommand.message, trace);
}

async function handlePendingResponse(env, chatId, text, pending, trace) {
  if (pending.kind === 'default_account_selection') {
    const result = await formatDefaultAccountSetMessage(env, chatId, text);
    if (result.ok) {
      await clearPending(env, chatId);
      await recordTraceStage(env, trace, 'validation_completed', {
        intent: 'ACCOUNT_SETTINGS',
        account_id: result.account.account_id,
        final_status: 'default_account_updated'
      });
      await reply(env, chatId, result.message, trace);
      return true;
    }
    await reply(env, chatId, result.message, trace);
    return true;
  }

  if (pending.kind === 'unknown_account_registration') {
    return handleUnknownAccountRegistration(env, chatId, text, pending, trace);
  }

  if (pending.kind === 'insufficient_funds') {
    return handleFundingWorkflowText(env, chatId, text, trace);
  }

  if (pending.kind === 'reminder_delete_all_confirmation') {
    if (isReminderDeleteAllConfirmation(text)) {
      await clearPending(env, chatId);
      const result = await deleteAllActiveReminders(env, chatId, text, trace);
      if (result.list_unavailable) {
        await reply(env, chatId, result.message, trace);
        return true;
      }
      await reply(env, chatId, [
        '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc\u200c\u0647\u0627\u06cc \u0641\u0639\u0627\u0644 \u062d\u0630\u0641 \u0634\u062f\u0646\u062f.',
        `\u062a\u0639\u062f\u0627\u062f: ${Number(result.deleted || 0).toLocaleString('fa-IR')}`
      ].join('\n'), trace);
      return true;
    }
    if (isReminderDeleteCancel(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, '\u062d\u0630\u0641 \u0627\u0646\u062c\u0627\u0645 \u0646\u0634\u062f.', trace);
      return true;
    }
    await reply(env, chatId, '\u0628\u0631\u0627\u06cc \u062a\u0623\u06cc\u06cc\u062f \u062f\u0642\u06cc\u0642\u0627\u064b \u0628\u0646\u0648\u06cc\u0633: \u0628\u0644\u0647 \u0647\u0645\u0647 \u0631\u0627 \u062d\u0630\u0641 \u06a9\u0646', trace);
    return true;
  }

  if (pending.kind === 'reminder_delete_one_confirmation') {
    if (isReminderDeleteOneConfirmation(text)) {
      await clearPending(env, chatId);
      const result = await deleteReminderByCode(env, chatId, pending.reminder_code || pending.reminder?.reminder_code || pending.reminder?.id || '', text, trace);
      await reply(env, chatId, result.deleted
        ? formatReminderDeletedReply(result)
        : '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0628\u0627 \u0627\u06cc\u0646 \u0639\u0646\u0648\u0627\u0646 \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.', trace);
      return true;
    }
    if (isReminderDeleteCancel(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, '\u062d\u0630\u0641 \u0627\u0646\u062c\u0627\u0645 \u0646\u0634\u062f.', trace);
      return true;
    }
    await reply(env, chatId, '\u0628\u0631\u0627\u06cc \u062a\u0623\u06cc\u06cc\u062f \u062f\u0642\u06cc\u0642\u0627\u064b \u0628\u0646\u0648\u06cc\u0633: \u0628\u0644\u0647 \u062d\u0630\u0641 \u06a9\u0646', trace);
    return true;
  }

  if (pending.kind === 'reminder_delete_selection') {
    const index = parsePersianInteger(text);
    const selected = Number.isInteger(index) ? pending.matches?.[index - 1] : null;
    if (selected) {
      await clearPending(env, chatId);
      const result = await deleteReminderByCode(env, chatId, selected.reminder_code || '', text, trace);
      await reply(env, chatId, result.deleted
        ? formatReminderDeletedReply(result)
        : '\u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0628\u0627 \u0627\u06cc\u0646 \u0639\u0646\u0648\u0627\u0646 \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.', trace);
      return true;
    }
    if (isReminderDeleteCancel(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, '\u062d\u0630\u0641 \u0627\u0646\u062c\u0627\u0645 \u0646\u0634\u062f.', trace);
      return true;
    }
    await reply(env, chatId, '\u0634\u0645\u0627\u0631\u0647 \u0645\u0648\u0631\u062f \u0631\u0627 \u0628\u0641\u0631\u0633\u062a.', trace);
    return true;
  }

  if (pending.kind === 'reminder_duplicate') {
    if (isYes(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, 'یادآوری قبلی حفظ شد. اگر می‌خواهید یادآوری جدیدی ثبت کنید، لطفاً متن جدید را ارسال کن.', trace);
      return true;
    }
    if (isNo(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, 'باشه. لطفاً یادآوری جدید را با تاریخ یا ساعت متفاوت ارسال کن.', trace);
      return true;
    }
    await reply(env, chatId, 'برای ادامه، «بله» بفرست تا همان یادآوری حفظ شود یا «نه» بفرست تا یادآوری جدیدی ثبت کنیم.', trace);
    return true;
  }

  if (pending.kind === 'reminder_completion') {
    // Ambiguous-time resolution: the follow-up should be a daypart (text fallback
    // for the inline buttons). Resolve in place against the stored reminder.
    if (pending.missing === 'ambiguous_time' && pending.ambiguous_hour != null) {
      const daypartWord = extractDaypartWord(text);
      if (daypartWord) {
        return completeAmbiguousReminder(env, chatId, pending, daypartWord, trace);
      }
      await replyWithPresentation(env, chatId, ambiguousTimePresentation(pending.ambiguous_hour), trace);
      return true;
    }

    const mergedText = mergePendingReminderText(pending, text);
    const ruleResult = parseWithRules(mergedText);
    const rawItem = ruleResult.items?.find(candidate => candidate?.type === 'reminder') || ruleResult.items?.[0];

    if (rawItem?.type === 'reminder') {
      let item = validateParsedItem(rawItem, mergedText, 'rules');
      item = await applyAccountHintsForChat(env, chatId, item, mergedText, trace);
      const reminderValidation = validateReminderInput(item);

      if (reminderValidation.complete) {
        await clearPending(env, chatId);
        const reminderResult = await saveReminder(env, item, chatId);
        await recordTraceStage(env, trace, 'validation_completed', {
          intent: 'REMINDER',
          final_status: 'clarification_resolved'
        });
        await recordTraceStage(env, trace, 'sheet_write_completed', {
          target_sheet: 'Reminders',
          final_status: 'saved'
        });
        await reply(env, chatId, formatReminderSuccessReplyUx(item, reminderResult?.reminder), trace);
        return true;
        await reply(env, chatId, `â° ÛŒØ§Ø¯Ø¢ÙˆØ± Ø«Ø¨Øª Ø´Ø¯:\nðŸ“ ${item.description}\nðŸ“… ${item.datetime || item.reminder_datetime || ''}`, trace);
        return true;
      }

      await setReminderIncompletePending(env, chatId, { item, raw_text: mergedText, parser_used: 'rules' }, reminderValidation, trace);
      return true;
    }

    await reply(env, chatId, formatReminderIncompleteReplyUx(validateReminderInput({ raw_text: mergedText }).reason), trace);
    return true;
  }

  if (pending.kind === 'scope_clarification') {
    const scopeAnswer = parseScopeAnswer(text);
    if (scopeAnswer.scope) {
      let item = validateParsedItem({
        ...pending.item,
        account_scope: scopeAnswer.scope,
        business_project: pending.item?.business_project || scopeAnswer.business_project || '',
        needs_clarification: false
      }, pending.item?.raw_text || '', 'rules');
      item = await applyAccountHintsForChat(env, chatId, item, item.raw_text || '', trace);
      await clearPending(env, chatId);
      const result = await persistGuardedFinancialItem(env, item, chatId, item.raw_text || '', 'rules', trace);
      await recordTraceStage(env, trace, 'validation_completed', {
        transaction_type: item.type,
        category: item.category,
        amount: item.amount_display || item.amount_rial || '',
        currency: item.currency_original || '',
        scope: item.account_scope || '',
        confidence: item.confidence || 0,
        final_status: 'clarification_resolved'
      });
      await recordTraceStage(env, trace, 'sheet_write_completed', {
        target_sheet: result.target_sheet || result.transaction?.__target_sheet || targetSheetForItem(item, env),
        target_row: result.target_row || result.transaction?.__target_row || '',
        transaction_id: result.transaction?.transaction_id || '',
        correlation_id: result.transaction?.correlation_id || '',
        final_status: financialWriteStatus(result)
      });
      await reply(env, chatId, formatAcceptedMessage(item, result.message || MSG_SHEETS_WRITTEN), trace);
      return true;
    }
    if (isNo(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, 'لغو شد.', trace);
      return true;
    }
    await reply(env, chatId, 'لطفاً فقط یکی از این گزینه‌ها را بفرستید: شخصی، کاری', trace);
    return true;
  }

  const item = pending.item || pending;
  if (isYes(text)) {
    if (item.account_resolution === 'unknown_account' || item.unknown_account_text) {
      await clearPending(env, chatId);
      await reply(env, chatId, 'حساب ناشناخته تأیید نشده است؛ حساب و تراکنش ثبت نشد.', trace);
      return true;
    }
    await clearPending(env, chatId);
    let parsed = validateParsedItem(item, item.raw_text || '', item.parser_used || 'pending');
    parsed = await applyAccountHintsForChat(env, chatId, parsed, parsed.raw_text || '', trace);
    const result = await persistGuardedFinancialItem(env, parsed, chatId, parsed.raw_text || '', parsed.parser_used || 'pending', trace);
    await recordTraceStage(env, trace, 'sheet_write_completed', {
      target_sheet: result.target_sheet || result.transaction?.__target_sheet || targetSheetForItem(parsed, env),
      target_row: result.target_row || result.transaction?.__target_row || '',
      transaction_id: result.transaction?.transaction_id || '',
      correlation_id: result.transaction?.correlation_id || '',
      final_status: financialWriteStatus(result)
    });
    await reply(env, chatId, formatAcceptedMessage(parsed, result.message || MSG_SHEETS_WRITTEN), trace);
    return true;
  }
  if (isNo(text)) {
    await clearPending(env, chatId);
    await reply(env, chatId, 'لغو شد.', trace);
    return true;
  }

  return false;
}

async function handleFundingWorkflowText(env, chatId, text, trace) {
  const workflow = buildFundingWorkflow(env, chatId, trace);
  const result = await workflow.handleText(text, {
    identity: getFundingIdentity(trace)
  });
  if (!result?.handled) return false;
  await recordTraceStage(env, trace, 'validation_completed', {
    intent: 'FUNDING_WORKFLOW',
    funding_status: result.status,
    final_status: result.status === 'completed' ? 'written' : result.status
  });
  await replyWithPresentation(env, chatId, result.presentation, trace);
  return true;
}

// ─── Voice ────────────────────────────────────────────────────

function shouldBlockAccountingCommandDuringFunding(pending, initialIntent, text) {
  if (!isFundingTransferInputPending(pending)) return false;
  if (isNo(text) || isBalanceQuery(text)) return false;
  return String(initialIntent || '').toUpperCase() === 'ACCOUNTING';
}

function isFundingTransferInputPending(pending) {
  if (pending?.kind !== 'insufficient_funds') return false;
  if (pending.method !== FUNDING_METHODS.TRANSFER) return false;
  if (pending.funding_applied) return false;
  return [
    STAGES.WAITING_FUNDING_SOURCE,
    STAGES.WAITING_FUNDING_DETAILS,
    STAGES.READY_TO_APPLY,
    STAGES.FAILED
  ].includes(pending.stage);
}

function mergePendingReminderText(pending, text) {
  const baseText = String(pending.raw_text || pending.item?.raw_text || pending.item?.datetime || pending.item?.reminder_datetime || '').trim();
  const followUp = normalizeReminderFollowUp(pending, text);
  if (!baseText) return followUp;
  if (!followUp) return baseText;
  if (pending.missing === 'missing_date') return `${followUp} ${baseText}`;
  return `${baseText} ${followUp}`;
}

function normalizeReminderFollowUp(pending, text) {
  const followUp = String(text || '').trim();
  if (pending?.missing !== 'missing_time') return followUp;
  if (/^(\d{1,2}|[\u06f0-\u06f9]{1,2})$/.test(followUp)) {
    return `\u0633\u0627\u0639\u062a ${followUp}`;
  }
  return followUp;
}

async function handleVoice(message, env, trace) {
  const chatId = message.chat.id.toString();
  await recordTraceStage(env, trace, 'validation_completed', {
    final_status: 'unsupported_rule_based_input',
    error_message: 'Voice input has no deterministic parser'
  });
  return reply(env, chatId, 'پردازش مالی پیام صوتی فعلاً پشتیبانی نمی‌شود؛ لطفاً متن تراکنش را بفرست.', trace);
}

// ─── Photo ────────────────────────────────────────────────────

async function handlePhoto(message, env, trace) {
  const chatId = message.chat.id.toString();
  await recordTraceStage(env, trace, 'validation_completed', {
    final_status: 'unsupported_rule_based_input',
    error_message: 'Image input has no deterministic parser'
  });
  return reply(env, chatId, 'پردازش مالی تصویر فعلاً پشتیبانی نمی‌شود؛ لطفاً متن تراکنش را بفرست.', trace);
}

// ─── Document/PDF ─────────────────────────────────────────────

async function handleDocument(message, env, trace) {
  const chatId = message.chat.id.toString();
  await recordTraceStage(env, trace, 'validation_completed', {
    final_status: 'unsupported_rule_based_input',
    error_message: 'Document input has no deterministic parser'
  });
  return reply(env, chatId, 'پردازش مالی PDF و سند فعلاً پشتیبانی نمی‌شود؛ لطفاً متن تراکنش را بفرست.', trace);
}

// ─── Formatters ───────────────────────────────────────────────

async function handleAdminCommand(text, env, chatId, trace) {
  await recordTraceStage(env, trace, 'validation_completed', {
    final_status: 'admin_command'
  });

  if (text === '/debug_last') {
    return reply(env, chatId, formatTraceDebug(await getLastTrace(env)), trace);
  }

  if (text === '/debug_errors') {
    return reply(env, chatId, formatErrorTraces(await getErrorTraces(env)), trace);
  }

  if (text.startsWith('/debug_trace ')) {
    const traceId = text.slice('/debug_trace '.length).trim();
    return reply(env, chatId, formatTraceStages(await getTrace(env, traceId)), trace);
  }

  if (text === '/health_full') {
    return reply(env, chatId, await fullHealth(env), trace);
  }

  if (text === '/last_error') {
    return reply(env, chatId, formatCriticalError(await getLastCriticalError(env)), trace);
  }

  if (text === '/system_status') {
    return reply(env, chatId, await systemStatus(env), trace);
  }

  return reply(env, chatId, 'دستور عیب‌یابی شناخته نشد.', trace);
}

async function fullHealth(env) {
  const requiredSecrets = [
    'TELEGRAM_TOKEN',
    'AUTHORIZED_CHAT_ID',
    'OWNER_CHAT_ID',
    'GOOGLE_SHEET_ID',
    'GOOGLE_SERVICE_ACCOUNT_EMAIL',
    'GOOGLE_PRIVATE_KEY'
  ];
  const missing = requiredSecrets.filter(key => !env[key]);
  let sheetStatus = 'بررسی نشد';
  try {
    const titles = await listSheetTitles(env);
    sheetStatus = `متصل - ${titles.length.toLocaleString('fa-IR')} شیت`;
  } catch (err) {
    sheetStatus = `خطا - ${err.message}`;
  }

  return [
    'وضعیت کامل سیستم:',
    'حالت حسابداری: canonical',
    `KV: ${env.KV ? 'فعال' : 'غیرفعال'}`,
    `Google Sheets: ${sheetStatus}`,
    `Secrets: ${missing.length ? `ناقص (${missing.join(', ')})` : 'کامل'}`,
    'نکته: این دستور ensureWorkbook را اجرا نمی‌کند.'
  ].join('\n');
}

async function systemStatus(env) {
  let sheetsStatus = 'بررسی نشد';
  try {
    const titles = await listSheetTitles(env);
    sheetsStatus = `متصل (${titles.length.toLocaleString('fa-IR')} شیت)`;
  } catch (err) {
    sheetsStatus = `خطا: ${err.message}`;
  }

  const telegramStatus = env.TELEGRAM_TOKEN
    ? `آماده${env.OWNER_CHAT_ID ? ' - OWNER_CHAT_ID تنظیم شده' : ' - OWNER_CHAT_ID تنظیم نشده، از AUTHORIZED_CHAT_ID استفاده می‌شود'}`
    : 'خطا: TELEGRAM_TOKEN تنظیم نشده';
  const lastSuccess = await getLastSuccessfulTrace(env);
  const errors = await getErrorTraces(env);
  const lastFailure = errors?.[0] || await getLastCriticalError(env);

  return [
    'وضعیت سیستم:',
    `worker status: فعال`,
    `telegram status: ${telegramStatus}`,
    `sheets status: ${sheetsStatus}`,
    '',
    'آخرین تراکنش موفق:',
    formatTraceSummary(lastSuccess, 'تراکنش موفقی ثبت نشده است.'),
    '',
    'آخرین تراکنش ناموفق:',
    lastFailure
      ? formatTraceSummary(lastFailure, 'تراکنش ناموفقی ثبت نشده است.')
      : 'تراکنش ناموفقی ثبت نشده است.'
  ].join('\n');
}

function formatAcceptedMessage(item, statusMessage = '', balanceResult = null) {
  return formatShortAccountingReply(item);
  const lines = [
    `نوع: ${typeLabel(item.type)}`,
    `دسته: ${categoryLabel(item.category)}`,
    `مبلغ: ${item.amount_display || 'نامشخص'}`,
    `حوزه: ${scopeLabel(item.account_scope) || 'نامشخص'}`,
    `اطمینان: ${confidenceLabel(item.confidence)}`
  ];

  if (item.paid_by_account) {
    lines.push(`حساب: ${item.paid_by_account}`);
  }

  const balanceLine = formatBalanceLine(balanceResult);
  if (balanceLine) {
    lines.push(balanceLine);
  }

  if (statusMessage) {
    lines.push('', statusMessage);
  }

  return lines.join('\n');
}

function formatShortAccountingReply(item) {
  const lines = ['\u2705 \u062b\u0628\u062a \u0634\u062f'];
  const type = {
    expense: '\u0647\u0632\u06cc\u0646\u0647',
    project_expense: '\u0647\u0632\u06cc\u0646\u0647',
    expense_on_behalf: '\u0647\u0632\u06cc\u0646\u0647',
    income: '\u062f\u0631\u0622\u0645\u062f',
    debt: '\u0628\u062f\u0647\u06cc',
    receivable: '\u0637\u0644\u0628'
  }[item.type] || '';
  if (type) lines.push(type);
  if (item.amount_display) lines.push(item.amount_display);
  const scope = {
    personal: '\u0634\u062e\u0635\u06cc',
    business: '\u06a9\u0627\u0631\u06cc'
  }[item.account_scope] || '';
  if (scope) lines.push(scope);
  return lines.join('\n');
}

function formatReminderSuccessReplyUx(item, reminder = {}) {
  const sourceText = item.raw_text || reminder.raw_text || item.datetime || item.reminder_datetime || '';
  const task = item.description || reminder.description || reminderTaskText(sourceText);
  const when = extractReminderWhen(sourceText) || reminder.reminder_datetime || reminder.datetime || '';
  return [
    '\u2705 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062b\u0628\u062a \u0634\u062f',
    task ? `\u06a9\u0627\u0631: ${task}` : '',
    when ? `\u0632\u0645\u0627\u0646: ${when}` : ''
  ].filter(Boolean).join('\n');
}

function formatReminderDuplicateReplyUx(reminder = {}) {
  const title = reminder.description || reminder.title || reminder.raw_text || '';
  const when = reminder.reminder_datetime ||
    (reminder.timestamp ? formatJalaliDateTime(reminder.timestamp, reminder.timezone) : '') ||
    extractReminderWhen(reminder.datetime || '');
  const lines = ['\u0627\u06cc\u0646 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0642\u0628\u0644\u0627\u064b \u062b\u0628\u062a \u0634\u062f\u0647.'];
  if (title || when) lines.push('');
  if (title) lines.push(`\u06a9\u0627\u0631: ${title}`);
  if (when) lines.push(`\u0632\u0645\u0627\u0646: ${when}`);
  return lines.join('\n');
}

function formatReminderIncompleteReplyUx(reason) {
  if (reason === 'missing_date') {
    return '\u062a\u0627\u0631\u06cc\u062e \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648.\n\u0645\u062b\u0644\u0627\u064b: \u0641\u0631\u062f\u0627 \u06cc\u0627 \u0634\u0646\u0628\u0647';
  }
  if (reason === 'missing_time') {
    return '\u0633\u0627\u0639\u062a \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648.\n\u0645\u062b\u0644\u0627\u064b: \u0633\u0627\u0639\u062a \u06f3';
  }
  return '\u0632\u0645\u0627\u0646 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0628\u06af\u0648.\n\u0645\u062b\u0644\u0627\u064b: \u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u06f3';
}

function formatReminderSuccessReply(item, reminder = {}) {
  const lines = ['\u2705 \u06cc\u0627\u062f\u0622\u0648\u0631 \u062b\u0628\u062a \u0634\u062f'];
  const sourceText = item.raw_text || reminder.raw_text || item.datetime || item.reminder_datetime || '';
  const when = extractReminderWhen(sourceText);
  if (when) lines.push(`زمان: ${when}`);
  const task = item.description || reminder.description || reminderTaskText(sourceText);
  if (task) lines.push(`کار: ${task}`);
  return lines.join('\n');
}

function formatReminderDuplicateReply(reminder = {}) {
  const lines = ['\u06cc\u0627\u062f\u0622\u0648\u0631 \u0645\u0634\u0627\u0628\u0647\u0627\u0626\u06cc \u0642\u0628\u0644\u200c\u0627\u0646 \u062b\u0628\u062a \u0634\u062f.'];
  if (reminder.description) {
    lines.push(`\u0645\u0648\u0636\u0648\u0639: ${reminder.description}`);
  }
  if (reminder.datetime) {
    lines.push(`\u0632\u0645\u0627\u0646: ${reminder.datetime}`);
  }
  if (reminder.id) {
    lines.push(`\u06a9\u062f \u06cc\u0627\u062f\u0622\u0648\u0631: ${reminder.id}`);
  }
  lines.push('', 'اگر می\u200cخواهید همین یادآوری حفظ شود، «بله» بفرست. اگر می\u200cخواهید یادآوری جدید ثبت شود، «نه» بفرست و متن جدیدی با تاریخ یا ساعت متفاوت ارسال کن.');
  return lines.join('\n');
}

function formatReminderIncompleteReply(reason) {
  if (reason === 'missing_date') {
    return '\u062a\u0627\u0631\u06cc\u062e \u0631\u0627 \u0628\u06af\u0648\u061b \u0645\u062b\u0644\u0627\u064b \u0627\u0645\u0631\u0648\u0632\u060c \u0641\u0631\u062f\u0627 \u06cc\u0627 \u067e\u0633\u200c\u0641\u0631\u062f\u0627.\n\u062a\u0627\u0631\u06cc\u062e \u06cc\u0627 \u0631\u0648\u0632 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0647\u0645 \u0628\u06af\u0648.';
  }
  if (reason === 'missing_time') {
    return '\u0633\u0627\u0639\u062a \u0631\u0627 \u0628\u06af\u0648\u061b \u0645\u062b\u0644\u0627\u064b \u0633\u0627\u0639\u062a \u06f3 \u06cc\u0627 \u06f1\u06f0 \u0634\u0628.\n\u0633\u0627\u0639\u062a \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u0647\u0645 \u0628\u06af\u0648.';
  }
  return '\u062a\u0627\u0631\u06cc\u062e \u0648 \u0633\u0627\u0639\u062a \u0631\u0627 \u06a9\u0627\u0645\u0644 \u0628\u06af\u0648\u061b \u0645\u062b\u0644\u0627\u064b \u0641\u0631\u062f\u0627 \u0633\u0627\u0639\u062a \u06f3.\n\u062a\u0627\u0631\u06cc\u062e \u0648 \u0633\u0627\u0639\u062a \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u0631\u0627 \u06a9\u0627\u0645\u0644 \u0628\u06af\u0648.';
}

function formatUserError(trace) {
  return `\u062b\u0628\u062a \u0646\u0634\u062f. \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062a\u062d\u0627\u0646 \u06a9\u0646.\n\u06a9\u062f \u062e\u0637\u0627: ${shortErrorCode(trace)}`;
}

function shortErrorCode(trace) {
  const value = String(trace?.trace_id || Date.now());
  let hash = 0;
  for (const char of value) {
    hash = (hash * 31 + char.charCodeAt(0)) % 1000000;
  }
  return String(hash).padStart(6, '0');
}

function extractReminderWhen(text) {
  const raw = String(text || '');
  const date = raw.match(new RegExp('(\u0627\u0645\u0631\u0648\u0632|\u0627\u0645\u0634\u0628|\u0641\u0631\u062f\u0627|\u067e\u0633\u200c\u0641\u0631\u062f\u0627|\u067e\u0633 \u0641\u0631\u062f\u0627|\\d{4}[\\/\\-.]\\d{1,2}[\\/\\-.]\\d{1,2})', 'u'))?.[1] || '';
  const clock = raw.match(new RegExp('\u0633\u0627\u0639\u062a\\s*([\u06f0-\u06f90-9]{1,2}|\u06cc\u06a9|\u062f\u0648|\u0633\u0647|\u0686\u0647\u0627\u0631|\u067e\u0646\u062c|\u0634\u0634|\u0634\u06cc\u0634|\u0647\u0641\u062a|\u0647\u0634\u062a|\u0646\u0647|\u062f\u0647|\u06cc\u0627\u0632\u062f\u0647|\u062f\u0648\u0627\u0632\u062f\u0647)(?::([\u06f0-\u06f90-9]{1,2}))?\\s*(\u0635\u0628\u062d|\u0638\u0647\u0631|\u0639\u0635\u0631|\u0634\u0628|\u0628\u0639\u062f\u0627\u0632\u0638\u0647\u0631|\u0628\u0639\u062f \u0627\u0632 \u0638\u0647\u0631)?', 'u'));
  if (!date && !clock) return '';
  const time = clock ? `\u0633\u0627\u0639\u062a ${[clock[1], clock[2]].filter(Boolean).join(':')}${clock[3] ? ` ${clock[3]}` : ''}` : '';
  return [date, time].filter(Boolean).join(' ');
}

function rejectionMessage(reason, item = {}) {
  if (reason === 'multiple_amounts') return MSG_MULTIPLE_AMOUNTS;
  if (reason === 'missing_amount' || reason === 'empty_items' || (item && !item.amount_rial && item.type !== 'reminder' && item.type !== 'report')) {
    return MSG_AMOUNT_NOT_FOUND;
  }
  if (reason === 'unknown_type') return MSG_TYPE_NOT_FOUND;
  if (reason === 'no_simple_financial_intent') return MSG_UNCLEAR_TEXT;
  if (reason === 'missing_category' || (item?.category === 'misc' && reason === 'category_unclear')) return MSG_CATEGORY_NOT_FOUND;
  if (reason === 'missing_scope') return 'حوزه تراکنش مشخص نیست. لطفاً مشخص کنید شخصی است یا کاری.';
  if (reason === 'needs_clarification' && item?.clarification_question) return item.clarification_question;
  if (reason === 'sheets_write_failed') return MSG_SHEETS_FAILED;
  return MSG_UNCLEAR_TEXT;
}

function typeLabel(type) {
  const labels = {
    expense: 'هزینه',
    expense_on_behalf: 'هزینه از طرف دیگران',
    project_expense: 'هزینه پروژه',
    income: 'درآمد',
    debt: 'بدهی',
    receivable: 'طلب',
    reminder: 'یادآور',
    report: 'گزارش'
  };
  return labels[type] || type || 'نامشخص';
}

function confidenceLabel(confidence) {
  const value = Number(confidence || 0);
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100).toLocaleString('fa-IR')}%`;
}

function formatSaved(item) {
  const emoji = { expense: '💸', income: '💰', debt: '📤', receivable: '📥', reminder: '⏰' };
  const label = { expense: 'هزینه', income: 'درآمد', debt: 'بدهی', receivable: 'طلب', reminder: 'یادآور' };
  let msg = `✅ ثبت شد!\n\n${emoji[item.type] || '📝'} نوع: ${label[item.type] || item.type}\n`;
  if (item.amount_display) msg += `💵 مبلغ: ${item.amount_display}\n`;
  if (item.category) msg += `🏷️ دسته: ${categoryLabel(item.category)}\n`;
  if (item.person) msg += `👤 شخص: ${item.person}\n`;
  if (item.description) msg += `📝 توضیح: ${item.description}\n`;
  if (item.account_scope) msg += `🏢 حساب: ${scopeLabel(item.account_scope)}\n`;
  return msg;
}

function formatBatchResult(saved, clarifications, unknownCount = 0) {
  if (!saved.length && clarifications.length) {
    return `هیچ رکوردی هنوز ثبت نشد. ${clarifications.length} مورد نیاز به توضیح دارد.\n\n${formatClarificationPreview(clarifications[0])}`;
  }

  let msg = 'ثبت شد:\n\n';
  saved.forEach((item, index) => {
    msg += `${index + 1}. ${summaryLine(item)}\n`;
  });

  if (saved.length) {
    msg += `\n${saved.length.toLocaleString('fa-IR')} رکورد ثبت شد.`;
  }

  const pendingCount = clarifications.length + unknownCount;
  if (pendingCount) {
    msg += `\n${saved.length.toLocaleString('fa-IR')} مورد ثبت شد، ${pendingCount.toLocaleString('fa-IR')} مورد نیاز به توضیح دارد.`;
    if (clarifications[0]) msg += `\n\n${formatClarificationPreview(clarifications[0])}`;
  }

  return msg;
}

function summaryLine(item) {
  const scope = scopeLabel(item.account_scope);
  const subject = item.person || item.description || item.raw_text || '';
  const fields = [
    `نوع: ${typeLabel(item.type)}`,
    `دسته: ${categoryLabel(item.category)}`,
    `مبلغ: ${item.amount_display || 'نامشخص'}`,
    `حوزه: ${scope || 'نامشخص'}`,
    `اطمینان: ${confidenceLabel(item.confidence)}`
  ];
  if (subject) fields.push(subject);
  const balanceLine = formatBalanceLine(item.balance_result);
  if (balanceLine) fields.push(balanceLine);
  return fields.join(' | ');
}

function formatClarificationPreview(item) {
  return `❓ ${item.clarification_question || 'این مورد نیاز به توضیح دارد.'}\n\n${formatPreview(item)}`;
}

function formatPreview(item) {
  let msg = '📋 پیش‌نمایش:\n';
  if (item.amount_display) msg += `💵 ${item.amount_display}\n`;
  if (item.description) msg += `📝 ${item.description}\n`;
  return msg;
}

function getWelcome() {
  return `سلام! منشی مالی شما آماده است.\n\nبدون هوش مصنوعی: "نان 60000"، "بنزین 200000"، "کارتن صادرات 2000000"\nحساب‌ها: "موجودی ملت 100 میلیون"، "موجودی حساب ها"، "10 میلیون از ملت به صادرات منتقل کردم"\nطلب: "از علی ۲ میلیون طلب دارم"\nبدهی: "به رضا ۱ میلیون بدهکارم"\nیادآور: "فردا ساعت ۸ یادم بنداز"\n\nگزارش‌ها:\n/report_daily — امروز\n/report_monthly — این ماه\n/report_personal — شخصی\n/report_business — کاری\n/report_export — کاری / پروژه صادرات\n/debts — بدهی‌ها\n/receivables — طلب‌ها\n/search [متن] — جستجو`;
}

function getHelp() {
  return `راهنما:\n\n/report_daily — گزارش امروز\n/report_monthly — گزارش ماه\n/report_personal — گزارش شخصی\n/report_business — گزارش کاری\n/report_export — کاری / پروژه صادرات\n/debts — بدهی‌ها\n/receivables — طلب‌ها\n/search [کلمه] — جستجو\n/debug_last — آخرین پیام\n/debug_errors — خطاهای اخیر\n/debug_trace TRACE_ID — بررسی یک کد پیگیری\n/last_error — آخرین خطای بحرانی\n/system_status — وضعیت سیستم\n/health_full — سلامت کامل سیستم\n\nحساب‌ها:\nموجودی ملت 100 میلیون\nموجودی حساب ها\nجمع دارایی نقدی\nگزارش حساب ملت\n10 میلیون از ملت به صادرات منتقل کردم\n\nگزارش متنی:\nگزارش هزینه های شخصی از تاریخ 1405/03/01 تا 1405/03/17\nگزارش درآمدهای کاری از تاریخ 2026/06/01 تا 2026/06/07`;
}

function sendUnknownMessage(env, chatId, trace) {
  return reply(env, chatId, 'متوجه نشدم. واضح‌تر بفرستید.\n\nمثال:\n"نان 60000"\n"صادرات کرایه بار 3000000"\n"از علی ۵ میلیون طلب دارم"', trace);
}

function buildRoutedReminderItem(text) {
  const normalized = normalizePersianText(text);
  return {
    type: 'reminder',
    amount_rial: 0,
    amount_original: '',
    currency_original: '',
    amount_display: '',
    category: 'reminder',
    description: normalized,
    details: '',
    person: '',
    account_scope: '',
    business_project: '',
    customer_name: '',
    supplier_name: '',
    cargo_item: '',
    truck_or_driver: '',
    destination: '',
    date: 'today',
    datetime: normalized,
    raw_text: text,
    parser_used: 'router_v13',
    needs_clarification: false,
    clarification_question: '',
    confidence: 0.86
  };
}

async function getRoutedReport(env, text, trace = null) {
  const normalized = normalizePersianText(text);
  if (isBalanceQuery(normalized)) {
    const runtimeAccounts = await getInvocationAccounts(env, trace);
    return await getAccountBalanceReport({ env, queryText: text, runtimeAccounts });
  }
  if (/^(\u0637\u0644\u0628\u06a9\u0627\u0631\u0627\u0646|\u0637\u0644\u0628\u200c\u0647\u0627|\u0637\u0644\u0628 \u0647\u0627|\u0645\u0637\u0627\u0644\u0628\u0627\u062a)$/.test(normalized)) {
    return getReport(env, 'all', 'all', 'receivables');
  }
  if (/^(\u0628\u062f\u0647\u06a9\u0627\u0631\u0627\u0646|\u0628\u062f\u0647\u06cc\u200c\u0647\u0627|\u0628\u062f\u0647\u06cc \u0647\u0627|\u0628\u062f\u0647\u06cc)$/.test(normalized)) {
    return getReport(env, 'all', 'all', 'debts');
  }
  const period = normalized.includes('\u0627\u0645\u0631\u0648\u0632')
    ? 'daily'
    : normalized.includes('\u0645\u0627\u0647') ? 'monthly' : 'all';
  return getReport(env, period, 'all');
}

function isBalanceQuery(text) {
  const normalized = normalizePersianText(text);
  const directAccountQuery = normalized.match(/^\u0645\u0648\u062c\u0648\u062f\u06cc\s+(.+)$/);
  if (directAccountQuery) {
    const accountText = directAccountQuery[1].trim();
    const containsAmount = /[0-9]/.test(accountText) || /(?:\u0647\u0632\u0627\u0631|\u0645\u06cc\u0644\u06cc\u0648\u0646|\u0645\u06cc\u0644\u06cc\u0627\u0631\u062f|\u062a\u0648\u0645\u0627\u0646|\u062a\u0648\u0645\u0646|\u0631\u06cc\u0627\u0644)/.test(accountText);
    if (accountText && !containsAmount) return true;
  }
  return /^(\u0645\u0648\u062c\u0648\u062f\u06cc|\u0645\u0627\u0646\u062f\u0647)\s+(\u06a9\u0627\u0631\u062a|\u062d\u0633\u0627\u0628|\u0628\u0627\u0646\u06a9|\u0646\u0642\u062f|\u0646\u0642\u062f\u06cc)(?:\s+\S+)?$/.test(normalized) ||
    /^(\u0645\u0648\u062c\u0648\u062f\u06cc|\u0645\u0627\u0646\u062f\u0647)\s+(?:(?:\u06a9\u0627\u0631\u062a|\u062d\u0633\u0627\u0628|\u0628\u0627\u0646\u06a9)\s+)?\u0628\u0644\u0648(?:[\s\u200c]*\u0628\u0627\u0646\u06a9)?$/.test(normalized) ||
    /^(\u0645\u0627\u0646\u062f\u0647\s+\u062d\u0633\u0627\u0628|\u0645\u0648\u062c\u0648\u062f\u06cc\s+\u0646\u0642\u062f)$/.test(normalized);
}

function formatBalanceQueryPlaceholder(text) {
  const target = balanceQueryTarget(text);
  return [
    `\u062f\u0631\u062e\u0648\u0627\u0633\u062a \u0645\u0648\u062c\u0648\u062f\u06cc ${target} \u062f\u0631\u06cc\u0627\u0641\u062a \u0634\u062f.`,
    '\u06af\u0632\u0627\u0631\u0634 \u0645\u0648\u062c\u0648\u062f\u06cc \u0648\u0627\u0642\u0639\u06cc \u0647\u0646\u0648\u0632 \u06a9\u0627\u0645\u0644 \u0646\u0634\u062f\u0647 \u0648 \u062f\u0631 \u0645\u0631\u062d\u0644\u0647 \u0628\u0639\u062f \u0628\u0647 \u062d\u0633\u0627\u0628\u200c\u0647\u0627 \u0648\u0635\u0644 \u0645\u06cc\u200c\u0634\u0648\u062f.'
  ].join('\n');
}

function balanceQueryTarget(text) {
  const normalized = normalizePersianText(text)
    .replace(/^(\u0645\u0648\u062c\u0648\u062f\u06cc|\u0645\u0627\u0646\u062f\u0647)\s+/, '')
    .trim();
  return normalized || '\u062d\u0633\u0627\u0628';
}

function classifyIntent(text) {
  const normalized = normalizePersianText(text);
  if (!normalized) return 'UNKNOWN';
  if (normalized.startsWith('/')) return 'SYSTEM';
  if (/^(سلام|سلاام|درود|خوبی\??|خوبی؟|چطوری\??|چطوری؟|مرسی|ممنون)$/.test(normalized)) return 'CHAT';
  if (/^(یادداشت|نکته|note)\b/.test(normalized)) return 'NOTE';
  if (/(یادم بنداز|یادآوری کن|یاداور|یادآور)/.test(normalized)) return 'REMINDER';
  if (/گزارش|حساب .*را|حساب .* چقدر|طلب های باز|طلب‌های باز|جمع دارایی نقدی|موجودی حساب ها|موجودی حساب‌ها/.test(normalized)) return 'REPORT';
  if (hasAccountingCue(normalized)) return 'ACCOUNTING';
  return 'UNKNOWN';
}

function intentFromRuleResult(ruleResult, fallbackIntent = 'UNKNOWN') {
  const item = ruleResult?.items?.[0];
  if (!item) return fallbackIntent === 'ACCOUNTING' ? 'UNKNOWN' : fallbackIntent;
  if (item.type === 'report') return 'REPORT';
  if (item.type === 'reminder') return 'REMINDER';
  if (isAccountingType(item.type)) return 'ACCOUNTING';
  if (item.type === 'unknown') return 'UNKNOWN';
  return fallbackIntent || 'UNKNOWN';
}

function shouldPersistDiagnosticsForIntent(intent) {
  return ['UNKNOWN', 'SYSTEM'].includes(intent);
}

function accountCommandIntent(command) {
  if (['account_balances', 'cash_position', 'account_report'].includes(command.type)) return 'REPORT';
  return 'ACCOUNTING';
}

function isAccountingType(type) {
  return [
    'expense',
    'project_expense',
    'expense_on_behalf',
    'income',
    'debt',
    'receivable'
  ].includes(type);
}

function hasAccountingCue(text) {
  return (
    /(?:\d+|[۰-۹]+)\s*(?:تومان|تومن|ریال|هزار|میلیون|میلیارد)/.test(text) ||
    /(هزار|میلیون|میلیارد|تومان|تومن|ریال|خرید|خریدم|خرج|هزینه|دادم|دریافت|گرفتم|واریز|طلب|بدهکار|بدهی|بنزین|پنیر|نان|کرایه|کارگر|سردخانه|صادرات|پروژه|حساب)/.test(text)
  );
}

function chatReply(text) {
  const normalized = normalizePersianText(text);
  if (normalized.includes('سلام') || normalized.includes('درود')) {
    return 'سلام، در خدمتم. پیام مالی، گزارش یا یادآوری بفرستید.';
  }
  return 'در خدمتم. اگر می‌خواهید چیزی ثبت شود، نوع تراکنش، مبلغ و واحد پول را بفرستید.';
}

async function saveNote(env, chatId, text, trace) {
  if (!env?.KV) return;
  await env.KV.put(`note_${chatId}_${Date.now()}`, JSON.stringify({
    chat_id: chatId,
    text,
    trace_id: trace?.trace_id || '',
    created_at: new Date().toISOString()
  }), { expirationTtl: 30 * 24 * 60 * 60 });
}

function normalizePersianText(text) {
  return String(text || '')
    .replace(/[۰-۹٠-٩]/g, ch => {
      const persian = '۰۱۲۳۴۵۶۷۸۹'.indexOf(ch);
      if (persian !== -1) return String(persian);
      const arabic = '٠١٢٣٤٥٦٧٨٩'.indexOf(ch);
      return arabic !== -1 ? String(arabic) : ch;
    })
    .replace(/ك/g, 'ک')
    .replace(/ي/g, 'ی')
    .replace(/\u200c/g, '‌')
    .replace(/\s+/g, ' ')
    .trim();
}

function categoryLabel(category) {
  const labels = {
    food: 'خوراک',
    fuel: 'سوخت',
    medical: 'درمان',
    rent: 'اجاره',
    telecom: 'مخابرات',
    export: 'صادرات',
    transport: 'حمل و نقل',
    agriculture: 'کشاورزی',
    livestock: 'دامداری',
    labor: 'حقوق',
    purchase_goods: 'خرید کالا',
    income: 'درآمد',
    receivable: 'طلب',
    debt: 'بدهی',
    misc: 'متفرقه'
  };
  return labels[category] || category || 'متفرقه';
}

function scopeLabel(scope) {
  const labels = {
    personal: 'شخصی',
    business: 'کاری',
    unknown: 'نامشخص'
  };
  return labels[scope] || scope;
}

// ─── Pending + cache helpers ─────────────────────────────────

async function setPending(env, chatId, data) {
  await env.KV.put(`pending_${chatId}`, JSON.stringify(data), { expirationTtl: 300 });
  if (data?.kind === 'unknown_account_registration') {
    await env.KV.put(`pending_account_registration_expiry_${chatId}`, '1', { expirationTtl: 600 });
  } else {
    await env.KV.delete(`pending_account_registration_expiry_${chatId}`);
  }
  if (data?.kind === 'insufficient_funds') {
    await env.KV.put(`pending_insufficient_funds_expiry_${chatId}`, '1', { expirationTtl: 600 });
  } else {
    await env.KV.delete(`pending_insufficient_funds_expiry_${chatId}`);
  }
}

async function getPending(env, chatId) {
  try {
    const raw = await env.KV.get(`pending_${chatId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function clearPending(env, chatId) {
  await env.KV.delete(`pending_${chatId}`);
  await env.KV.delete(`pending_account_registration_expiry_${chatId}`);
  await env.KV.delete(`pending_insufficient_funds_expiry_${chatId}`);
}

async function consumeExpiredAccountRegistration(env, chatId) {
  const key = `pending_account_registration_expiry_${chatId}`;
  const marker = await env.KV.get(key);
  if (!marker) return false;
  await env.KV.delete(key);
  return true;
}

async function consumeExpiredInsufficientFunds(env, chatId) {
  const key = `pending_insufficient_funds_expiry_${chatId}`;
  const marker = await env.KV.get(key);
  if (!marker) return false;
  await env.KV.delete(key);
  return true;
}

function buildUnknownAccountPending(item, rawText, parserUsed, chatId) {
  const unknownLabel = String(item?.unknown_account_text || '').trim();
  return {
    kind: 'unknown_account_registration',
    stage: 'confirmation',
    unknown_label: unknownLabel,
    raw_text: rawText,
    parsed_item: item,
    item,
    account_role: item?.type === 'income' ? 'destination' : 'source',
    account_source_context: {
      resolution: item?.account_resolution || 'unknown_account',
      scope: item?.account_scope || '',
      parser_used: parserUsed || item?.parser_used || 'rules'
    },
    chat_id: chatId,
    timestamp: new Date().toISOString()
  };
}

function formatUnknownAccountRegistrationPrompt(label) {
  return [
    `حساب «${String(label || 'این حساب').trim()}» را نمی‌شناسم. می‌خوای ثبتش کنم؟`,
    'برای ثبت بگو «بله»، برای لغو بگو «نه».'
  ].join('\n');
}

function unknownAccountConfirmationPresentation(label) {
  return {
    text: formatUnknownAccountRegistrationPrompt(label),
    replyMarkup: {
      inline_keyboard: [[
        { text: 'ثبت حساب', callback_data: ONBOARD_CONFIRM.YES },
        { text: 'لغو', callback_data: ONBOARD_CONFIRM.NO }
      ]]
    }
  };
}

async function cancelOnboardingOrReturnToFunding(env, chatId, pending, trace) {
  // Nested cancellation must return to the Funding parent, never orphan it.
  if (pending.return_to === 'funding_source_selection') {
    return returnToFundingSourceSelection(env, chatId, pending, trace);
  }
  await clearPending(env, chatId);
  await reply(env, chatId, 'باشه؛ حساب و تراکنش ثبت نشد.', trace);
  return true;
}

async function returnToFundingSourceSelection(env, chatId, pending, trace) {
  const parentState = pending.funding_parent_state;
  if (!parentState) {
    await clearPending(env, chatId);
    await reply(env, chatId, 'باشه؛ حساب ثبت نشد.', trace);
    return true;
  }
  // Restore the Funding parent pending and re-render source selection with
  // refreshed account buttons. No financial writes happen here.
  await setPending(env, chatId, parentState);
  const workflow = buildFundingWorkflow(env, chatId, trace);
  const result = await workflow.refreshSourceSelection({ identity: getFundingIdentity(trace) });
  await replyWithPresentation(env, chatId, result.presentation, trace);
  return true;
}

async function handleUnknownAccountRegistration(env, chatId, text, pending, trace) {
  const label = pending.unknown_label || pending.item?.unknown_account_text || 'این حساب';

  // Add-Account entered from Funding: collect the new account name first.
  if (pending.stage === 'await_name') {
    if (isAccountRegistrationNo(text)) {
      return cancelOnboardingOrReturnToFunding(env, chatId, pending, trace);
    }
    const name = String(text || '').trim();
    if (!name) {
      await reply(env, chatId, MSG_ADD_ACCOUNT_NAME_PROMPT, trace);
      return true;
    }
    await setPending(env, chatId, {
      ...pending,
      unknown_label: name,
      stage: 'opening_balance',
      timestamp: new Date().toISOString()
    });
    await reply(env, chatId, `موجودی اولیه حساب «${name}» را بفرست یا بنویس صفر.`, trace);
    return true;
  }

  if (pending.stage === 'creation_failed') {
    if (isAccountRegistrationNo(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, 'باشه؛ حساب و تراکنش ثبت نشد.', trace);
      return true;
    }
    if (isAccountRegistrationYes(text)) {
      await setPending(env, chatId, {
        ...pending,
        stage: 'opening_balance',
        timestamp: new Date().toISOString()
      });
      await reply(env, chatId, `موجودی اولیه حساب «${label}» را بفرست یا بنویس صفر.`, trace);
      return true;
    }
    await reply(env, chatId, 'ثبت حساب جدید انجام نشد. دوباره تلاش کن یا «لغو» بزن.', trace);
    return true;
  }
  if (pending.stage !== 'opening_balance') {
    if (isAccountRegistrationNo(text)) {
      await clearPending(env, chatId);
      await reply(env, chatId, 'باشه؛ حساب و تراکنش ثبت نشد.', trace);
      return true;
    }
    if (!isAccountRegistrationYes(text)) {
      await reply(env, chatId, 'برای ثبت بگو «بله»، برای لغو بگو «نه».', trace);
      return true;
    }
    await setPending(env, chatId, {
      ...pending,
      stage: 'opening_balance',
      timestamp: new Date().toISOString()
    });
    await reply(env, chatId, `موجودی اولیه حساب «${label}» را بفرست یا بنویس صفر.`, trace);
    return true;
  }

  if (isAccountRegistrationNo(text)) {
    return cancelOnboardingOrReturnToFunding(env, chatId, pending, trace);
  }

  const openingBalance = parseOpeningBalance(text);
  if (openingBalance === null) {
    await reply(env, chatId, `موجودی اولیه حساب «${label}» را به تومان بفرست یا بنویس صفر.`, trace);
    return true;
  }

  try {
    const existingAccounts = await getInvocationAccounts(env, trace);
    const ensured = await ensureOnboardedAccount(env, {
      label,
      openingBalance,
      accountScope: pending.item?.account_scope || pending.parsed_item?.account_scope || 'personal',
      createdBy: chatId,
      existingAccounts
    });
    await mergeInvocationAccount(env, trace, ensured.account);

    // Add-Account from Funding: the account now exists and the Request Context is
    // refreshed. Do NOT post anything — return to source selection so the user
    // explicitly picks a source and the transfer re-validates against Balance Guard.
    if (pending.return_to === 'funding_source_selection') {
      await recordTraceStage(env, trace, 'sheet_write_completed', {
        target_sheet: 'Accounts',
        account_id: ensured.account.account_id,
        account_created: ensured.created,
        final_status: 'account_created_funding_return'
      });
      return returnToFundingSourceSelection(env, chatId, pending, trace);
    }

    const original = pending.parsed_item || pending.item;
    const parsed = validateParsedItem({
      ...original,
      account_id: ensured.account.account_id,
      account_name: ensured.account.account_name || label,
      account_resolution: ensured.created ? 'registered_account' : 'existing_account',
      unknown_account_text: '',
      needs_clarification: false,
      clarification_question: ''
    }, pending.raw_text || original?.raw_text || '', pending.account_source_context?.parser_used || original?.parser_used || 'pending');
    const result = await persistGuardedFinancialItem(
      env,
      parsed,
      chatId,
      pending.raw_text || parsed.raw_text || '',
      pending.account_source_context?.parser_used || parsed.parser_used || 'pending',
      trace
    );
    await clearPending(env, chatId);
    await recordTraceStage(env, trace, 'sheet_write_completed', {
      target_sheet: result.target_sheet || result.transaction?.__target_sheet || 'Transactions',
      target_row: result.target_row || result.transaction?.__target_row || '',
      transaction_id: result.transaction?.transaction_id || '',
      correlation_id: result.transaction?.correlation_id || '',
      account_id: ensured.account.account_id,
      account_created: ensured.created,
      final_status: financialWriteStatus(result)
    });
    await reply(env, chatId, formatAcceptedMessage(parsed, result.message || MSG_SHEETS_WRITTEN), trace);
    return true;
  } catch (err) {
    if (isInsufficientFundsError(err)) {
      await replyWithPresentation(env, chatId, fundingPresentationFromTrace(trace, err.details), trace);
      return true;
    }
    console.error('account_onboarding_failed', JSON.stringify({ chat_id: chatId, account_label: label, error: err.message }));
    // Recoverable onboarding failure: record full diagnostics to the trace/error index
    // and logs, but do NOT fire the owner-facing critical BOT ERROR alert (it reaches the
    // user when OWNER_CHAT_ID falls back to AUTHORIZED_CHAT_ID). The user gets exactly one
    // concise Persian reply below; genuine unhandled crashes still alert via the top handler.
    await recordTraceStage(env, trace, 'failed', {
      failed_stage: 'sheet_write_completed',
      error_type: 'AccountOnboardingError',
      error_message: err.message,
      target_sheet: 'Accounts',
      final_status: 'failed'
    });
    await setPending(env, chatId, {
      ...pending,
      stage: 'creation_failed',
      timestamp: new Date().toISOString()
    });
    await reply(env, chatId, 'ثبت حساب جدید انجام نشد. دوباره تلاش کن یا «لغو» بزن.', trace);
    return true;
  }
}

function parseScopeAnswer(text) {
  const value = String(text || '').trim();
  if (/^(شخصی|personal)$/i.test(value)) return { scope: 'personal', business_project: '' };
  if (/^(کاری|business)$/i.test(value)) return { scope: 'business', business_project: '' };
  if (/^(صادرات|صادراتی|export)$/i.test(value)) return { scope: 'business', business_project: 'export' };
  if (/^(کشاورزی|agriculture)$/i.test(value)) return { scope: 'business', business_project: 'agriculture' };
  if (/^(دامداری|دام|livestock)$/i.test(value)) return { scope: 'business', business_project: 'livestock' };
  return { scope: '', business_project: '' };
}

function isYes(text) {
  return ['بله', 'آره', 'بلی', 'yes', 'y'].includes(String(text || '').trim().toLowerCase());
}

function isNo(text) {
  return ['خیر', 'نه', 'no', 'n'].includes(String(text || '').trim().toLowerCase());
}

function isAccountRegistrationYes(text) {
  return ['بله', 'اره', 'آره', 'اوکی', 'باشه', 'ثبت کن'].includes(String(text || '').trim().toLowerCase());
}

function isAccountRegistrationNo(text) {
  return ['نه', 'خیر', 'لغو', 'بیخیال', 'اشتباه بود'].includes(String(text || '').trim().toLowerCase());
}

function isReminderDeleteCancel(text) {
  const value = String(text || '').trim().toLowerCase();
  return isNo(value) || ['\u0646\u0647', '\u0628\u06cc\u062e\u06cc\u0627\u0644', '\u0644\u063a\u0648'].includes(value);
}

function parsePersianInteger(text) {
  const normalized = String(text || '').replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
  const value = Number(normalized.trim());
  return Number.isInteger(value) ? value : 0;
}

function formatReminderDeletedReply(result = {}) {
  const code = String(result.code || '');
  const displayCode = /^reminder_|^rem_/i.test(code)
    ? code
    : code.replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)] || digit);
  return [
    '\u2705 \u06cc\u0627\u062f\u0622\u0648\u0631\u06cc \u062d\u0630\u0641 \u0634\u062f',
    `\u06a9\u062f: ${displayCode}`,
    result.task ? `\u06a9\u0627\u0631: ${result.task}` : ''
  ].filter(Boolean).join('\n');
}

function hasUsableRuleResult(items) {
  return (items || []).some(item =>
    item &&
    item.type &&
    item.type !== 'unknown' &&
    (item.confidence >= 0.55 || item.needs_clarification) &&
    (item.type === 'report' || item.amount_rial || item.type === 'reminder')
  );
}

function averageConfidence(items) {
  const values = (items || []).map(item => Number(item.confidence || 0)).filter(Boolean);
  if (!values.length) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2));
}

async function safeLog(env, rawText, parserUsed, result, error, confidence) {
  await logToSheets(env, rawText, parserUsed, result, error, confidence);
}

async function logMessageStatus(env, rawText, chatId, status, reason, parserUsed, result = {}, confidence = 0) {
  await safeLog(env, rawText, parserUsed, {
    raw_message: rawText || '',
    chat_id: chatId || '',
    reason: reason || '',
    status: status || '',
    created_at: new Date().toISOString(),
    result
  }, reason || '', confidence || 0);
}

async function persistGuardedFinancialItem(env, item, chatId, rawText, parserUsed, trace = null, options = {}) {
  const requestContext = options.requestContext || getFinancialRequestContext(trace, chatId);
  const requestIdentity = options.requestIdentity || item?.request_identity || requestContext.requestIdentity;
  const operationStep = options.operationStep || item?.operation_step || item?.type || 'parsed_item';
  return postFinancialItem(env, item, {
    chatId,
    rawText,
    parserUsed,
    traceId: trace?.trace_id || '',
    requestIdentity,
    operationStep,
    requestContext,
    loadAccounts: () => getInvocationAccounts(env, trace, requestContext),
    loadTransactions: () => getInvocationTransactions(env, trace, requestContext),
    pendingState: {
      save: async details => {
        const workflow = buildFundingWorkflow(env, chatId, trace);
        const result = await workflow.start(details, {
          identity: getFundingIdentity(trace)
        });
        requestContext.fundingPresentation = result.presentation;
        return result.state;
      }
    }
  });
}

function buildFundingWorkflow(env, chatId, trace) {
  const requestContext = getFinancialRequestContext(trace, chatId);
  const pendingRepository = createPendingStateRepository(env);
  return createFundingWorkflow({
    pendingRepository,
    accounting: {
      async preflightFunding() {
        await Promise.all([
          getInvocationAccounts(env, trace, requestContext),
          getInvocationTransactions(env, trace, requestContext)
        ]);
      },
      async postIncomeFunding({ state, text, operationStep }) {
        const item = buildIncomeFundingItem(state, text);
        return persistGuardedFinancialItem(
          env,
          item,
          chatId,
          text,
          'insufficient_funds_income',
          trace,
          { requestIdentity: requestContext.requestIdentity, operationStep, requestContext }
        );
      },
      async postInternalTransfer({ state, sourceAccount, destinationAccount, text, operationStep }) {
        const transfer = buildFundingTransfer(state, sourceAccount, destinationAccount, text);
        return postInternalTransfer(env, transfer, {
          chatId,
          rawText: text,
          parserUsed: 'insufficient_funds_transfer',
          traceId: trace?.trace_id || '',
          requestIdentity: requestContext.requestIdentity,
          operationStep,
          requestContext
        });
      },
      async postResumedExpense({ state, item, operationStep }) {
        return persistGuardedFinancialItem(
          env,
          item || state.parsed_expense_item || state.item,
          chatId,
          state.raw_text || item?.raw_text || '',
          state.parser_used || item?.parser_used || 'pending',
          trace,
          { requestIdentity: requestContext.requestIdentity, operationStep, requestContext }
        );
      },
      async resolveAccount(query, { state, role, byId } = {}) {
        const [runtimeAccounts, entries] = await Promise.all([
          getInvocationAccounts(env, trace, requestContext),
          getInvocationTransactions(env, trace, requestContext)
        ]);
        if (role === 'destination') {
          return getAccountBalanceSnapshot({ accountId: state.account_id, runtimeAccounts, entries });
        }
        if (byId) {
          return getAccountBalanceSnapshot({ accountId: query, runtimeAccounts, entries });
        }
        return getAccountBalanceSnapshot({ queryText: query, runtimeAccounts, entries });
      },
      async listSelectableAccounts({ excludeAccountId, page = 0, pageSize = 6 } = {}) {
        // Read-only: builds the source keyboard from active runtime accounts,
        // excluding the transfer destination. No financial writes here.
        const runtimeAccounts = await getInvocationAccounts(env, trace, requestContext);
        const selectable = runtimeAccounts
          .filter(account => {
            const id = String(account.account_id || account.key || '');
            if (!id || id === String(excludeAccountId || '')) return false;
            return !['false', '0', 'inactive', 'no'].includes(String(account.is_active ?? 'true').trim().toLowerCase());
          })
          .map(account => ({
            account_id: String(account.account_id || account.key || ''),
            account_name: account.account_name || account.name || account.account_id || account.key
          }))
          .sort((a, b) => a.account_id.localeCompare(b.account_id));
        const total = selectable.length;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const clampedPage = Math.min(Math.max(0, Number(page) || 0), totalPages - 1);
        const start = clampedPage * pageSize;
        return {
          accounts: selectable.slice(start, start + pageSize),
          page: clampedPage,
          totalPages,
          total,
          hasPrev: clampedPage > 0,
          hasNext: clampedPage < totalPages - 1
        };
      },
      async getFinalBalance({ state }) {
        const [runtimeAccounts, entries] = await Promise.all([
          getInvocationAccounts(env, trace, requestContext),
          getInvocationTransactions(env, trace, requestContext)
        ]);
        return getAccountBalanceSnapshot({ accountId: state.account_id, runtimeAccounts, entries });
      }
    }
  });
}

function getFundingIdentity(trace) {
  const requestContext = getFinancialRequestContext(trace);
  return {
    ...requestContext.requestIdentity,
    telegram_user_id: requestContext.telegram_user_id,
    business_id: requestContext.business_id
  };
}

function fundingPresentationFromTrace(trace, details = {}) {
  const requestContext = getFinancialRequestContext(trace);
  return requestContext.fundingPresentation || firstPresentation(details);
}

function attachFinancialRequestContext(trace, requestContext) {
  if (!trace || !requestContext) return;
  Object.defineProperty(trace, INVOCATION_FINANCIAL_CONTEXT, {
    value: requestContext,
    enumerable: false
  });
}

function getFinancialRequestContext(trace) {
  const requestContext = trace?.[INVOCATION_FINANCIAL_CONTEXT];
  if (!requestContext) {
    const error = new Error('Telegram accounting requires a per-invocation Request Context');
    error.code = 'MISSING_REQUEST_CONTEXT';
    throw error;
  }
  return requestContext;
}

function attachTelegramRequestIdentity(item, trace, chatId, operationStep) {
  const requestContext = getFinancialRequestContext(trace, chatId);
  return {
    ...item,
    request_identity: requestContext.requestIdentity,
    operation_step: operationStep
  };
}

async function applyAccountHintsForChat(env, chatId, item, rawText = '', trace = null) {
  const [defaultAccountId, accounts] = await Promise.all([
    getUserDefaultAccountId(env, chatId),
    getInvocationAccounts(env, trace)
  ]);
  return applyAccountHints(item, rawText, { defaultAccountId, accounts });
}

function getInvocationAccounts(env, trace, requestContext = null) {
  if (!trace && !requestContext) return loadRuntimeAccounts(env);
  const context = requestContext || getFinancialRequestContext(trace);
  if (!context.accountsPromise) {
    context.accountsPromise = loadRuntimeAccounts(env, undefined, context).then(accounts => {
      context.accountsSnapshot = accounts;
      context.accountIndex = new Map(accounts.map(account => [String(account.account_id || account.key || ''), account]));
      return accounts;
    });
  }
  return context.accountsPromise;
}

function getInvocationTransactions(env, trace, requestContext = null) {
  if (!trace && !requestContext) return loadRuntimeTransactions(env);
  const context = requestContext || getFinancialRequestContext(trace);
  if (!context.transactionsPromise) {
    context.transactionsPromise = loadRuntimeTransactions(env, context).then(transactions => {
      context.transactionsSnapshot = transactions;
      context.repositoryTables.set('Transactions', transactions);
      return transactions;
    });
  }
  return context.transactionsPromise;
}

async function mergeInvocationAccount(env, trace, account) {
  const context = getFinancialRequestContext(trace);
  const accounts = await getInvocationAccounts(env, trace, context);
  const merged = mergeRuntimeAccount(accounts, account);
  context.accountsSnapshot = merged;
  context.accountsPromise = Promise.resolve(merged);
  context.accountIndex = new Map(merged.map(candidate => [String(candidate.account_id || candidate.key || ''), candidate]));
  context.repositoryTables.set(ACCOUNTING_CORE_SHEETS.ACCOUNTS, merged);
  return merged;
}

function targetSheetForItem(item) {
  if (['expense', 'expense_on_behalf', 'project_expense', 'income', 'debt', 'receivable'].includes(item?.type)) {
    return 'Transactions';
  }
  if (item?.type === 'reminder') return 'Reminders';
  return '';
}

// ─── Telegram Helpers ─────────────────────────────────────────

async function reply(env, chatId, text, trace) {
  try {
    await sendMessage(env, chatId, text);
    await recordTraceStage(env, trace, 'telegram_reply_completed');
  } catch (err) {
    console.error('telegram_reply_failed', JSON.stringify({
      trace_id: trace?.trace_id || '',
      chat_id: chatId,
      error: err.message
    }));
    await markTraceFailed(env, trace, err, {
      stage: 'telegram_reply_completed',
      error_type: 'TelegramApiError'
    });
  }
}

async function replyWithPresentation(env, chatId, presentation = {}, trace) {
  const text = presentation?.text || '';
  const replyMarkup = presentation?.replyMarkup || presentation?.reply_markup || null;
  try {
    await sendMessage(env, chatId, text, { replyMarkup });
    await recordTraceStage(env, trace, 'telegram_reply_completed');
  } catch (err) {
    console.error('telegram_reply_failed', JSON.stringify({
      trace_id: trace?.trace_id || '',
      chat_id: chatId,
      error: err.message
    }));
    await markTraceFailed(env, trace, err, {
      stage: 'telegram_reply_completed',
      error_type: 'TelegramApiError'
    });
  }
}

export async function sendMessage(env, chatId, text, options = {}) {
  const body = { chat_id: chatId, text, parse_mode: 'HTML' };
  if (options.replyMarkup) body.reply_markup = options.replyMarkup;
  const res = await fetch(`${TELEGRAM_API}${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    throw new Error(`Telegram API failed: ${await res.text()}`);
  }
}

async function answerCallbackQuery(env, callbackQueryId) {
  if (!callbackQueryId) return;
  const res = await fetch(`${TELEGRAM_API}${env.TELEGRAM_TOKEN}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: callbackQueryId })
  });
  if (!res.ok) {
    throw new Error(`Telegram API failed: ${await res.text()}`);
  }
}

async function sendTyping(env, chatId) {
  const res = await fetch(`${TELEGRAM_API}${env.TELEGRAM_TOKEN}/sendChatAction`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, action: 'typing' })
  });
  if (!res.ok) {
    throw new Error(`Telegram API failed: ${await res.text()}`);
  }
}

async function getFile(env, fileId) {
  const res = await fetch(`${TELEGRAM_API}${env.TELEGRAM_TOKEN}/getFile?file_id=${fileId}`);
  if (!res.ok) {
    throw new Error(`Telegram API failed: ${await res.text()}`);
  }
  const data = await res.json();
  return data.result;
}
