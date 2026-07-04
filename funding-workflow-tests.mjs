import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { CORE_DEFAULT_ACCOUNTS, CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { calculateAccountBalance } from './account-balance-helper.mjs';
import { rowToRecord } from './accountingRepository.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';
import {
  CALLBACKS,
  ACCOUNT_SELECT,
  FUNDING_METHODS,
  STAGES,
  SOURCE_PAGE_SIZE,
  accountCallbackToken,
  createFundingWorkflow
} from './fundingWorkflow.js';
import { createPendingStateRepository } from './pendingStateRepository.js';
import { accountIdForLabel } from './accountOnboarding.js';

const CHAT_ID = '1';

await testWorkflowStateMachine();
await testRecoverablePostingFailure();
await testTelegramFirstMessageAndButtons();
await testTelegramCancelCallback();
await testTelegramIncomeFundingSurplusAndIdempotency();
await testTelegramInternalTransferFunding();
await testTelegramUnknownTransferSourceRetryable();
await testTelegramFundingPendingFinancialCommandBlocked();
await testTelegramFundingPendingBalanceQueryReadOnly();
await testTransferSourceValidationFailuresRetryable();
await testTransferFundingAppliedRetryDoesNotRequireSourceAgain();
await testLegacyTextFundingCompatibility();
await testBorrowingAndAssetSaleFailClosed();
await testStaleAndExpiredCallbacksFailClosed();
await testReadOnlyBalanceQueryStillReadOnly();
await testTransferSourceButtonsExcludeDestinationAndInactive();
await testTransferSourcePaginationIsReadOnly();
await testStaleSourceSelectionCallbackFailsSafe();
await testAddAccountFromFundingReturnsAndResumes();
await testNestedOnboardingCancelReturnsToSourceSelection();
await testNestedOnboardingBalanceQueryReadOnly();
await testOnboardingConfirmationButtonsAndTextFallback();

console.log(JSON.stringify({
  ok: true,
  tests: [
    'workflow_state_machine',
    'recoverable_posting_failure',
    'telegram_first_message_and_buttons',
    'telegram_cancel_callback',
    'telegram_income_funding_surplus_and_idempotency',
    'telegram_internal_transfer_funding',
    'telegram_unknown_transfer_source_retryable',
    'telegram_funding_pending_financial_command_blocked',
    'telegram_funding_pending_balance_query_read_only',
    'transfer_source_validation_failures_retryable',
    'transfer_funding_applied_retry_does_not_require_source_again',
    'legacy_text_funding_compatibility',
    'borrowing_and_asset_sale_fail_closed',
    'stale_and_expired_callbacks_fail_closed',
    'read_only_balance_query_still_read_only',
    'transfer_source_buttons_exclude_destination_and_inactive',
    'transfer_source_pagination_is_read_only',
    'stale_source_selection_callback_fails_safe',
    'add_account_from_funding_returns_and_resumes',
    'nested_onboarding_cancel_returns_to_source_selection',
    'nested_onboarding_balance_query_read_only',
    'onboarding_confirmation_buttons_and_text_fallback'
  ]
}, null, 2));

async function testWorkflowStateMachine() {
  const pendingRepository = createMemoryPendingRepository();
  const calls = [];
  const workflow = createFundingWorkflow({
    pendingRepository,
    accounting: {
      async postIncomeFunding({ amountIrr }) {
        calls.push(['income', amountIrr]);
        return { transaction: { transaction_id: 'income-1' }, duplicate: false };
      },
      async postInternalTransfer({ amountIrr, sourceAccount }) {
        calls.push(['transfer', amountIrr, sourceAccount.account_id]);
        return { transactions: [{ transaction_id: 'out-1' }, { transaction_id: 'in-1' }], duplicate: false };
      },
      async postResumedExpense() {
        calls.push(['expense']);
        return { transaction: { transaction_id: 'expense-1' }, duplicate: false };
      },
      async resolveAccount(query) {
        if (String(query).includes('mellat')) return { account_id: 'acc_mellat_toman', account_name: 'Mellat', balance_irr: 50000 };
        return null;
      },
      async getFinalBalance() {
        return { balance_irr: 40000 };
      }
    }
  });

  const identity = identityFor(1, 1);
  const start = await workflow.start(insufficientDetails(), { identity });
  assert.equal(start.status, 'waiting_confirmation');
  assert.equal(pendingRepository.state.stage, STAGES.WAITING_FUNDING_CONFIRMATION);
  assert.equal(pendingRepository.state.telegram_user_id, 'user-1');
  assert.deepEqual(pendingRepository.keys, ['pending_1']);
  assert.equal(start.presentation.replyMarkup.inline_keyboard.length, 1);
  assert.deepEqual(start.presentation.replyMarkup.inline_keyboard[0].map(button => button.callback_data), [
    CALLBACKS.YES,
    CALLBACKS.NO
  ]);

  const invalidAmount = await workflow.handleText('5000', { identity: identityFor(2, 2) });
  assert.equal(invalidAmount.status, 'invalid_transition');
  assert.equal(calls.length, 0);
  assert.equal(pendingRepository.state.stage, STAGES.WAITING_FUNDING_CONFIRMATION);

  const yes = await workflow.handleText('\u0628\u0644\u0647', { identity: identityFor(3, 3) });
  assert.equal(yes.status, 'waiting_method');
  assert.equal(pendingRepository.state.stage, STAGES.WAITING_FUNDING_METHOD);
  assert.equal(yes.presentation.replyMarkup.inline_keyboard.flat().length, 4);

  const duplicateYes = await workflow.handleCallback(CALLBACKS.YES, { identity: identityFor(4, 4) });
  assert.equal(duplicateYes.status, 'invalid_transition');
  assert.equal(calls.length, 0);

  const method = await workflow.handleCallback(CALLBACKS.INCOME, { identity: identityFor(5, 5) });
  assert.equal(method.status, 'waiting_amount');
  assert.equal(pendingRepository.state.stage, STAGES.WAITING_FUNDING_AMOUNT);
  assert.equal(pendingRepository.state.method, FUNDING_METHODS.INCOME);

  const completed = await workflow.handleText('\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646', { identity: identityFor(6, 6) });
  assert.equal(completed.status, 'completed');
  assert.equal(pendingRepository.state, null);
  assert.deepEqual(calls, [['income', 50000], ['expense']]);
  assert.match(completed.presentation.text, /4,000/);
}

async function testRecoverablePostingFailure() {
  const pendingRepository = createMemoryPendingRepository();
  const calls = [];
  let resumeFails = true;
  const workflow = createFundingWorkflow({
    pendingRepository,
    accounting: {
      async postIncomeFunding() {
        calls.push('income');
        return { transaction: { transaction_id: 'income-1' } };
      },
      async postResumedExpense() {
        calls.push('expense');
        if (resumeFails) throw new Error('mock resume failure');
        return { transaction: { transaction_id: 'expense-1' } };
      },
      async getFinalBalance() {
        return { balance_irr: 40000 };
      }
    }
  });

  await workflow.start(insufficientDetails(), { identity: identityFor(10, 10) });
  await workflow.handleText('\u0628\u0644\u0647', { identity: identityFor(11, 11) });
  await workflow.handleCallback(CALLBACKS.INCOME, { identity: identityFor(12, 12) });
  const failed = await workflow.handleText('\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646', { identity: identityFor(13, 13) });

  assert.equal(failed.status, 'failed');
  assert.equal(pendingRepository.state.stage, STAGES.FAILED);
  assert.equal(pendingRepository.state.funding_applied, true);
  assert.deepEqual(calls, ['income', 'expense']);

  resumeFails = false;
  const completed = await workflow.handleText('\u062f\u0648\u0628\u0627\u0631\u0647', { identity: identityFor(14, 14) });
  assert.equal(completed.status, 'completed');
  assert.equal(pendingRepository.state, null);
  assert.deepEqual(calls, ['income', 'expense', 'expense'], 'retry must not duplicate the already-applied funding transaction');
}

async function testTelegramFirstMessageAndButtons() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(41001, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
  });

  assert.equal(state.records().Transactions.length, 0, 'insufficient expense must not write a transaction');
  const pending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
  assert.equal(pending.kind, 'insufficient_funds');
  assert.equal(pending.stage, STAGES.WAITING_FUNDING_CONFIRMATION);

  const reply = state.telegramMessages.at(-1);
  assert.match(reply.text, /\u0645\u0648\u062c\u0648\u062f\u06cc/);
  assert.match(reply.text, /\u06a9\u0645\u0628\u0648\u062f: 1,000 \u062a\u0648\u0645\u0627\u0646/);
  assert.doesNotMatch(reply.text, /\u0645\u0648\u062c\u0648\u062f\u06cc \u0641\u0639\u0644\u06cc/);
  assert.deepEqual(reply.reply_markup.inline_keyboard, [[
    { text: '\u0628\u0644\u0647', callback_data: CALLBACKS.YES },
    { text: '\u062e\u06cc\u0631', callback_data: CALLBACKS.NO }
  ]]);
}

