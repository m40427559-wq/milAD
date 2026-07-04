import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { ACCOUNTING_CORE_SHEETS, CORE_DEFAULT_ACCOUNTS, CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { calculateAccountBalance } from './account-balance-helper.mjs';
import { rowToRecord } from './accountingRepository.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';
import { accountIdForLabel } from './accountOnboarding.js';

const CHAT_ID = '1';

const blueDefault = await runTelegramCase({
  text: '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'
});

assert.equal(blueDefault.records.Transactions.length, 1, 'written success should append exactly one Transactions row');
assertTransactionEvidence(blueDefault.records.Transactions[0], {
  accountId: 'acc_bluebank_toman',
  amount: 1000,
  baseAmount: 10000
});
assert.equal(blueDefault.trace.final_status, 'written');
assert.equal(blueDefault.trace.target_sheet, ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
assert.ok(blueDefault.trace.target_row, 'debug trace should include target row');
assert.ok(blueDefault.trace.transaction_id, 'debug trace should include transaction_id');
assert.ok(blueDefault.trace.correlation_id, 'debug trace should include correlation_id');
assertBalanceEffectsOnly(blueDefault.records.Transactions, {
  accountId: 'acc_bluebank_toman',
  expectedBalance: 990000
});

const normalReadBudget = await runNormalAccountReadBudgetFlow();
assert.equal(normalReadBudget.accountsReads, 1, 'normal enabled update must read Accounts exactly once');
assert.ok(normalReadBudget.transactionsReads >= 1, 'Transactions reads must be counted separately');

const balanceReadOnly = await runBalanceQueryReadOnlyFlow();
assert.equal(balanceReadOnly.accountsReads, 1, 'balance query must read Accounts once');
assert.equal(balanceReadOnly.transactionsReads, 1, 'balance query must read Transactions once');
assert.equal(balanceReadOnly.kvPuts, 0, 'balance query must perform no KV writes');
assert.equal(balanceReadOnly.kvDeletes, 0, 'balance query must create no pending state');
assert.equal(balanceReadOnly.sheetWrites, 0, 'balance query must perform no sheet writes');
assert.equal(balanceReadOnly.metadataReads, 0, 'balance query must not call sheet metadata setup');
assert.equal(balanceReadOnly.batchUpdates, 0, 'balance query must not call batchUpdate');
assert.equal(balanceReadOnly.headerWrites, 0, 'balance query must not write headers');

const accountReadFailure = await runDynamicAccountReadFailureFlow();
assert.equal(accountReadFailure.records.Transactions.length, 0, 'Accounts read failure must not write through the default account');
assert.equal(accountReadFailure.pending.kind, 'unknown_account_registration');
assert.equal(accountReadFailure.pending.unknown_label, 'سامان');

const noEvidence = await runTelegramCase({
  text: '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc',
  omitAppendEvidence: true
});
assert.notEqual(noEvidence.trace.final_status, 'written', 'missing append evidence must not report written');
assert.equal(noEvidence.trace.final_status, 'failed');
assert.match(noEvidence.trace.error_message, /row evidence/i);

const defaultChange = await runDefaultAccountChangeFlow();
assert.equal(defaultChange.defaultAccountId, 'acc_mellat_toman', 'default-account command should store Mellat in KV');
assert.equal(defaultChange.records.Transactions.length, 1);
assertTransactionEvidence(defaultChange.records.Transactions[0], {
  accountId: 'acc_mellat_toman',
  amount: 1000,
  baseAmount: 10000
});

const blueDefaultRetry = await runBlueDefaultRetryFlow();
assert.equal(blueDefaultRetry.defaultAccountId, 'acc_bluebank_toman', 'Blue Bank selection should be stored in KV');
assert.equal(blueDefaultRetry.pendingAfterSelection, null, 'default-account pending context should be cleared after valid selection');
assert.equal(blueDefaultRetry.afterReplayCount, 1, 'replaying the same Telegram event must not duplicate Transactions');
assert.equal(blueDefaultRetry.records.Transactions.length, 2, 'identical text in a new Telegram event must create a new accounting request');
assertTransactionEvidence(blueDefaultRetry.records.Transactions[0], {
  accountId: 'acc_bluebank_toman',
  amount: 1000,
  baseAmount: 10000
});
assert.equal(blueDefaultRetry.replayTrace.final_status, 'duplicate_returned');
assert.equal(blueDefaultRetry.replayTrace.target_sheet, ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
assert.ok(blueDefaultRetry.replayTrace.target_row, 'duplicate debug trace should include existing target row');
assert.ok(blueDefaultRetry.replayTrace.transaction_id, 'duplicate debug trace should include transaction_id');
assert.ok(blueDefaultRetry.replayTrace.correlation_id, 'duplicate debug trace should include correlation_id');
assert.equal(blueDefaultRetry.trace.final_status, 'written', 'new event with identical text should be written independently');
assert.deepEqual(
  new Set(blueDefaultRetry.records.IdempotencyKeys.map(row => row.idempotency_key)),
  new Set([
    await telegramEventTestKey('telegram:1:31003:3', 'expense'),
    await telegramEventTestKey('telegram:1:31004:4', 'expense')
  ]),
  'new parsed-item keys must use Telegram event identity and the expense operation step'
);
assert.deepEqual(
  new Set(blueDefaultRetry.records.IdempotencyKeys.map(row => row.source_id)),
  new Set(['telegram:1:31003:3', 'telegram:1:31004:4']),
  'new IdempotencyKeys rows must retain the stable Telegram source_event_id'
);

const identicalInsufficient = await runNewIdenticalInsufficientFlow();
assert.equal(identicalInsufficient.records.Transactions.length, 1, 'new identical insufficient expense must write no second expense');
assert.equal(identicalInsufficient.pending.kind, 'insufficient_funds');
assert.equal(identicalInsufficient.pending.current_balance, 0);
assert.equal(identicalInsufficient.trace.final_status, 'insufficient_funds');

const missingIdentity = await runMissingRequestIdentityFlow();
assert.equal(missingIdentity.records.Transactions.length, 0, 'missing Telegram event identity must fail closed');
assert.equal(missingIdentity.trace.final_status, 'failed');
assert.match(missingIdentity.trace.error_message, /complete request identity/i);

const historicalIdentity = await runHistoricalIdentityPreservationFlow();
assert.deepEqual(historicalIdentity.legacyAfter, historicalIdentity.legacyBefore, 'historical IdempotencyKeys must not be rewritten');

const explicitMellat = await runTelegramCase({
  text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a \u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'
});
assert.equal(explicitMellat.records.Transactions[0].account_id, 'acc_mellat_toman');
assertBalanceEffectsOnly(explicitMellat.records.Transactions, {
  accountId: 'acc_mellat_toman',
  expectedBalance: 990000
});

const explicitCash = await runTelegramCase({
  text: '\u0628\u0627 \u0646\u0642\u062f \u0646\u0627\u0647\u0627\u0631 \u06f3\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'
});
assert.equal(explicitCash.records.Transactions[0].account_id, 'acc_cash_toman');
assert.equal(Number(explicitCash.records.Transactions[0].amount), 3000);
assert.equal(Number(explicitCash.records.Transactions[0].base_currency_amount), 30000);
assertBalanceEffectsOnly(explicitCash.records.Transactions, {
  accountId: 'acc_cash_toman',
  expectedBalance: 970000
});

const unknownCard = await runTelegramCase({
  text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0646\u0627\u0634\u0646\u0627\u0633 \u062e\u0631\u06cc\u062f \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'
});
assert.equal(unknownCard.records.Transactions.length, 0, 'unknown explicit account must not write Transactions');
assert.equal(unknownCard.trace.final_status, 'needs_clarification');

const onboarding = await runAccountOnboardingFlow();
assert.equal(onboarding.initialPending.kind, 'unknown_account_registration');
assert.equal(onboarding.initialPending.unknown_label, 'سامان');
assert.equal(onboarding.initialPending.raw_text, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی');
assert.equal(onboarding.beforeConfirmation.Transactions.length, 0, 'unknown Saman must not write Transactions before confirmation');
assert.equal(onboarding.samanAccounts.length, 1, 'zero opening balance should create exactly one Saman account');
assert.equal(onboarding.samanAccounts[0].account_id, 'acc_saman_toman');
assert.equal(Number(onboarding.samanAccounts[0].opening_balance), 0);
assert.equal(Number(onboarding.samanAccounts[0].opening_balance_irr), 0);
assert.equal(onboarding.samanAccounts[0].created_by, CHAT_ID);
assert.equal(onboarding.beforeFunding.Transactions.length, 0, 'zero-balance onboarding must not write the expense');
assert.equal(onboarding.beforeFunding.IdempotencyKeys.length, 0, 'zero-balance onboarding must hit Balance Guard before Accounting Core idempotency is reserved');
assert.equal(onboarding.beforeFundingPending.kind, 'insufficient_funds');
assert.equal(onboarding.beforeFundingPending.account_id, 'acc_saman_toman');
assert.equal(onboarding.afterFunding.Transactions.filter(row => row.transaction_type === 'transfer_out').length, 1);
assert.equal(onboarding.afterFunding.Transactions.filter(row => row.transaction_type === 'transfer_in').length, 1);
assert.equal(onboarding.afterFunding.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
assert.equal(onboarding.afterFunding.Transactions.find(row => row.transaction_type === 'expense').account_id, 'acc_saman_toman');
assert.equal(onboarding.afterFundingPending, null);
assert.deepEqual(onboarding.accountReadDeltas, [1, 0, 1, 1, 1], 'each onboarding/funding update must read Accounts at most once');
assert.ok(onboarding.transactionReadDeltas.every(count => count >= 0), 'Transactions reads must be counted separately from Accounts reads');

const sufficientOnboarding = await runSufficientAccountOnboardingFlow();
assert.equal(sufficientOnboarding.records.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
assert.equal(sufficientOnboarding.records.Transactions[0].account_id, 'acc_saman_toman');
assert.equal(sufficientOnboarding.pending, null, 'sufficient opening balance should resume normally');
assert.equal(sufficientOnboarding.records.WorkflowState.length, 1, 'onboarding resume must enter Accounting Application/Core workflow');
assert.equal(sufficientOnboarding.records.IdempotencyKeys.length, 1, 'onboarding resume must reserve accounting idempotency exactly once');
assert.equal(
  sufficientOnboarding.records.IdempotencyKeys[0].idempotency_key,
  await telegramEventTestKey('telegram:1:33101:1', 'expense'),
  'onboarding resume must preserve the original accounting event identity'
);
assert.equal(
  sufficientOnboarding.records.IdempotencyKeys.some(row => row.source_id === 'telegram:1:33103:3'),
  false,
  'opening-balance reply must not become the accounting event identity'
);

const duplicateOnboarding = await runDuplicateAccountOnboardingResumeFlow();
assert.equal(duplicateOnboarding.samanAccounts.length, 1, 'duplicate onboarding retry must not duplicate Accounts rows');
assert.equal(duplicateOnboarding.expenses.length, 1, 'duplicate onboarding retry must not duplicate resumed expense rows');
assert.equal(duplicateOnboarding.idempotencyKeys.length, 1, 'duplicate onboarding retry must reuse the completed accounting idempotency key');
assert.equal(duplicateOnboarding.pending, null, 'duplicate onboarding retry must leave no pending state after idempotent replay');

const onboardingCancel = await runOnboardingInsufficientCancelFlow();
assert.equal(onboardingCancel.records.Transactions.length, 0);
assert.equal(onboardingCancel.pending, null, 'cancel after onboarding insufficiency should clear pending');

// ── Account-ID fallback contract: deterministic, ASCII-safe, scope-aware ──
const pasargadId = accountIdForLabel('پاسارگاد');
assert.ok(pasargadId.startsWith('acc_') && pasargadId.endsWith('_toman'), 'arbitrary account id must keep the acc_..._toman shape (#1)');
assert.match(pasargadId, /^[a-z0-9_]+$/, 'arbitrary Persian account name must yield an ASCII-safe id (#1)');
assert.equal(accountIdForLabel('پاسارگاد'), pasargadId, 'same normalized name must resolve to the same id on retry (#3)');
assert.equal(accountIdForLabel('سامان'), 'acc_saman_toman', 'known account name keeps its existing id (#2)');
const arbitraryIds = ['پاسارگاد', 'بانک پاسارگاد', 'کیف پول شرکت', 'صندوق شعبه دوم'].map(name => accountIdForLabel(name));
assert.equal(new Set(arbitraryIds).size, arbitraryIds.length, 'different account names must not collide onto the same id (#4)');
assert.notEqual(
  accountIdForLabel('پاسارگاد', 'business'),
  accountIdForLabel('پاسارگاد', 'personal'),
  'account scope must be part of the identity contract'
);

const reloadedAccount = await runFreshInvocationAccountResolutionFlow();
assert.equal(reloadedAccount.samanAccounts.length, 1, 'onboarded account must be created exactly once');
assert.equal(reloadedAccount.sameEnvironmentExpenses.length, 2, 'same environment should resolve the newly created account');
assert.equal(reloadedAccount.freshEnvironmentExpenses.length, 6, 'fresh environment should reload all Saman aliases from Accounts');
assert.ok(reloadedAccount.freshEnvironmentExpenses.every(row => row.account_id === 'acc_saman_toman'));
assert.equal(reloadedAccount.beforeUnknownTransactionCount, reloadedAccount.afterUnknownTransactionCount, 'unknown Parsian must not write a default-account transaction');
assert.equal(reloadedAccount.unknownPending.kind, 'unknown_account_registration');
assert.equal(reloadedAccount.unknownPending.unknown_label, 'پارسیان');
assert.equal(reloadedAccount.repeatedRegistrationPrompts, 0, 'Saman registration prompt must not repeat');
assert.equal(reloadedAccount.freshInvocationAccountsReads, 1, 'fresh simulated invocation must perform a fresh Accounts read');

const insufficient = await runInsufficientExpenseFlow();
assert.equal(insufficient.beforeFunding.Transactions.length, 0, 'insufficient expense must write no Transactions row');
assert.equal(insufficient.pending.kind, 'insufficient_funds');
assert.equal(insufficient.pending.current_balance, 0);
assert.equal(insufficient.pending.expense_amount, 10000);
assert.equal(insufficient.pending.shortage_amount, 10000);
assert.match(insufficient.insufficientReply, /موجودی «بلو بانک» کافی نیست\./);
assert.match(insufficient.insufficientReply, /کمبود: 1,000 تومان/);
assert.match(insufficient.insufficientReply, /موجودی را افزایش می‌دهی؟/);
assert.doesNotMatch(insufficient.insufficientReply, /موجودی فعلی:/);
assert.doesNotMatch(insufficient.insufficientReply, /مبلغ خرج:/);
assert.equal(insufficient.afterRetry.Transactions.length, 3, 'funding transfer and expense must be idempotent on retry');
assert.equal(insufficient.afterRetry.Transactions.filter(row => row.transaction_type === 'transfer_out').length, 1);
assert.equal(insufficient.afterRetry.Transactions.filter(row => row.transaction_type === 'transfer_in').length, 1);
assert.equal(insufficient.afterRetry.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
assert.equal(insufficient.afterRetryPending, null);

const insufficientCancel = await runInsufficientCancelFlow();
assert.equal(insufficientCancel.records.Transactions.length, 0, 'cancelled insufficient expense must write nothing');
assert.equal(insufficientCancel.pending, null, 'cancel must clear insufficient-funds pending state');

const incomeFunding = await runInsufficientIncomeFlow();
assert.equal(incomeFunding.records.Transactions.filter(row => row.transaction_type === 'income').length, 1);
assert.equal(incomeFunding.records.Transactions.filter(row => row.transaction_type === 'expense').length, 1);
assert.equal(incomeFunding.records.Transactions.length, 2, 'income funding must write exactly one funding row and one expense row');
assert.equal(incomeFunding.legacyBalanceWrites, 0, 'canonical income funding must perform zero legacy mutable balance writes');
assert.equal(incomeFunding.pending, null, 'income funding should resume and clear the pending expense');
assert.match(incomeFunding.completionReply, /✅ موجودی افزایش یافت/);
assert.match(incomeFunding.completionReply, /روش تأمین: درآمد داشتم/);
assert.ok(incomeFunding.fundingRequestCounts.fetch.total <= 25, 'income funding continuation must stay within the external subrequest budget');
assert.equal(incomeFunding.fundingRequestCounts.fetch.oauth, 1, 'Sheets OAuth token must be reused within the invocation');
assert.equal(incomeFunding.fundingRequestCounts.reads.Accounts, 1, 'Accounts must load once per funding invocation');
assert.equal(incomeFunding.fundingRequestCounts.reads.Transactions, 1, 'Transactions must load once and be patched in memory after funding');
assert.equal(incomeFunding.fundingRequestCounts.reads.IdempotencyKeys, 1, 'IdempotencyKeys must be coalesced across funding and resumed expense');
assert.equal(incomeFunding.fundingRequestCounts.reads.WorkflowState, 1, 'WorkflowState must be coalesced across funding and resumed expense');
assert.equal(incomeFunding.fundingRequestCounts.reads.ExchangeRates, 1, 'ExchangeRates must be coalesced across funding and resumed expense');
assert.equal(incomeFunding.fundingRequestCounts.appends.Transactions, 2);
assert.equal(incomeFunding.fundingRequestCounts.appends.IdempotencyKeys, 2);
assert.equal(incomeFunding.fundingRequestCounts.appends.WorkflowState, 2);
assert.equal(incomeFunding.retryRequestCounts.writes.Transactions, 0, 'retry must append or update no Transactions rows');
const fundingIncomeKey = await telegramEventTestKey('telegram:1:39002:2', 'funding_income');
const resumedExpenseKey = await telegramEventTestKey('telegram:1:39002:2', 'resume_expense');
assert.ok(incomeFunding.idempotencyKeys.some(row => row.idempotency_key === fundingIncomeKey));
assert.ok(incomeFunding.idempotencyKeys.some(row => row.idempotency_key === resumedExpenseKey));

const fundingReadFailure = await runInsufficientFundingReadFailureFlow();
assert.equal(fundingReadFailure.records.Transactions.length, 0, 'Transactions read failure must write neither funding nor expense');
assert.equal(fundingReadFailure.pending?.kind, 'insufficient_funds', 'Transactions read failure must preserve pending state');
assert.equal(fundingReadFailure.trace.final_status, 'failed');

const failedOnboarding = await runFailedAccountOnboardingFlow();
assert.equal(failedOnboarding.records.Transactions.length, 0, 'failed account creation must not write the original transaction');
assert.ok(failedOnboarding.pending, 'failed account creation should keep pending state for retry');
assert.equal(failedOnboarding.pending.stage, 'creation_failed', 'failed creation transitions to a recoverable creation_failed stage (#18)');
// #16: exactly one concise, actionable Persian failure reply for the failing update.
assert.match(failedOnboarding.lastReply, /ثبت حساب جدید انجام نشد/, 'failure reply must be the concise Persian message (#16)');
assert.match(failedOnboarding.lastReply, /لغو/, 'failure reply must offer cancellation (#16)');
// #17: no raw technical diagnostics may reach the user on any message of the turn.
for (const message of failedOnboarding.telegramMessages) {
  assert.doesNotMatch(
    String(message.text || ''),
    /BOT ERROR|Trace:|Stage:|Error Type:|AccountOnboardingError|did not return row evidence|trc_/,
    'raw technical diagnostics (BOT ERROR / trace id / stage / exception type) must never be sent to the user (#17)'
  );
}

// #18: from creation_failed, the user can retry ("بله") or cancel ("لغو").
const failedRetry = await runFailedOnboardingRecoveryFlow('بله');
assert.match(failedRetry.lastReply, /موجودی اولیه/, 'retry after failure must re-ask for the opening balance (#18)');
assert.equal(failedRetry.pending?.stage, 'opening_balance', 'retry returns onboarding to the opening-balance step (#18)');

const failedCancel = await runFailedOnboardingRecoveryFlow('لغو');
assert.equal(failedCancel.pending, null, 'cancel after failure clears pending (#19)');
assert.equal(failedCancel.records.Transactions.length, 0, 'cancel after failure writes no financial transaction (#19)');
assert.equal(failedCancel.records.IdempotencyKeys.length, 0, 'cancel after failure reserves no financial idempotency key (#19)');

// #20: an unrelated financial command while awaiting an opening balance must not be
// consumed as the opening balance, must not create the account, and must not post.
const unrelatedDuringOnboarding = await runUnrelatedInputDuringOpeningBalanceFlow();
assert.equal(unrelatedDuringOnboarding.records.Accounts.filter(row => row.account_id === 'acc_saman_toman').length, 0, 'unrelated input must not create the pending account (#20)');
assert.equal(unrelatedDuringOnboarding.records.Transactions.length, 0, 'unrelated financial command must not be posted while onboarding (#20)');
assert.equal(unrelatedDuringOnboarding.pending?.kind, 'unknown_account_registration', 'unrelated input must leave onboarding pending intact (#20)');
assert.equal(unrelatedDuringOnboarding.pending?.stage, 'opening_balance', 'unrelated input must not advance past the opening-balance step (#20)');
assert.match(unrelatedDuringOnboarding.lastReply, /موجودی اولیه/, 'unrelated input must re-ask for the opening balance, not consume it (#20)');

const expiredOnboarding = await runExpiredAccountOnboardingFlow();
assert.match(expiredOnboarding.lastReply, /دوباره بفرست/, 'expired onboarding should ask the user to resend');
assert.equal(expiredOnboarding.records.Transactions.length, 0);
assert.equal(expiredOnboarding.records.Accounts.filter(row => row.account_id === 'acc_saman_toman').length, 0);

for (const yes of ['اره', 'آره', 'بله']) {
  const result = await runAccountDecisionFlow(yes);
  assert.match(result.lastReply, /موجودی اولیه/, `${yes} should be accepted as yes`);
  assert.equal(result.records.Transactions.length, 0, `${yes} alone must not write the transaction`);
}

for (const no of ['نه', 'لغو']) {
  const result = await runAccountDecisionFlow(no);
  assert.equal(result.pending, null, `${no} should clear pending state`);
  assert.equal(result.records.Transactions.length, 0, `${no} must write no transaction`);
  assert.equal(result.records.Accounts.filter(row => row.account_id === 'acc_saman_toman').length, 0, `${no} must create no account`);
}

const transferLike = await runTelegramCase({
  text: '\u0627\u0632 \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9 \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0632\u062f\u0645 \u0628\u0647 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a'
});
assert.equal(transferLike.records.Transactions.length, 2, 'internal transfer should write exactly two Transactions rows');
assertInternalTransferPair(transferLike.records.Transactions);
assert.equal(transferLike.trace.final_status, 'written');
assert.ok(transferLike.trace.target_row.includes(','), 'internal transfer trace should include both target rows');

const transferRetry = await runTransferRetryFlow();
assert.equal(transferRetry.records.Transactions.length, 2, 'retrying internal transfer should not duplicate the pair');
const internalTransferKey = await telegramEventTestKey('telegram:1:32001:1', 'internal_transfer');
assert.ok(transferRetry.records.Transactions.some(row => row.idempotency_key === `${internalTransferKey}:transfer_out`));
assert.ok(transferRetry.records.Transactions.some(row => row.idempotency_key === `${internalTransferKey}:transfer_in`));
assertInternalTransferPair(transferRetry.records.Transactions);

const partialTransfer = await runTelegramCase({
  text: '\u0627\u0632 \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9 \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0632\u062f\u0645 \u0628\u0647 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a',
  omitEvidenceForTransactionAppend: 2
});
assert.notEqual(partialTransfer.trace.final_status, 'written', 'missing evidence for one transfer side must not report written');
assertNoPostedOneSidedTransfer(partialTransfer.records.Transactions);

const unknownTransferAccount = await runTelegramCase({
  text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0646\u0627\u0634\u0646\u0627\u0633 \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0632\u062f\u0645 \u0628\u0647 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a'
});
assert.equal(unknownTransferAccount.records.Transactions.length, 0, 'unknown transfer account must write nothing');
assert.equal(unknownTransferAccount.records.Accounts.filter(row => row.account_id === 'acc_nashnas_toman').length, 0, 'internal transfer unknown source currently has no onboarding path and must not create an account');
assert.equal(unknownTransferAccount.trace.final_status, 'needs_clarification');

const sameAccountTransfer = await runTelegramCase({
  text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0632\u062f\u0645 \u0628\u0647 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a'
});
assert.equal(sameAccountTransfer.records.Transactions.length, 0, 'same-account transfer must write nothing');
assert.equal(sameAccountTransfer.trace.final_status, 'needs_clarification');

console.log(JSON.stringify({
  ok: true,
  written_trace: {
    final_status: blueDefault.trace.final_status,
    target_sheet: blueDefault.trace.target_sheet,
    target_row: blueDefault.trace.target_row,
    transaction_id: blueDefault.trace.transaction_id,
    correlation_id: blueDefault.trace.correlation_id
  },
  default_account_change: {
    stored_default: defaultChange.defaultAccountId,
    no_explicit_account_id: defaultChange.records.Transactions[0].account_id
  },
  blue_default_retry: {
    stored_default: blueDefaultRetry.defaultAccountId,
    transaction_count: blueDefaultRetry.records.Transactions.length,
    final_status: blueDefaultRetry.trace.final_status,
    target_row: blueDefaultRetry.trace.target_row
  },
  explicit_overrides: {
    mellat: explicitMellat.records.Transactions[0].account_id,
    cash: explicitCash.records.Transactions[0].account_id
  },
  missing_evidence_status: noEvidence.trace.final_status,
  unknown_card_status: unknownCard.trace.final_status,
  transfer_like_status: transferLike.trace.final_status,
  transfer_retry_count: transferRetry.records.Transactions.length,
  partial_transfer_status: partialTransfer.trace.final_status,
  unknown_transfer_account_status: unknownTransferAccount.trace.final_status,
  same_account_transfer_status: sameAccountTransfer.trace.final_status,
  request_budget: {
    normal_enabled: normalReadBudget,
    balance_query: balanceReadOnly,
    onboarding_account_read_deltas: onboarding.accountReadDeltas,
    onboarding_transaction_read_deltas: onboarding.transactionReadDeltas,
    fresh_invocation_accounts_reads: reloadedAccount.freshInvocationAccountsReads,
    insufficient_income_funding: incomeFunding.fundingRequestCounts,
    insufficient_income_retry: incomeFunding.retryRequestCounts
  }
}, null, 2));

async function runNormalAccountReadBudgetFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(29001, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
  });
  return {
    accountsReads: state.sheets.readCount(ACCOUNTING_CORE_SHEETS.ACCOUNTS),
    transactionsReads: state.sheets.readCount(ACCOUNTING_CORE_SHEETS.TRANSACTIONS)
  };
}

async function runBalanceQueryReadOnlyFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(29101, 1, 'موجودی بلو'), env);
  });
  return {
    accountsReads: state.sheets.readCount(ACCOUNTING_CORE_SHEETS.ACCOUNTS),
    transactionsReads: state.sheets.readCount(ACCOUNTING_CORE_SHEETS.TRANSACTIONS),
    kvPuts: state.kv.counters.put,
    kvDeletes: state.kv.counters.delete,
    sheetWrites: [...state.sheets.counters.writesBySheet.values()].reduce((sum, count) => sum + count, 0),
    metadataReads: state.sheets.counters.metadataReads,
    batchUpdates: state.sheets.counters.batchUpdates,
    headerWrites: state.sheets.counters.headerWrites
  };
}

async function runDynamicAccountReadFailureFlow() {
  const state = createRuntimeState({
    failAccountsRead: true,
    extraAccounts: [{
      account_id: 'acc_saman_toman',
      account_name: 'سامان',
      account_type: 'personal_bank',
      bank_name: 'سامان',
      currency_id: 'TOMAN',
      opening_balance: '1000',
      opening_balance_irr: '10000',
      is_active: 'TRUE'
    }]
  });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(29201, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
  });
  return {
    records: state.sheets.records(),
    pending: JSON.parse(await state.kv.get(`pending_${CHAT_ID}`))
  };
}