async function testTelegramCancelCallback() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(42001, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
    await handleTelegramUpdate(buildCallbackUpdate(42002, 20, CALLBACKS.NO), env);
  });

  assert.equal(state.records().Transactions.length, 0);
  assert.equal(await state.kv.get(`pending_${CHAT_ID}`), null);
  assert.equal(state.telegramMessages.at(-1).text, '\u0647\u0632\u06cc\u0646\u0647 \u0644\u063a\u0648 \u0634\u062f \u0648 \u0686\u06cc\u0632\u06cc \u062b\u0628\u062a \u0646\u0634\u062f.');
}

async function testTelegramIncomeFundingSurplusAndIdempotency() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  let pendingBeforeAmount;

  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(43001, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
    await handleTelegramUpdate(buildCallbackUpdate(43002, 20, CALLBACKS.YES), env);
    assert.equal(state.telegramMessages.at(-1).reply_markup.inline_keyboard.flat().length, 4);
    await handleTelegramUpdate(buildCallbackUpdate(43003, 21, CALLBACKS.INCOME), env);
    assert.equal(state.telegramMessages.at(-1).text, '\u0686\u0642\u062f\u0631 \u0648\u0627\u0631\u06cc\u0632 \u0634\u062f\u061f');
    pendingBeforeAmount = await state.kv.get(`pending_${CHAT_ID}`);
    const amountUpdate = buildMessageUpdate(43004, 4, '\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646');
    await handleTelegramUpdate(amountUpdate, env);
    await state.kv.put(`pending_${CHAT_ID}`, pendingBeforeAmount);
    await state.kv.put(`pending_insufficient_funds_expiry_${CHAT_ID}`, '1');
    await handleTelegramUpdate(amountUpdate, env);
  });

  const records = state.records();
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'income').length, 1);
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
  assert.equal(records.Transactions.length, 2, 'same amount event replay must not duplicate rows');
  assert.equal(await state.kv.get(`pending_${CHAT_ID}`), null);
  assert.equal(state.kv.putCount('account_balances:v1'), 0);
  assert.equal(records.AccountingEntries.length, 0);
  assert.match(state.telegramMessages.at(-1).text, /\u2705 \u0645\u0648\u062c\u0648\u062f\u06cc \u0627\u0641\u0632\u0627\u06cc\u0634 \u06cc\u0627\u0641\u062a/);
  assert.match(state.telegramMessages.at(-1).text, /4,000 \u062a\u0648\u0645\u0627\u0646/);
  assert.equal(balanceFor('acc_bluebank_toman', records), 40000);

  const keys = records.IdempotencyKeys.map(row => row.idempotency_key);
  assert.ok(keys.includes(await telegramEventTestKey('telegram:1:43004:4', 'funding_income')));
  assert.ok(keys.includes(await telegramEventTestKey('telegram:1:43004:4', 'resume_expense')));
}