async function runDefaultAccountChangeFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(30001, 1, '\u062d\u0633\u0627\u0628 \u067e\u06cc\u0634\u200c\u0641\u0631\u0636'), env);
    await handleTelegramUpdate(buildUpdate(30002, 2, '\u06a9\u0627\u0631\u062a \u0645\u0644\u062a'), env);
    await handleTelegramUpdate(buildUpdate(30003, 3, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
  });
  return {
    defaultAccountId: await state.kv.get(`account_default:v1:${CHAT_ID}`),
    records: state.sheets.records()
  };
}

async function runBlueDefaultRetryFlow() {
  const state = createRuntimeState();
  let pendingAfterSelection = null;
  let afterReplayCount = 0;
  let replayTrace = null;
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(31001, 1, '\u062d\u0633\u0627\u0628 \u067e\u06cc\u0634\u200c\u0641\u0631\u0636'), env);
    await handleTelegramUpdate(buildUpdate(31002, 2, '\u0628\u0644\u0648'), env);
    pendingAfterSelection = await state.kv.get(`pending_${CHAT_ID}`);
    const originalEvent = buildUpdate(31003, 3, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc');
    await handleTelegramUpdate(originalEvent, env);
    await handleTelegramUpdate(originalEvent, env);
    afterReplayCount = state.sheets.records().Transactions.length;
    replayTrace = JSON.parse(await state.kv.get('trace:last') || '{}');
    await handleTelegramUpdate(buildUpdate(31004, 4, originalEvent.message.text), env);
  });
  return {
    defaultAccountId: await state.kv.get(`account_default:v1:${CHAT_ID}`),
    pendingAfterSelection,
    afterReplayCount,
    replayTrace,
    trace: JSON.parse(await state.kv.get('trace:last') || '{}'),
    records: state.sheets.records()
  };
}

async function runNewIdenticalInsufficientFlow() {
  const state = createRuntimeState({
    accountOpeningBalances: { acc_bluebank_toman: 10000 }
  });
  const text = '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc';
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(31101, 1, text), env);
    await handleTelegramUpdate(buildUpdate(31102, 2, text), env);
  });
  return {
    records: state.sheets.records(),
    pending: JSON.parse(await state.kv.get(`pending_${CHAT_ID}`) || 'null'),
    trace: JSON.parse(await state.kv.get('trace:last') || '{}')
  };
}

async function runMissingRequestIdentityFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate('', '', '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
  });
  return {
    records: state.sheets.records(),
    trace: JSON.parse(await state.kv.get('trace:last') || '{}')
  };
}

async function runHistoricalIdentityPreservationFlow() {
  const legacyBefore = {
    idempotency_key: 'parsed_legacy_raw_text_key',
    source_type: 'parsed_transaction',
    source_id: '',
    correlation_id: 'corr_legacy',
    workflow_id: 'wf_legacy',
    transaction_id: 'txn_legacy',
    receipt_id: '',
    status: 'completed',
    payload_hash: '',
    created_at: '2026-01-01 00:00:00',
    updated_at: '2026-01-01 00:00:00'
  };
  const state = createRuntimeState({ extraIdempotencyKeys: [legacyBefore] });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(31201, 1, '\u0628\u0646\u0632\u06cc\u0646 \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0634\u062e\u0635\u06cc'), env);
  });
  return {
    legacyBefore,
    legacyAfter: state.sheets.records().IdempotencyKeys.find(row => row.idempotency_key === legacyBefore.idempotency_key)
  };
}