async function testTelegramInternalTransferFunding() {
  const state = createRuntimeState({
    accountOpeningBalances: {
      acc_bluebank_toman: 0,
      acc_mellat_toman: 100000
    }
  });

  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(44001, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
    await handleTelegramUpdate(buildCallbackUpdate(44002, 20, CALLBACKS.YES), env);
    // Selecting transfer now asks for the SOURCE account first (buttons), not the amount.
    await handleTelegramUpdate(buildCallbackUpdate(44003, 21, CALLBACKS.TRANSFER), env);
    const sourcePrompt = state.telegramMessages.at(-1);
    assert.match(sourcePrompt.text, /\u0627\u0632 \u06a9\u062f\u0627\u0645 \u062d\u0633\u0627\u0628/);
    const buttons = sourcePrompt.reply_markup.inline_keyboard.flat();
    // Account buttons carry short tokens, never raw account names.
    const accountButtons = buttons.filter(button => button.callback_data.startsWith(`${ACCOUNT_SELECT.PREFIX}:`) &&
      ![ACCOUNT_SELECT.ADD, ACCOUNT_SELECT.NEXT, ACCOUNT_SELECT.PREV, ACCOUNT_SELECT.CANCEL].includes(button.callback_data));
    assert.ok(accountButtons.length >= 1, 'active source accounts must render as buttons');
    assert.ok(accountButtons.every(button => !button.callback_data.includes('Mellat') && !button.callback_data.includes('\u0645\u0644\u062a')),
      'callback data must use a token, not the raw account name');
    // Destination (Blue Bank) must be excluded from the source list.
    assert.ok(!buttons.some(button => button.callback_data === `${ACCOUNT_SELECT.PREFIX}:${accountCallbackToken('acc_bluebank_toman')}`),
      'destination account must be excluded from source buttons');
    // Pick the Mellat source by its button token.
    await handleTelegramUpdate(buildCallbackUpdate(44004, 22, `${ACCOUNT_SELECT.PREFIX}:${accountCallbackToken('acc_mellat_toman')}`), env);
    assert.match(state.telegramMessages.at(-1).text, /\u0686\u0642\u062f\u0631 \u0627\u0632/);
    await handleTelegramUpdate(buildMessageUpdate(44005, 5, '\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646'), env);
  });

  const records = state.records();
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'transfer_out').length, 1);
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'transfer_in').length, 1);
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
  assert.equal(records.Transactions.length, 3);
  assert.equal(balanceFor('acc_bluebank_toman', records), 40000);
  assert.equal(await state.kv.get(`pending_${CHAT_ID}`), null);
}

async function testTelegramUnknownTransferSourceRetryable() {
  const state = createRuntimeState({
    accountOpeningBalances: {
      acc_bluebank_toman: 0,
      acc_mellat_toman: 100000
    }
  });

  await withMockRuntime(state, async env => {
    await moveTelegramFundingToTransferSource(env, state, 44100);
    const repliesBeforeUnknown = state.telegramMessages.length;
    // Unknown free-text source is now entered at the source step, before the amount.
    await handleTelegramUpdate(buildMessageUpdate(44105, 5, '\u0645\u0644\u06cc'), env);

    assert.equal(state.telegramMessages.length, repliesBeforeUnknown + 1, 'unknown source must produce exactly one funding reply');
    assert.match(state.telegramMessages.at(-1).text, /\u062d\u0633\u0627\u0628 \u00ab\u0645\u0644\u06cc\u00bb \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f\./);
    assert.equal(state.records().Transactions.length, 0, 'unknown source must not write canonical rows');

    const pendingAfterUnknown = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
    assert.equal(pendingAfterUnknown.stage, STAGES.WAITING_FUNDING_SOURCE, 'unknown source remains retryable at the source step');

    // Valid source via free-text fallback, then the amount.
    await handleTelegramUpdate(buildMessageUpdate(44106, 6, '\u0645\u0644\u062a'), env);
    assert.match(state.telegramMessages.at(-1).text, /\u0686\u0642\u062f\u0631 \u0627\u0632/);
    await handleTelegramUpdate(buildMessageUpdate(44107, 7, '\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646'), env);
  });

  const records = state.records();
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'transfer_out').length, 1);
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'transfer_in').length, 1);
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
  assert.equal(records.Transactions.length, 3);
  assert.equal(await state.kv.get(`pending_${CHAT_ID}`), null);
}

async function testTelegramFundingPendingFinancialCommandBlocked() {
  const state = createRuntimeState({
    accountOpeningBalances: {
      acc_bluebank_toman: 0,
      acc_mellat_toman: 100000
    }
  });

  await withMockRuntime(state, async env => {
    await moveTelegramFundingToTransferSource(env, state, 44200);
    const repliesBeforeCommand = state.telegramMessages.length;
    // A brand-new financial command during source selection must be blocked,
    // not silently consumed as the source account name.
    await handleTelegramUpdate(buildMessageUpdate(44205, 5, '\u0646\u0627\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);

    assert.equal(state.telegramMessages.length, repliesBeforeCommand + 1, 'new financial command must produce exactly one pending-workflow reply');
    assert.equal(
      state.telegramMessages.at(-1).text,
      '\u06cc\u06a9 \u0647\u0632\u06cc\u0646\u0647 \u0646\u06cc\u0645\u0647\u200c\u062a\u0645\u0627\u0645 \u062f\u0627\u0631\u06cc.\n\u0646\u0627\u0645 \u062d\u0633\u0627\u0628 \u0645\u0628\u062f\u0623 \u0631\u0627 \u0628\u0641\u0631\u0633\u062a \u06cc\u0627 \u00ab\u0644\u063a\u0648\u00bb \u0628\u0632\u0646.'
    );
    assert.equal(state.records().Transactions.length, 0);
    const pendingAfterCommand = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
    assert.equal(pendingAfterCommand.stage, STAGES.WAITING_FUNDING_SOURCE);

    await handleTelegramUpdate(buildMessageUpdate(44206, 6, '\u0644\u063a\u0648'), env);
  });

  assert.equal(state.records().Transactions.length, 0);
  assert.equal(await state.kv.get(`pending_${CHAT_ID}`), null);
  assert.equal(state.telegramMessages.at(-1).text, '\u0647\u0632\u06cc\u0646\u0647 \u0644\u063a\u0648 \u0634\u062f \u0648 \u0686\u06cc\u0632\u06cc \u062b\u0628\u062a \u0646\u0634\u062f.');
}

async function testTelegramFundingPendingBalanceQueryReadOnly() {
  const state = createRuntimeState({
    accountOpeningBalances: {
      acc_bluebank_toman: 0,
      acc_mellat_toman: 100000
    }
  });

  await withMockRuntime(state, async env => {
    await moveTelegramFundingToTransferSource(env, state, 44300);
    const pendingBeforeBalance = await state.kv.get(`pending_${CHAT_ID}`);
    await handleTelegramUpdate(buildMessageUpdate(44305, 5, '\u0645\u0648\u062c\u0648\u062f\u06cc \u0645\u0644\u062a'), env);

    assert.equal(state.records().Transactions.length, 0);
    assert.equal(await state.kv.get(`pending_${CHAT_ID}`), pendingBeforeBalance, 'balance query must not mutate funding pending state');
    assert.match(state.telegramMessages.at(-1).text, /\u0645\u0644\u062a|Mellat/);
  });
}

async function testTransferSourceValidationFailuresRetryable() {
  const pendingRepository = createMemoryPendingRepository();
  const calls = [];
  // Distinct account ids per scenario so by-id re-resolution before posting is realistic.
  const accountsById = {
    acc_bluebank_toman: { account_id: 'acc_bluebank_toman', account_name: 'Blue Bank', balance_irr: 0, account: { is_active: 'TRUE' } },
    acc_low: { account_id: 'acc_low', account_name: 'Low', balance_irr: 10000, account: { is_active: 'TRUE' } },
    acc_inactive: { account_id: 'acc_inactive', account_name: 'Inactive', balance_irr: 100000, account: { is_active: 'FALSE' } },
    acc_mellat_toman: { account_id: 'acc_mellat_toman', account_name: 'Mellat', balance_irr: 100000, account: { is_active: 'TRUE' } }
  };
  const byText = { same: 'acc_bluebank_toman', low: 'acc_low', inactive: 'acc_inactive', good: 'acc_mellat_toman' };
  const workflow = createFundingWorkflow({
    pendingRepository,
    accounting: {
      async postInternalTransfer({ sourceAccount }) {
        calls.push(['transfer', sourceAccount.account_id]);
        return { transactions: [{ transaction_id: 'out-1' }, { transaction_id: 'in-1' }], duplicate: false };
      },
      async postResumedExpense() {
        calls.push(['expense']);
        return { transaction: { transaction_id: 'expense-1' }, duplicate: false };
      },
      async resolveAccount(query, { role, byId } = {}) {
        if (role === 'destination') return accountsById.acc_bluebank_toman;
        const id = byId ? String(query) : byText[query];
        return accountsById[id] || null;
      },
      async listSelectableAccounts({ excludeAccountId } = {}) {
        const accounts = Object.values(accountsById)
          .filter(account => account.account.is_active !== 'FALSE' && account.account_id !== excludeAccountId)
          .map(account => ({ account_id: account.account_id, account_name: account.account_name }));
        return { accounts, page: 0, totalPages: 1, total: accounts.length, hasPrev: false, hasNext: false };
      },
      async getFinalBalance() {
        return { balance_irr: 40000 };
      }
    }
  });

  const identity = identityFor(44401, 1);
  await workflow.start(insufficientDetails(), { identity });
  await workflow.handleText('\u0628\u0644\u0647', { identity: identityFor(44402, 2) });
  await workflow.handleCallback(CALLBACKS.TRANSFER, { identity: identityFor(44403, 3) });
  assert.equal(pendingRepository.state.stage, STAGES.WAITING_FUNDING_SOURCE, 'source selection precedes amount');

  // Same-as-destination and inactive sources fail at selection (before amount).
  const same = await workflow.handleText('same', { identity: identityFor(44404, 4) });
  assert.equal(same.status, 'waiting_source');
  assert.match(same.presentation.text, /\u06cc\u06a9\u06cc \u0628\u0627\u0634\u0646\u062f/);
  assert.equal(pendingRepository.state.stage, STAGES.WAITING_FUNDING_SOURCE);
  assert.deepEqual(calls, []);

  const inactive = await workflow.handleText('inactive', { identity: identityFor(44405, 5) });
  assert.equal(inactive.status, 'waiting_source');
  assert.match(inactive.presentation.text, /\u0641\u0639\u0627\u0644 \u0646\u06cc\u0633\u062a/);
  assert.deepEqual(calls, []);

  // Insufficient balance is only knowable once the amount is entered.
  const lowSource = await workflow.handleText('low', { identity: identityFor(44406, 6) });
  assert.equal(lowSource.status, 'waiting_amount');
  const lowAmount = await workflow.handleText('\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646', { identity: identityFor(44407, 7) });
  assert.equal(lowAmount.status, 'waiting_source');
  assert.match(lowAmount.presentation.text, /\u06a9\u0627\u0641\u06cc \u0646\u06cc\u0633\u062a/);
  assert.equal(pendingRepository.state.stage, STAGES.WAITING_FUNDING_SOURCE);
  assert.deepEqual(calls, [], 'no canonical rows written for any invalid source');

  const goodSource = await workflow.handleText('good', { identity: identityFor(44408, 8) });
  assert.equal(goodSource.status, 'waiting_amount');
  const completed = await workflow.handleText('\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646', { identity: identityFor(44409, 9) });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(calls, [['transfer', 'acc_mellat_toman'], ['expense']]);
}

async function testTransferFundingAppliedRetryDoesNotRequireSourceAgain() {
  const pendingRepository = createMemoryPendingRepository();
  const calls = [];
  let resumeFails = true;
  const workflow = createFundingWorkflow({
    pendingRepository,
    accounting: {
      async postInternalTransfer({ sourceAccount }) {
        calls.push(['transfer', sourceAccount.account_id]);
        return { transactions: [{ transaction_id: 'out-1' }, { transaction_id: 'in-1' }], duplicate: false };
      },
      async postResumedExpense() {
        calls.push(['expense']);
        if (resumeFails) throw new Error('mock transfer resume failure');
        return { transaction: { transaction_id: 'expense-1' }, duplicate: false };
      },
      async resolveAccount(query, { role, byId } = {}) {
        if (role === 'destination') return { account_id: 'acc_bluebank_toman', account_name: 'Blue Bank', balance_irr: 0, account: { is_active: 'TRUE' } };
        if ((byId && query === 'acc_mellat_toman') || (!byId && query === 'good')) {
          return { account_id: 'acc_mellat_toman', account_name: 'Mellat', balance_irr: 100000, account: { is_active: 'TRUE' } };
        }
        throw new Error(`unexpected resolver call for ${query}`);
      },
      async listSelectableAccounts() {
        return {
          accounts: [{ account_id: 'acc_mellat_toman', account_name: 'Mellat' }],
          page: 0, totalPages: 1, total: 1, hasPrev: false, hasNext: false
        };
      },
      async getFinalBalance() {
        return { balance_irr: 40000 };
      }
    }
  });

  const identity = identityFor(44501, 1);
  await workflow.start(insufficientDetails(), { identity });
  await workflow.handleText('\u0628\u0644\u0647', { identity: identityFor(44502, 2) });
  await workflow.handleCallback(CALLBACKS.TRANSFER, { identity: identityFor(44503, 3) });
  await workflow.handleText('good', { identity: identityFor(44504, 4) });
  const failed = await workflow.handleText('\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646', { identity: identityFor(44505, 5) });

  assert.equal(failed.status, 'failed');
  assert.equal(pendingRepository.state.stage, STAGES.FAILED);
  assert.equal(pendingRepository.state.funding_applied, true);
  assert.deepEqual(calls, [['transfer', 'acc_mellat_toman'], ['expense']]);

  resumeFails = false;
  const completed = await workflow.handleText('\u062f\u0648\u0628\u0627\u0631\u0647', { identity: identityFor(44506, 6) });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(calls, [['transfer', 'acc_mellat_toman'], ['expense'], ['expense']]);
}

async function testLegacyTextFundingCompatibility() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });

  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(45001, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
    await handleTelegramUpdate(buildMessageUpdate(45002, 2, '\u062f\u0631\u0622\u0645\u062f \u062f\u0627\u0634\u062a\u0645 \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646'), env);
  });

  const records = state.records();
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'income').length, 1);
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
  assert.equal(await state.kv.get(`pending_${CHAT_ID}`), null);
}