async function runTransferRetryFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    const text = '\u0627\u0632 \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9 \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0632\u062f\u0645 \u0628\u0647 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a';
    const transferEvent = buildUpdate(32001, 1, text);
    await handleTelegramUpdate(transferEvent, env);
    await handleTelegramUpdate(transferEvent, env);
  });
  return {
    trace: JSON.parse(await state.kv.get('trace:last') || '{}'),
    records: state.sheets.records()
  };
}

async function runAccountOnboardingFlow() {
  const state = createRuntimeState();
  let initialPending;
  let beforeConfirmation;
  let beforeFunding;
  let beforeFundingPending;
  let beforeFundingPendingRaw;
  const accountReadDeltas = [];
  const transactionReadDeltas = [];
  await withMockRuntime(state, async env => {
    const runCountedUpdate = async update => {
      const accountsBefore = state.sheets.readCount(ACCOUNTING_CORE_SHEETS.ACCOUNTS);
      const transactionsBefore = state.sheets.readCount(ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
      await handleTelegramUpdate(update, env);
      accountReadDeltas.push(state.sheets.readCount(ACCOUNTING_CORE_SHEETS.ACCOUNTS) - accountsBefore);
      transactionReadDeltas.push(state.sheets.readCount(ACCOUNTING_CORE_SHEETS.TRANSACTIONS) - transactionsBefore);
    };
    const original = 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی';
    await runCountedUpdate(buildUpdate(33001, 1, original));
    initialPending = JSON.parse(await state.kv.get(`pending_${CHAT_ID}`));
    beforeConfirmation = state.sheets.records();
    await runCountedUpdate(buildUpdate(33002, 2, 'بله'));
    await runCountedUpdate(buildUpdate(33003, 3, 'صفر'));
    beforeFunding = state.sheets.records();
    beforeFundingPendingRaw = await state.kv.get(`pending_${CHAT_ID}`);
    beforeFundingPending = JSON.parse(beforeFundingPendingRaw);
    const fundingEvent = buildUpdate(33004, 4, 'از کارت ملت زدم به سامان');
    await runCountedUpdate(fundingEvent);
    await state.kv.put(`pending_${CHAT_ID}`, beforeFundingPendingRaw);
    await state.kv.put(`pending_insufficient_funds_expiry_${CHAT_ID}`, '1');
    await runCountedUpdate(fundingEvent);
  });
  const records = state.sheets.records();
  return {
    initialPending,
    beforeConfirmation,
    samanAccounts: records.Accounts.filter(row => row.account_id === 'acc_saman_toman'),
    beforeFunding,
    beforeFundingPending,
    afterFunding: records,
    afterFundingPending: await state.kv.get(`pending_${CHAT_ID}`),
    accountReadDeltas,
    transactionReadDeltas
  };
}

async function runSufficientAccountOnboardingFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(33101, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(33102, 2, 'بله'), env);
    await handleTelegramUpdate(buildUpdate(33103, 3, '۲۰۰۰'), env);
  });
  return {
    records: state.sheets.records(),
    pending: await state.kv.get(`pending_${CHAT_ID}`)
  };
}

async function runDuplicateAccountOnboardingResumeFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(33501, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(33502, 2, 'بله'), env);
    const pendingBeforeOpeningBalance = await state.kv.get(`pending_${CHAT_ID}`);
    const openingBalanceEvent = buildUpdate(33503, 3, '۲۰۰۰');
    await handleTelegramUpdate(openingBalanceEvent, env);
    // Simulate Telegram re-delivering the same opening-balance update after the
    // resume already completed: restore the opening-balance pending and replay it.
    await state.kv.put(`pending_${CHAT_ID}`, pendingBeforeOpeningBalance);
    await state.kv.put(`pending_account_registration_expiry_${CHAT_ID}`, '1');
    await handleTelegramUpdate(openingBalanceEvent, env);
  });
  const records = state.sheets.records();
  return {
    samanAccounts: records.Accounts.filter(row => row.account_id === 'acc_saman_toman'),
    expenses: records.Transactions.filter(row => row.transaction_type === 'expense'),
    idempotencyKeys: records.IdempotencyKeys.filter(row => row.source_id === 'telegram:1:33501:1'),
    pending: await state.kv.get(`pending_${CHAT_ID}`)
  };
}

async function runOnboardingInsufficientCancelFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(33201, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(33202, 2, 'بله'), env);
    await handleTelegramUpdate(buildUpdate(33203, 3, 'صفر'), env);
    await handleTelegramUpdate(buildUpdate(33204, 4, 'لغو'), env);
  });
  return {
    records: state.sheets.records(),
    pending: await state.kv.get(`pending_${CHAT_ID}`)
  };
}