async function testBorrowingAndAssetSaleFailClosed() {
  for (const callback of [CALLBACKS.BORROW, CALLBACKS.ASSET_SALE]) {
    const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
    await withMockRuntime(state, async env => {
      await handleTelegramUpdate(buildMessageUpdate(callback === CALLBACKS.BORROW ? 46001 : 46101, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
      await handleTelegramUpdate(buildCallbackUpdate(callback === CALLBACKS.BORROW ? 46002 : 46102, 20, CALLBACKS.YES), env);
      await handleTelegramUpdate(buildCallbackUpdate(callback === CALLBACKS.BORROW ? 46003 : 46103, 21, callback), env);
      await handleTelegramUpdate(buildMessageUpdate(callback === CALLBACKS.BORROW ? 46004 : 46104, 4, '\u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646'), env);
      await handleTelegramUpdate(buildMessageUpdate(callback === CALLBACKS.BORROW ? 46005 : 46105, 5, callback === CALLBACKS.BORROW ? '\u0639\u0644\u06cc' : '\u0637\u0644\u0627'), env);
    });
    const records = state.records();
    assert.equal(records.Transactions.length, 0, `${callback} must not post unsupported funding`);
    assert.equal(records.Transactions.filter(row => row.transaction_type === 'income').length, 0, `${callback} must not fake income`);
    const pending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
    assert.equal(pending.stage, STAGES.WAITING_FUNDING_DETAILS);
    assert.match(state.telegramMessages.at(-1).text, /\u067e\u0634\u062a\u06cc\u0628\u0627\u0646\u06cc \u0646\u0634\u062f\u0647/);
  }
}

async function testStaleAndExpiredCallbacksFailClosed() {
  const stale = createRuntimeState();
  await withMockRuntime(stale, async env => {
    await handleTelegramUpdate(buildCallbackUpdate(47001, 20, CALLBACKS.YES), env);
  });
  assert.equal(stale.records().Transactions.length, 0);
  assert.match(stale.telegramMessages.at(-1).text, /\u0645\u0647\u0644\u062a|\u0641\u0639\u0627\u0644/);

  const expired = createRuntimeState();
  await expired.kv.put(`pending_insufficient_funds_expiry_${CHAT_ID}`, '1');
  await withMockRuntime(expired, async env => {
    await handleTelegramUpdate(buildCallbackUpdate(47002, 21, CALLBACKS.YES), env);
  });
  assert.equal(expired.records().Transactions.length, 0);
  assert.equal(await expired.kv.get(`pending_insufficient_funds_expiry_${CHAT_ID}`), null);
  assert.match(expired.telegramMessages.at(-1).text, /\u0645\u0647\u0644\u062a/);
}

async function testReadOnlyBalanceQueryStillReadOnly() {
  const state = createRuntimeState();
  const beforePuts = state.kv.counters.put;
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48001, 1, '\u0645\u0648\u062c\u0648\u062f\u06cc \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9'), env);
  });
  assert.equal(state.records().Transactions.length, 0);
  assert.equal(state.records().AccountingEntries.length, 0);
  assert.equal(state.kv.counters.put, beforePuts);
}

function tokenCb(accountId) {
  return `${ACCOUNT_SELECT.PREFIX}:${accountCallbackToken(accountId)}`;
}

async function testTransferSourceButtonsExcludeDestinationAndInactive() {
  const state = createRuntimeState({
    accountOpeningBalances: { acc_bluebank_toman: 0 },
    extraAccounts: [
      { account_id: 'acc_active_extra', account_name: 'حساب فعال', is_active: 'TRUE', opening_balance_irr: 500000 },
      { account_id: 'acc_inactive_extra', account_name: 'حساب بسته', is_active: 'FALSE', opening_balance_irr: 500000 }
    ]
  });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48101, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildCallbackUpdate(48102, 20, CALLBACKS.YES), env);
    const answersBefore = state.callbackAnswers.length;
    await handleTelegramUpdate(buildCallbackUpdate(48103, 21, CALLBACKS.TRANSFER), env);
    assert.equal(state.callbackAnswers.length, answersBefore + 1, 'every handled callback calls answerCallbackQuery (#7)');
    const callbacks = state.telegramMessages.at(-1).reply_markup.inline_keyboard.flat().map(button => button.callback_data);
    assert.ok(callbacks.includes(tokenCb('acc_active_extra')), 'active account appears as an id-token button (#2)');
    assert.ok(!callbacks.includes(tokenCb('acc_bluebank_toman')), 'destination is excluded (#3)');
    assert.ok(!callbacks.includes(tokenCb('acc_inactive_extra')), 'inactive account is excluded (#4)');
  });
  assert.equal(state.records().Transactions.length, 0, 'rendering source buttons writes nothing (#J)');
}

async function testTransferSourcePaginationIsReadOnly() {
  const extraAccounts = [];
  for (let i = 1; i <= 3; i += 1) {
    extraAccounts.push({ account_id: `acc_extra_${i}`, account_name: `حساب ${i}`, is_active: 'TRUE', opening_balance_irr: 500000 });
  }
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 }, extraAccounts });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48201, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildCallbackUpdate(48202, 20, CALLBACKS.YES), env);
    await handleTelegramUpdate(buildCallbackUpdate(48203, 21, CALLBACKS.TRANSFER), env);
    const page1 = state.telegramMessages.at(-1).reply_markup.inline_keyboard.flat().map(button => button.callback_data);
    assert.ok(page1.includes(ACCOUNT_SELECT.NEXT), 'next button appears when accounts exceed the page size (#5)');
    assert.ok(!page1.includes(tokenCb('acc_bluebank_toman')), 'destination excluded on page 1');
    const answersBefore = state.callbackAnswers.length;
    await handleTelegramUpdate(buildCallbackUpdate(48204, 22, ACCOUNT_SELECT.NEXT), env);
    assert.equal(state.callbackAnswers.length, answersBefore + 1, 'page navigation is acknowledged (#7)');
    const page2 = state.telegramMessages.at(-1).reply_markup.inline_keyboard.flat().map(button => button.callback_data);
    assert.ok(page2.includes(ACCOUNT_SELECT.PREV), 'prev button appears on page 2');
    assert.ok(!page2.includes(tokenCb('acc_bluebank_toman')), 'destination excluded on every page (#D)');
  });
  assert.equal(state.records().Transactions.length, 0, 'pagination creates zero financial rows (#5)');
  const pending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
  assert.equal(pending.stage, STAGES.WAITING_FUNDING_SOURCE);
}

async function testStaleSourceSelectionCallbackFailsSafe() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48301, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildCallbackUpdate(48302, 20, CALLBACKS.YES), env);
    await handleTelegramUpdate(buildCallbackUpdate(48303, 21, CALLBACKS.TRANSFER), env);
    const repliesBefore = state.telegramMessages.length;
    const answersBefore = state.callbackAnswers.length;
    await handleTelegramUpdate(buildCallbackUpdate(48304, 22, `${ACCOUNT_SELECT.PREFIX}:deadbee`), env);
    assert.equal(state.callbackAnswers.length, answersBefore + 1, 'stale callback is still acknowledged (#7)');
    assert.equal(state.telegramMessages.length, repliesBefore + 1, 'stale callback produces exactly one reply (#8)');
    assert.match(state.telegramMessages.at(-1).text, /دیگر معتبر نیست/, 'stale callback fails safely (#6)');
  });
  assert.equal(state.records().Transactions.length, 0);
  const pending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
  assert.equal(pending.stage, STAGES.WAITING_FUNDING_SOURCE, 'stale callback preserves pending');
}

async function testAddAccountFromFundingReturnsAndResumes() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  const pasargadId = accountIdForLabel('پاسارگاد');
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48401, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildCallbackUpdate(48402, 20, CALLBACKS.YES), env);
    await handleTelegramUpdate(buildCallbackUpdate(48403, 21, CALLBACKS.TRANSFER), env);

    // ➕ افزودن حساب reuses the existing onboarding owner (#15).
    const answersBefore = state.callbackAnswers.length;
    await handleTelegramUpdate(buildCallbackUpdate(48404, 22, ACCOUNT_SELECT.ADD), env);
    assert.equal(state.callbackAnswers.length, answersBefore + 1, 'add callback acknowledged (#7)');
    assert.match(state.telegramMessages.at(-1).text, /نام حساب جدید/);
    const nestedPending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
    assert.equal(nestedPending.kind, 'unknown_account_registration');
    assert.equal(nestedPending.return_to, 'funding_source_selection');

    await handleTelegramUpdate(buildMessageUpdate(48405, 5, 'پاسارگاد'), env);
    assert.match(state.telegramMessages.at(-1).text, /موجودی اولیه/);
    await handleTelegramUpdate(buildMessageUpdate(48406, 6, '۱۰۰۰۰۰'), env);

    // Returned to source selection with the refreshed account in the buttons (#16, #17).
    const afterCreate = state.telegramMessages.at(-1);
    assert.match(afterCreate.text, /از کدام حساب/);
    const callbacks = afterCreate.reply_markup.inline_keyboard.flat().map(button => button.callback_data);
    assert.ok(callbacks.includes(tokenCb(pasargadId)), 'newly created account appears in source buttons (#17)');
    assert.equal(state.records().Transactions.length, 0, 'account creation does not auto-post a transfer (#E)');
    const restored = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
    assert.equal(restored.kind, 'insufficient_funds', 'funding parent restored, not orphaned');
    assert.equal(restored.stage, STAGES.WAITING_FUNDING_SOURCE);

    await handleTelegramUpdate(buildCallbackUpdate(48407, 23, tokenCb(pasargadId)), env);
    assert.match(state.telegramMessages.at(-1).text, /چقدر از/);
    await handleTelegramUpdate(buildMessageUpdate(48408, 8, '۵۰۰۰ تومان'), env);
  });

  const records = state.records();
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'transfer_out').length, 1, 'one transfer pair (#13)');
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'transfer_in').length, 1);
  assert.equal(records.Transactions.filter(row => row.transaction_type === 'expense').length, 1, 'original expense posts once (#14)');
  assert.equal(records.Accounts.filter(row => row.account_id === pasargadId).length, 1, 'exactly one new account row');
  assert.equal(await state.kv.get(`pending_${CHAT_ID}`), null);
}