async function runFreshInvocationAccountResolutionFlow() {
  const state = createRuntimeState();
  let sameEnvironmentExpenses;
  let beforeUnknownTransactionCount;
  let freshInvocationAccountsReads;
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(33301, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(33302, 2, 'بله'), env);
    await handleTelegramUpdate(buildUpdate(33303, 3, '۵۰۰۰'), env);
    await handleTelegramUpdate(buildUpdate(33304, 4, 'از کارت سامان ناهار ۱۰۰ تومان شخصی'), env);
    sameEnvironmentExpenses = state.sheets.records().Transactions.filter(row => row.transaction_type === 'expense');
  });

  await withMockRuntime(state, async env => {
    const accountsBeforeFreshInvocation = state.sheets.readCount(ACCOUNTING_CORE_SHEETS.ACCOUNTS);
    await handleTelegramUpdate(buildUpdate(33401, 1, 'از سامان تاکسی ۱۰۰ تومان شخصی'), env);
    freshInvocationAccountsReads = state.sheets.readCount(ACCOUNTING_CORE_SHEETS.ACCOUNTS) - accountsBeforeFreshInvocation;
    await handleTelegramUpdate(buildUpdate(33402, 2, 'از بانک سامان دارو ۱۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(33403, 3, 'از حساب سامان نان ۱۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(33404, 4, 'از بانک‌سامان میوه ۱۰۰ تومان شخصی'), env);
    beforeUnknownTransactionCount = state.sheets.records().Transactions.length;
    await handleTelegramUpdate(buildUpdate(33405, 5, 'از کارت پارسیان خرید ۱۰۰ تومان شخصی'), env);
  });

  const records = state.sheets.records();
  return {
    samanAccounts: records.Accounts.filter(row => row.account_id === 'acc_saman_toman'),
    sameEnvironmentExpenses,
    freshEnvironmentExpenses: records.Transactions.filter(row => row.transaction_type === 'expense'),
    beforeUnknownTransactionCount,
    afterUnknownTransactionCount: records.Transactions.length,
    unknownPending: JSON.parse(await state.kv.get(`pending_${CHAT_ID}`)),
    freshInvocationAccountsReads,
    repeatedRegistrationPrompts: state.telegramMessages.filter(message =>
      message.text?.includes('حساب «سامان» را نمی‌شناسم')
    ).length - 1
  };
}

async function runInsufficientExpenseFlow() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  let pendingRaw;
  let pending;
  let beforeFunding;
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(37001, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    pendingRaw = await state.kv.get(`pending_${CHAT_ID}`);
    pending = JSON.parse(pendingRaw);
    beforeFunding = state.sheets.records();
    const fundingEvent = buildUpdate(37002, 2, 'از کارت ملت زدم به بلو');
    await handleTelegramUpdate(fundingEvent, env);
    await state.kv.put(`pending_${CHAT_ID}`, pendingRaw);
    await state.kv.put(`pending_insufficient_funds_expiry_${CHAT_ID}`, '1');
    await handleTelegramUpdate(fundingEvent, env);
  });
  return {
    pending,
    beforeFunding,
    insufficientReply: state.telegramMessages.find(message => message.text?.includes('موجودی را افزایش می‌دهی؟'))?.text || '',
    afterRetry: state.sheets.records(),
    afterRetryPending: await state.kv.get(`pending_${CHAT_ID}`)
  };
}

async function runInsufficientCancelFlow() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(38001, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(38002, 2, 'لغو'), env);
  });
  return {
    records: state.sheets.records(),
    pending: await state.kv.get(`pending_${CHAT_ID}`)
  };
}

async function runInsufficientIncomeFlow() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  let pendingRaw;
  let fundingRequestCounts;
  let retryRequestCounts;
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(39001, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    pendingRaw = await state.kv.get(`pending_${CHAT_ID}`);
    const incomeEvent = buildUpdate(39002, 2, 'درآمد داشتم ۱۰۰۰ تومان');
    const beforeFunding = snapshotRuntimeCounters(state);
    await handleTelegramUpdate(incomeEvent, env);
    fundingRequestCounts = diffRuntimeCounters(beforeFunding, snapshotRuntimeCounters(state));
    await state.kv.put(`pending_${CHAT_ID}`, pendingRaw);
    await state.kv.put(`pending_insufficient_funds_expiry_${CHAT_ID}`, '1');
    const beforeRetry = snapshotRuntimeCounters(state);
    await handleTelegramUpdate(incomeEvent, env);
    retryRequestCounts = diffRuntimeCounters(beforeRetry, snapshotRuntimeCounters(state));
  });
  return {
    records: state.sheets.records(),
    pending: await state.kv.get(`pending_${CHAT_ID}`),
    legacyBalanceWrites: state.kv.putCount('account_balances:v1'),
    idempotencyKeys: state.sheets.records().IdempotencyKeys,
    completionReply: state.telegramMessages.find(message => message.text?.includes('✅ موجودی افزایش یافت'))?.text || '',
    fundingRequestCounts,
    retryRequestCounts
  };
}

async function runInsufficientFundingReadFailureFlow() {
  const state = createRuntimeState({ accountOpeningBalances: { acc_bluebank_toman: 0 } });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(39101, 1, 'بنزین ۱۰۰۰ تومان شخصی'), env);
    state.sheets.setFailTransactionsRead(true);
    await handleTelegramUpdate(buildUpdate(39102, 2, 'درآمد داشتم ۱۰۰۰ تومان'), env);
  });
  return {
    records: state.sheets.records(),
    pending: JSON.parse(await state.kv.get(`pending_${CHAT_ID}`) || 'null'),
    trace: JSON.parse(await state.kv.get('trace:last') || '{}')
  };
}