async function testNestedOnboardingCancelReturnsToSourceSelection() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48501, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildCallbackUpdate(48502, 20, CALLBACKS.YES), env);
    await handleTelegramUpdate(buildCallbackUpdate(48503, 21, CALLBACKS.TRANSFER), env);
    await handleTelegramUpdate(buildCallbackUpdate(48504, 22, ACCOUNT_SELECT.ADD), env);
    // Cancel via the onboarding cancel button.
    await handleTelegramUpdate(buildCallbackUpdate(48505, 23, 'acct:onboard:v1:no'), env);
    assert.match(state.telegramMessages.at(-1).text, /از کدام حساب/, 'cancel returns to source selection (#18)');
    const pending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
    assert.equal(pending.kind, 'insufficient_funds', 'nested cancel does not orphan funding pending (#18)');
    assert.equal(pending.stage, STAGES.WAITING_FUNDING_SOURCE);
  });
  assert.equal(state.records().Transactions.length, 0);
  assert.equal(state.records().Accounts.filter(row => row.created_by === String(CHAT_ID)).length, 0, 'cancel before creation writes no account');
}

async function testNestedOnboardingBalanceQueryReadOnly() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48601, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildCallbackUpdate(48602, 20, CALLBACKS.YES), env);
    await handleTelegramUpdate(buildCallbackUpdate(48603, 21, CALLBACKS.TRANSFER), env);
    await handleTelegramUpdate(buildCallbackUpdate(48604, 22, ACCOUNT_SELECT.ADD), env);
    const pendingBefore = await state.kv.get(`pending_${CHAT_ID}`);
    await handleTelegramUpdate(buildMessageUpdate(48605, 5, 'موجودی ملت'), env);
    assert.equal(await state.kv.get(`pending_${CHAT_ID}`), pendingBefore, 'balance query preserves nested onboarding pending (#19)');
    assert.match(state.telegramMessages.at(-1).text, /ملت|Mellat/);
  });
  assert.equal(state.records().Transactions.length, 0);
}

async function testOnboardingConfirmationButtonsAndTextFallback() {
  const buttonState = createRuntimeState();
  await withMockRuntime(buttonState, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48701, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    const prompt = buttonState.telegramMessages.at(-1);
    assert.match(prompt.text, /نمی‌شناسم|ثبتش کنم/);
    const callbacks = prompt.reply_markup.inline_keyboard.flat().map(button => button.callback_data);
    assert.deepEqual(callbacks, ['acct:onboard:v1:yes', 'acct:onboard:v1:no'], 'onboarding confirmation uses buttons (#21)');
    const answersBefore = buttonState.callbackAnswers.length;
    await handleTelegramUpdate(buildCallbackUpdate(48702, 20, 'acct:onboard:v1:yes'), env);
    assert.equal(buttonState.callbackAnswers.length, answersBefore + 1, 'onboarding callback acknowledged (#7)');
    assert.match(buttonState.telegramMessages.at(-1).text, /موجودی اولیه/, 'yes button advances onboarding');
  });

  // Text fallback must reach the same transition.
  const textState = createRuntimeState();
  await withMockRuntime(textState, async env => {
    await handleTelegramUpdate(buildMessageUpdate(48711, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildMessageUpdate(48712, 2, 'بله'), env);
    assert.match(textState.telegramMessages.at(-1).text, /موجودی اولیه/, 'text fallback advances onboarding (#21)');
  });
}