async function runAccountDecisionFlow(decision) {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(34001, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(34002, 2, decision), env);
  });
  return {
    pending: await state.kv.get(`pending_${CHAT_ID}`),
    records: state.sheets.records(),
    lastReply: state.telegramMessages.at(-1)?.text || ''
  };
}

async function runFailedAccountOnboardingFlow() {
  const state = createRuntimeState({ omitEvidenceForAccountAppend: true });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(35001, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(35002, 2, 'بله'), env);
    await handleTelegramUpdate(buildUpdate(35003, 3, 'صفر'), env);
  });
  const pendingRaw = await state.kv.get(`pending_${CHAT_ID}`);
  return {
    records: state.sheets.records(),
    pending: pendingRaw ? JSON.parse(pendingRaw) : null,
    telegramMessages: state.telegramMessages,
    lastReply: state.telegramMessages.at(-1)?.text || ''
  };
}

// Failed account creation, then user reacts from the creation_failed stage.
async function runFailedOnboardingRecoveryFlow(recoveryText) {
  const state = createRuntimeState({ omitEvidenceForAccountAppend: true });
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(35101, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(35102, 2, 'بله'), env);
    await handleTelegramUpdate(buildUpdate(35103, 3, 'صفر'), env);
    await handleTelegramUpdate(buildUpdate(35104, 4, recoveryText), env);
  });
  const pendingRaw = await state.kv.get(`pending_${CHAT_ID}`);
  return {
    records: state.sheets.records(),
    pending: pendingRaw ? JSON.parse(pendingRaw) : null,
    lastReply: state.telegramMessages.at(-1)?.text || ''
  };
}

// While waiting for an opening balance, an unrelated financial command arrives.
async function runUnrelatedInputDuringOpeningBalanceFlow() {
  const state = createRuntimeState();
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(35201, 1, 'از کارت سامان بنزین ۱۰۰۰ تومان شخصی'), env);
    await handleTelegramUpdate(buildUpdate(35202, 2, 'بله'), env);
    await handleTelegramUpdate(buildUpdate(35203, 3, 'از کارت ملت بنزین ۲۰۰۰ تومان شخصی'), env);
  });
  const pendingRaw = await state.kv.get(`pending_${CHAT_ID}`);
  return {
    records: state.sheets.records(),
    pending: pendingRaw ? JSON.parse(pendingRaw) : null,
    lastReply: state.telegramMessages.at(-1)?.text || ''
  };
}

async function runExpiredAccountOnboardingFlow() {
  const state = createRuntimeState();
  await state.kv.put(`pending_account_registration_expiry_${CHAT_ID}`, '1');
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(36001, 1, 'صفر'), env);
  });
  return {
    records: state.sheets.records(),
    lastReply: state.telegramMessages.at(-1)?.text || ''
  };
}

async function runTelegramCase(options) {
  const { text } = options;
  const state = createRuntimeState(options);
  await withMockRuntime(state, async env => {
    await handleTelegramUpdate(buildUpdate(22001, 1, text), env);
  });
  return {
    trace: JSON.parse(await state.kv.get('trace:last') || '{}'),
    records: state.sheets.records(),
    telegramMessages: state.telegramMessages
  };
}

function assertTransactionEvidence(transaction, expected) {
  assert.ok(transaction.transaction_id, 'Transaction row should include transaction_id');
  assert.ok(transaction.correlation_id, 'Transaction row should include correlation_id');
  assert.equal(transaction.status, 'posted');
  assert.equal(transaction.account_id, expected.accountId);
  assert.equal(Number(transaction.amount), expected.amount);
  assert.equal(Number(transaction.base_currency_amount), expected.baseAmount);
}

function assertBalanceEffectsOnly(transactions, { accountId, expectedBalance }) {
  const accountIds = ['acc_bluebank_toman', 'acc_mellat_toman', 'acc_cash_toman'];
  for (const id of accountIds) {
    const balance = calculateAccountBalance({
      account_id: id,
      opening_balance_irr: 1000000
    }, transactions);
    assert.equal(
      balance,
      id === accountId ? expectedBalance : 1000000,
      `${accountId} transaction should affect ${accountId} only, checked ${id}`
    );
  }
}

function assertInternalTransferPair(transactions) {
  const out = transactions.find(row => String(row.transaction_type).toLowerCase() === 'transfer_out');
  const input = transactions.find(row => String(row.transaction_type).toLowerCase() === 'transfer_in');
  assert.ok(out, 'transfer pair should include transfer_out');
  assert.ok(input, 'transfer pair should include transfer_in');
  assert.equal(out.account_id, 'acc_bluebank_toman');
  assert.equal(input.account_id, 'acc_mellat_toman');
  assert.equal(out.status, 'posted');
  assert.equal(input.status, 'posted');
  assert.equal(Number(out.amount), 5000);
  assert.equal(Number(input.amount), 5000);
  assert.equal(Number(out.base_currency_amount), 50000);
  assert.equal(Number(input.base_currency_amount), 50000);
  assert.equal(out.correlation_id, input.correlation_id);
  const blue = calculateAccountBalance({ account_id: 'acc_bluebank_toman', opening_balance_irr: 1000000 }, transactions);
  const mellat = calculateAccountBalance({ account_id: 'acc_mellat_toman', opening_balance_irr: 1000000 }, transactions);
  assert.equal(blue, 950000);
  assert.equal(mellat, 1050000);
  assert.equal(blue + mellat, 2000000);
}

function assertNoPostedOneSidedTransfer(transactions) {
  const postedTransfers = transactions.filter(row =>
    row.status === 'posted' &&
    ['transfer_out', 'transfer_in'].includes(String(row.transaction_type || '').toLowerCase())
  );
  assert.equal(postedTransfers.length, 0, 'partial transfer write must not leave one posted transfer side');
}