async function moveTelegramFundingToTransferSource(env, state, baseUpdateId) {
  await handleTelegramUpdate(buildMessageUpdate(baseUpdateId + 1, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
  await handleTelegramUpdate(buildCallbackUpdate(baseUpdateId + 2, 20, CALLBACKS.YES), env);
  await handleTelegramUpdate(buildCallbackUpdate(baseUpdateId + 3, 21, CALLBACKS.TRANSFER), env);
  assert.match(state.telegramMessages.at(-1).text, /\u0627\u0632 \u06a9\u062f\u0627\u0645 \u062d\u0633\u0627\u0628/);
  const pending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
  assert.equal(pending.stage, STAGES.WAITING_FUNDING_SOURCE);
}

function insufficientDetails(overrides = {}) {
  return {
    kind: 'insufficient_funds',
    raw_text: 'expense text',
    parsed_expense_item: {
      type: 'expense',
      amount_rial: 10000,
      amount_original: 1000,
      currency_original: 'TOMAN',
      account_id: 'acc_bluebank_toman',
      account_name: 'Blue Bank',
      account_scope: 'personal',
      raw_text: 'expense text',
      parser_used: 'rules',
      confidence: 1
    },
    account_id: 'acc_bluebank_toman',
    account_name: 'Blue Bank',
    current_balance: 0,
    expense_amount: 10000,
    shortage_amount: 10000,
    parser_used: 'rules',
    chat_id: CHAT_ID,
    ...overrides
  };
}

function identityFor(updateId, messageId) {
  return {
    source_type: 'telegram',
    chat_id: CHAT_ID,
    update_id: String(updateId),
    message_id: String(messageId),
    source_event_id: `telegram:${CHAT_ID}:${updateId}:${messageId}`,
    telegram_user_id: 'user-1',
    business_id: ''
  };
}

function createMemoryPendingRepository() {
  return {
    state: null,
    keys: [],
    async get() {
      return this.state;
    },
    async save(identity, state) {
      this.keys.push(`pending_${identity.chatId || identity.chat_id}`);
      this.state = { ...state };
    },
    async clear() {
      this.state = null;
    }
  };
}

async function withMockRuntime(state, callback) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = String(options.method || 'GET').toUpperCase();
    state.fetches.push({ href, method, body: options.body || '' });

    if (href.includes('oauth2.googleapis.com/token')) {
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
      state.telegramMessages.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: { message_id: state.telegramMessages.length } });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/answerCallbackQuery')) {
      state.callbackAnswers.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: true });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendChatAction')) {
      return jsonResponse({ ok: true, result: true });
    }

    if (href.includes('sheets.googleapis.com')) {
      return state.sheets.handle(href, method, options.body);
    }

    return jsonResponse({});
  };

  try {
    await callback({
      KV: state.kv,
      AUTHORIZED_CHAT_ID: CHAT_ID,
      OWNER_CHAT_ID: CHAT_ID,
      TELEGRAM_TOKEN: 'telegram-token',
      ACCOUNTING_CORE_MODE: 'enabled',
      GOOGLE_SHEET_ID: 'sheet-id-funding-workflow',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKeyPem
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function createRuntimeState(options = {}) {
  const sheets = createMockSheets(options);
  return {
    kv: createMemoryKV(),
    sheets,
    telegramMessages: [],
    callbackAnswers: [],
    fetches: [],
    records: () => sheets.records()
  };
}

function buildMessageUpdate(updateId, messageId, text) {
  return {
    update_id: updateId,
    message: {
      message_id: messageId,
      from: { id: 'user-1' },
      chat: { id: CHAT_ID },
      text
    }
  };
}

function buildCallbackUpdate(updateId, messageId, data) {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      from: { id: 'user-1' },
      data,
      message: {
        message_id: messageId,
        chat: { id: CHAT_ID },
        text: 'funding prompt'
      }
    }
  };
}

function createMockSheets({ accountOpeningBalances = {}, extraAccounts = [] } = {}) {
  const rowsBySheet = new Map();
  const appendCountsBySheet = new Map();
  seedRecords('ExchangeRates', CORE_EXCHANGE_RATES);
  seedRecords('Accounts', [
    ...CORE_DEFAULT_ACCOUNTS.map(account => ({
      ...account,
      opening_balance: String(Number(accountOpeningBalances[account.account_id] ?? 1000000) / 10),
      opening_balance_irr: String(accountOpeningBalances[account.account_id] ?? 1000000)
    })),
    ...extraAccounts.map(account => ({
      account_type: 'business_bank',
      currency_id: 'TOMAN',
      is_active: 'TRUE',
      created_by: 'test',
      opening_balance: String(Number(account.opening_balance_irr ?? 1000000) / 10),
      opening_balance_irr: String(account.opening_balance_irr ?? 1000000),
      ...account
    }))
  ]);

  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);

      if (method === 'GET') {
        return jsonResponse({
          values: [
            getSheetHeaders(sheetName),
            ...(rowsBySheet.get(sheetName) || [])
          ]
        });
      }

      if (method === 'PUT') {
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        if (rowNumber >= 2 && values[0]) rows[rowNumber - 2] = values[0];
        rowsBySheet.set(sheetName, rows);
        return jsonResponse({});
      }

      if (method === 'POST' && href.includes(':append')) {
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        const appendCount = Number(appendCountsBySheet.get(sheetName) || 0) + 1;
        appendCountsBySheet.set(sheetName, appendCount);
        return jsonResponse({
          updates: {
            updatedRange: `${sheetName}!A${rows.length + 1}:ZZ${rows.length + 1}`
          }
        });
      }

      return jsonResponse({});
    },
    records() {
      return {
        Transactions: recordsFor('Transactions'),
        Accounts: recordsFor('Accounts'),
        IdempotencyKeys: recordsFor('IdempotencyKeys'),
        AccountingEntries: recordsFor('AccountingEntries')
      };
    }
  };

  function recordsFor(sheetName) {
    const headers = getSheetHeaders(sheetName);
    return (rowsBySheet.get(sheetName) || [])
      .filter(row => row.some(cell => cell !== ''))
      .map(row => rowToRecord(row, headers));
  }

  function seedRecords(sheetName, records) {
    rowsBySheet.set(sheetName, records.map(record => getSheetHeaders(sheetName).map(header => record[header] ?? '')));
  }
}

function balanceFor(accountId, records) {
  const account = records.Accounts.find(row => row.account_id === accountId);
  return calculateAccountBalance(account, records.Transactions);
}

function sheetNameFromUrl(href) {
  const match = href.match(/\/values\/([^!?]+)!/);
  return match ? decodeURIComponent(match[1]) : '';
}

function jsonResponse(value) {
  return {
    ok: true,
    status: 200,
    json: async () => value,
    text: async () => JSON.stringify(value)
  };
}

function createMemoryKV() {
  const values = new Map();
  const counters = { get: 0, put: 0, delete: 0, putKeys: [] };
  return {
    counters,
    putCount(key) {
      return counters.putKeys.filter(candidate => candidate === key).length;
    },
    async put(key, value) {
      counters.put += 1;
      counters.putKeys.push(key);
      values.set(key, value);
    },
    async get(key) {
      counters.get += 1;
      return values.get(key) || null;
    },
    async delete(key) {
      counters.delete += 1;
      values.delete(key);
    },
    async list({ prefix = '' } = {}) {
      return {
        keys: [...values.keys()]
          .filter(key => key.startsWith(prefix))
          .map(name => ({ name }))
      };
    }
  };
}

async function telegramEventTestKey(sourceEventId, operationStep) {
  const raw = `telegram_event_v1:${sourceEventId}:request`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return `telegram_event_v1_${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}:${operationStep}`;
}