async function withMockRuntime(state, callback) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = String(options.method || 'GET').toUpperCase();
    state.fetchCounters.total += 1;

    if (href.includes('oauth2.googleapis.com/token')) {
      state.fetchCounters.oauth += 1;
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
      state.fetchCounters.telegramSend += 1;
      state.telegramMessages.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: { message_id: state.telegramMessages.length } });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendChatAction')) {
      state.fetchCounters.telegramAction += 1;
      return jsonResponse({ ok: true, result: true });
    }

    if (href.includes('sheets.googleapis.com')) {
      state.fetchCounters.sheets += 1;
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
      GOOGLE_SHEET_ID: 'sheet-id-write-evidence',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKeyPem
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function createRuntimeState(options = {}) {
  return {
    kv: createMemoryKV(),
    sheets: createMockSheets(options),
    telegramMessages: [],
    fetchCounters: { total: 0, oauth: 0, sheets: 0, telegramSend: 0, telegramAction: 0 }
  };
}

function buildUpdate(updateId, messageId, text) {
  return {
    update_id: updateId,
    message: {
      message_id: messageId,
      chat: { id: CHAT_ID },
      text
    }
  };
}

function createMockSheets({ omitAppendEvidence = false, omitEvidenceForTransactionAppend = 0, omitEvidenceForAccountAppend = false, accountOpeningBalances = {}, extraAccounts = [], extraIdempotencyKeys = [], failAccountsRead = false, failTransactionsRead = false } = {}) {
  const rowsBySheet = new Map();
  const appendCountsBySheet = new Map();
  let shouldFailTransactionsRead = failTransactionsRead;
  const counters = {
    readsBySheet: new Map(),
    writesBySheet: new Map(),
    metadataReads: 0,
    batchUpdates: 0,
    headerWrites: 0
  };
  seedRecords(ACCOUNTING_CORE_SHEETS.EXCHANGE_RATES, CORE_EXCHANGE_RATES);
  seedRecords(ACCOUNTING_CORE_SHEETS.IDEMPOTENCY_KEYS, extraIdempotencyKeys);
  seedRecords(ACCOUNTING_CORE_SHEETS.ACCOUNTS, [...CORE_DEFAULT_ACCOUNTS.map(account => ({
    ...account,
    opening_balance: String(Number(accountOpeningBalances[account.account_id] ?? 1000000) / 10),
    opening_balance_irr: String(accountOpeningBalances[account.account_id] ?? 1000000)
  })), ...extraAccounts]);

  return {
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);

      if (method === 'GET' && href.includes('?fields=sheets.properties.title')) {
        counters.metadataReads += 1;
        return jsonResponse({ sheets: [] });
      }

      if (method === 'POST' && href.includes(':batchUpdate')) {
        counters.batchUpdates += 1;
        return jsonResponse({});
      }

      if (method === 'GET') {
        counters.readsBySheet.set(sheetName, Number(counters.readsBySheet.get(sheetName) || 0) + 1);
        if (sheetName === ACCOUNTING_CORE_SHEETS.ACCOUNTS && failAccountsRead) {
          return { ok: false, json: async () => ({}), text: async () => 'mock Accounts read failure' };
        }
        if (sheetName === ACCOUNTING_CORE_SHEETS.TRANSACTIONS && shouldFailTransactionsRead) {
          return { ok: false, json: async () => ({}), text: async () => 'mock Transactions read failure' };
        }
        return jsonResponse({
          values: [
            getSheetHeaders(sheetName),
            ...(rowsBySheet.get(sheetName) || [])
          ]
        });
      }

      if (method === 'PUT') {
        counters.headerWrites += href.includes('!A1:') ? 1 : 0;
        counters.writesBySheet.set(sheetName, Number(counters.writesBySheet.get(sheetName) || 0) + 1);
        const rowNumber = Number((href.match(/!A(\d+):/) || [])[1] || 0);
        if (rowNumber >= 2) {
          const values = JSON.parse(body || '{}').values || [];
          const rows = rowsBySheet.get(sheetName) || [];
          if (values[0]) rows[rowNumber - 2] = values[0];
          rowsBySheet.set(sheetName, rows);
        }
        return jsonResponse({});
      }

      if (method === 'POST' && href.includes(':append')) {
        counters.writesBySheet.set(sheetName, Number(counters.writesBySheet.get(sheetName) || 0) + 1);
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        const appendCount = Number(appendCountsBySheet.get(sheetName) || 0) + 1;
        appendCountsBySheet.set(sheetName, appendCount);
        const omitEvidence = omitAppendEvidence ||
          (sheetName === ACCOUNTING_CORE_SHEETS.ACCOUNTS && omitEvidenceForAccountAppend) ||
          (sheetName === ACCOUNTING_CORE_SHEETS.TRANSACTIONS && appendCount === Number(omitEvidenceForTransactionAppend || 0));
        return jsonResponse(omitEvidence ? {} : {
          updates: {
            updatedRange: `${sheetName}!A${rows.length + 1}:ZZ${rows.length + 1}`
          }
        });
      }

      return jsonResponse({});
    },
    records() {
      return {
        Transactions: recordsFor(ACCOUNTING_CORE_SHEETS.TRANSACTIONS),
        Accounts: recordsFor(ACCOUNTING_CORE_SHEETS.ACCOUNTS),
        IdempotencyKeys: recordsFor(ACCOUNTING_CORE_SHEETS.IDEMPOTENCY_KEYS),
        WorkflowState: recordsFor(ACCOUNTING_CORE_SHEETS.WORKFLOW_STATE),
        AccountingEntries: recordsFor('AccountingEntries')
      };
    },
    readCount(sheetName) {
      return Number(counters.readsBySheet.get(sheetName) || 0);
    },
    writeCount(sheetName) {
      return Number(counters.writesBySheet.get(sheetName) || 0);
    },
    appendCount(sheetName) {
      return Number(appendCountsBySheet.get(sheetName) || 0);
    },
    setFailTransactionsRead(value) {
      shouldFailTransactionsRead = Boolean(value);
    },
    counters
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

function sheetNameFromUrl(href) {
  const match = href.match(/\/values\/([^!?]+)!/);
  return match ? decodeURIComponent(match[1]) : '';
}

function jsonResponse(value) {
  return {
    ok: true,
    json: async () => value,
    text: async () => JSON.stringify(value)
  };
}

async function telegramEventTestKey(sourceEventId, operationStep) {
  const raw = `telegram_event_v1:${sourceEventId}:request`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return `telegram_event_v1_${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}:${operationStep}`;
}

function snapshotRuntimeCounters(state) {
  const sheetNames = Object.values(ACCOUNTING_CORE_SHEETS);
  return {
    fetch: { ...state.fetchCounters },
    kv: { ...state.kv.counters },
    reads: Object.fromEntries(sheetNames.map(name => [name, state.sheets.readCount(name)])),
    writes: Object.fromEntries(sheetNames.map(name => [name, state.sheets.writeCount(name)])),
    appends: Object.fromEntries(sheetNames.map(name => [name, state.sheets.appendCount(name)]))
  };
}

function diffRuntimeCounters(before, after) {
  const subtractMap = (left, right) => Object.fromEntries(
    Object.keys(right).map(key => [key, Number(right[key] || 0) - Number(left[key] || 0)])
  );
  return {
    fetch: subtractMap(before.fetch, after.fetch),
    kv: {
      get: after.kv.get - before.kv.get,
      put: after.kv.put - before.kv.put,
      delete: after.kv.delete - before.kv.delete
    },
    reads: subtractMap(before.reads, after.reads),
    writes: subtractMap(before.writes, after.writes),
    appends: subtractMap(before.appends, after.appends)
  };
}

function createMemoryKV() {
  const map = new Map();
  const counters = { get: 0, put: 0, delete: 0, putKeys: [] };
  return {
    counters,
    putCount(key) {
      return counters.putKeys.filter(candidate => candidate === key).length;
    },
    async get(key) {
      counters.get += 1;
      return map.has(key) ? map.get(key) : null;
    },
    async put(key, value) {
      counters.put += 1;
      counters.putKeys.push(key);
      map.set(key, value);
    },
    async delete(key) {
      counters.delete += 1;
      map.delete(key);
    }
  };
}
