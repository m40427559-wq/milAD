import { normalizeToRial, parseAmount, validateParsedItem } from './ruleParser.js';

export const STAGES = Object.freeze({
  WAITING_FUNDING_CONFIRMATION: 'WAITING_FUNDING_CONFIRMATION',
  WAITING_FUNDING_METHOD: 'WAITING_FUNDING_METHOD',
  WAITING_FUNDING_SOURCE: 'WAITING_FUNDING_SOURCE',
  WAITING_FUNDING_AMOUNT: 'WAITING_FUNDING_AMOUNT',
  WAITING_FUNDING_DETAILS: 'WAITING_FUNDING_DETAILS',
  READY_TO_APPLY: 'READY_TO_APPLY',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  FAILED: 'FAILED'
});

// Account-selection callback contract (used while choosing a transfer source).
// Tokens are short, deterministic, and looked up against the page stored in
// workflow state — stale tokens simply miss and fail safe.
export const ACCOUNT_SELECT = Object.freeze({
  PREFIX: 'acctsel:v1',
  ADD: 'acctsel:v1:add',
  NEXT: 'acctsel:v1:next',
  PREV: 'acctsel:v1:prev',
  CANCEL: 'acctsel:v1:cancel'
});

export const SOURCE_PAGE_SIZE = 6;

export const FUNDING_METHODS = Object.freeze({
  INCOME: 'income',
  TRANSFER: 'transfer',
  BORROW: 'borrow',
  ASSET_SALE: 'asset_sale'
});

export const CALLBACKS = Object.freeze({
  YES: 'fund:v1:yes',
  NO: 'fund:v1:no',
  INCOME: 'fund:v1:income',
  TRANSFER: 'fund:v1:transfer',
  BORROW: 'fund:v1:borrow',
  ASSET_SALE: 'fund:v1:asset_sale'
});

const KIND = 'insufficient_funds';
const VERSION = 'funding:v1';
const ADD_ACCOUNT_PROMPT = '\u0646\u0627\u0645 \u062d\u0633\u0627\u0628 \u062c\u062f\u06cc\u062f \u0631\u0627 \u0628\u0641\u0631\u0633\u062a \u062a\u0627 \u0627\u0636\u0627\u0641\u0647 \u0634\u0648\u062f\u060c \u06cc\u0627 \u00ab\u0644\u063a\u0648\u00bb \u0628\u0632\u0646.';

export function createFundingWorkflow({ pendingRepository, accounting = {}, now = () => new Date().toISOString() } = {}) {
  if (!pendingRepository) throw new Error('Funding Workflow requires a Pending State Repository');

  return {
    async start(details = {}, context = {}) {
      const identity = requireWorkflowIdentity(context.identity || context.requestIdentity || details);
      const state = normalizeStartState(details, identity, now());
      await saveState(state);
      return handledResult({
        status: 'waiting_confirmation',
        state,
        presentation: firstPresentation(state)
      });
    },

    async handleCallback(callbackData, context = {}) {
      const identity = requireWorkflowIdentity(context.identity || context.requestIdentity || {});
      const state = await loadActiveState(identity);
      if (!state) return handledResult(await staleOrExpiredPresentation(identity));

      if (String(callbackData).startsWith(`${ACCOUNT_SELECT.PREFIX}:`)) {
        return handledResult(await handleSourceSelectionCallback(state, callbackData, identity));
      }
      if (!isValidFundingCallback(callbackData)) return handledResult(invalidTransition(state));

      if (callbackData === CALLBACKS.NO) return handledResult(await cancelState(state));
      if (callbackData === CALLBACKS.YES) {
        if (state.stage !== STAGES.WAITING_FUNDING_CONFIRMATION) return handledResult(invalidTransition(state));
        return handledResult(await moveToMethodSelection(state));
      }

      if (state.stage !== STAGES.WAITING_FUNDING_METHOD) return handledResult(invalidTransition(state));
      return handledResult(await selectMethod(state, methodForCallback(callbackData)));
    },

    // Re-enter transfer source selection (page 0) after a nested Add-Account
    // return. Rebuilds the keyboard from refreshed runtime accounts; never posts.
    async refreshSourceSelection(context = {}) {
      const identity = requireWorkflowIdentity(context.identity || context.requestIdentity || {});
      const state = await loadActiveState(identity);
      if (!state) return handledResult(await staleOrExpiredPresentation(identity));
      if (state.method !== FUNDING_METHODS.TRANSFER) return handledResult(invalidTransition(state));
      return handledResult(await moveToTransferSourceSelection(state, { page: 0 }));
    },

    async handleText(text, context = {}) {
      const identity = requireWorkflowIdentity(context.identity || context.requestIdentity || {});
      const state = await loadActiveState(identity);
      if (!state) return handledResult(await staleOrExpiredPresentation(identity));
      const value = String(text || '').trim();
      if (!value) return handledResult(invalidTransition(state));
      if (isNegative(value)) return handledResult(await cancelState(state));

      if (state.stage === STAGES.WAITING_FUNDING_CONFIRMATION) {
        if (isAffirmative(value)) return handledResult(await moveToMethodSelection(state));
        const legacy = legacyFundingIntent(value);
        if (legacy) return handledResult(await handleLegacyFundingText(state, legacy, value, identity));
        return handledResult(invalidTransition(state));
      }

      if (state.stage === STAGES.WAITING_FUNDING_METHOD) {
        const legacy = legacyFundingIntent(value);
        if (!legacy) return handledResult(invalidTransition(state));
        return handledResult(await handleLegacyFundingText(state, legacy, value, identity));
      }

      // Free-text source name remains a backward-compatible fallback for the buttons.
      if (state.stage === STAGES.WAITING_FUNDING_SOURCE) {
        return handledResult(await selectTransferSource(state, value, identity, { byId: false }));
      }

      if (state.stage === STAGES.WAITING_FUNDING_AMOUNT) {
        const amountIrr = parseFundingAmount(value, null);
        if (!amountIrr) return handledResult(invalidAmount(state));
        const next = {
          ...state,
          funded_amount_irr: amountIrr,
          funded_amount_toman: Math.round(amountIrr / 10),
          amount_text: value,
          updated_at: now()
        };
        if (next.method === FUNDING_METHODS.INCOME) return handledResult(await applyIncomeFunding(next, value, identity));
        if (next.method === FUNDING_METHODS.TRANSFER) {
          // Source was already chosen; validate amount + source balance, then post.
          return handledResult(await applyTransferFunding(next, next.selected_source_id, identity, null, { byId: true }));
        }
        if (next.method === FUNDING_METHODS.BORROW || next.method === FUNDING_METHODS.ASSET_SALE) {
          const waitingDetails = { ...next, stage: STAGES.WAITING_FUNDING_DETAILS };
          await saveState(waitingDetails);
          return handledResult({
            status: 'waiting_details',
            state: waitingDetails,
            presentation: { text: detailPrompt(next.method) }
          });
        }
      }

      if (state.stage === STAGES.WAITING_FUNDING_DETAILS) {
        if (state.method === FUNDING_METHODS.TRANSFER) return handledResult(await applyTransferFunding(state, value, identity));
        if (state.method === FUNDING_METHODS.BORROW || state.method === FUNDING_METHODS.ASSET_SALE) {
          const preserved = {
            ...state,
            funding_detail: value,
            unsupported_operation: state.method,
            updated_at: now()
          };
          await saveState(preserved);
          return handledResult(unsupportedOperation(preserved));
        }
      }

      if (state.stage === STAGES.READY_TO_APPLY || state.stage === STAGES.FAILED) {
        return handledResult(await resumeReadyState(state, value, identity));
      }

      return handledResult(invalidTransition(state));
    }
  };

  async function handleLegacyFundingText(state, legacy, text, identity) {
    if (legacy.method === FUNDING_METHODS.TRANSFER && legacy.transferParts) {
      const amountIrr = parseFundingAmount(text, state.shortage_amount);
      const next = {
        ...state,
        method: FUNDING_METHODS.TRANSFER,
        funded_amount_irr: amountIrr,
        funded_amount_toman: Math.round(amountIrr / 10),
        amount_text: text,
        stage: STAGES.WAITING_FUNDING_DETAILS,
        updated_at: now()
      };
      return applyTransferFunding(next, legacy.transferParts.source, identity, legacy.transferParts);
    }

    if (legacy.method === FUNDING_METHODS.INCOME) {
      const amountIrr = parseFundingAmount(text, state.shortage_amount);
      const next = {
        ...state,
        method: FUNDING_METHODS.INCOME,
        funded_amount_irr: amountIrr,
        funded_amount_toman: Math.round(amountIrr / 10),
        amount_text: text,
        updated_at: now()
      };
      return applyIncomeFunding(next, text, identity);
    }

    const amountIrr = parseFundingAmount(text, null);
    const next = {
      ...state,
      method: legacy.method,
      stage: amountIrr ? STAGES.WAITING_FUNDING_DETAILS : STAGES.WAITING_FUNDING_AMOUNT,
      funded_amount_irr: amountIrr || state.funded_amount_irr || 0,
      funded_amount_toman: amountIrr ? Math.round(amountIrr / 10) : state.funded_amount_toman || 0,
      updated_at: now()
    };
    await saveState(next);
    return {
      status: amountIrr ? 'waiting_details' : 'waiting_amount',
      state: next,
      presentation: { text: amountIrr ? detailPrompt(legacy.method) : '\u0686\u0642\u062f\u0631 \u0648\u0627\u0631\u06cc\u0632 \u0634\u062f\u061f' }
    };
  }

  async function selectMethod(state, method) {
    if (!method) return invalidTransition(state);
    // Internal transfer collects the source account BEFORE the amount.
    if (method === FUNDING_METHODS.TRANSFER) {
      return moveToTransferSourceSelection({ ...state, method });
    }
    const next = {
      ...state,
      method,
      stage: STAGES.WAITING_FUNDING_AMOUNT,
      updated_at: now()
    };
    await saveState(next);
    return {
      status: 'waiting_amount',
      state: next,
      presentation: { text: '\u0686\u0642\u062f\u0631 \u0648\u0627\u0631\u06cc\u0632 \u0634\u062f\u061f' }
    };
  }

  // \u2500\u2500 Transfer source selection (buttons, pagination, free-text fallback) \u2500\u2500
  async function moveToTransferSourceSelection(state, { page = 0, errorText = '' } = {}) {
    const listing = await listSelectableSourceAccounts(state, page);
    const options = {};
    for (const account of listing.accounts) {
      options[accountCallbackToken(account.account_id)] = account.account_id;
    }
    const next = {
      ...state,
      method: FUNDING_METHODS.TRANSFER,
      stage: STAGES.WAITING_FUNDING_SOURCE,
      source_page: listing.page,
      source_options: options,
      selected_source_id: '',
      selected_source_name: '',
      updated_at: now()
    };
    await saveState(next);
    return {
      status: listing.total > 0 ? 'waiting_source' : 'no_source_accounts',
      state: next,
      presentation: sourceSelectionPresentation(next, listing, errorText)
    };
  }

  async function listSelectableSourceAccounts(state, page) {
    if (typeof accounting.listSelectableAccounts !== 'function') {
      return { accounts: [], page: 0, totalPages: 1, total: 0, hasPrev: false, hasNext: false };
    }
    return accounting.listSelectableAccounts({
      excludeAccountId: state.account_id,
      page,
      pageSize: SOURCE_PAGE_SIZE
    });
  }

  async function handleSourceSelectionCallback(state, callbackData, identity) {
    if (state.stage !== STAGES.WAITING_FUNDING_SOURCE) return staleSelection(state);
    if (callbackData === ACCOUNT_SELECT.CANCEL) return cancelState(state);
    if (callbackData === ACCOUNT_SELECT.ADD) return requestAddAccount(state);
    if (callbackData === ACCOUNT_SELECT.NEXT) {
      return moveToTransferSourceSelection(state, { page: Number(state.source_page || 0) + 1 });
    }
    if (callbackData === ACCOUNT_SELECT.PREV) {
      return moveToTransferSourceSelection(state, { page: Math.max(0, Number(state.source_page || 0) - 1) });
    }
    const token = callbackData.slice(`${ACCOUNT_SELECT.PREFIX}:`.length);
    const accountId = (state.source_options || {})[token];
    if (!accountId) return staleSelection(state);
    return selectTransferSource(state, accountId, identity, { byId: true });
  }

  async function requestAddAccount(state) {
    const next = { ...state, updated_at: now() };
    await saveState(next);
    // The Telegram layer owns Account Onboarding; it bridges to the existing
    // owner and returns here via the funding_source_selection contract.
    return {
      status: 'add_account_requested',
      state: next,
      returnContract: {
        return_to: 'funding_source_selection',
        destination_account_id: state.account_id,
        chat_id: state.chat_id
      },
      presentation: { text: ADD_ACCOUNT_PROMPT }
    };
  }

  async function selectTransferSource(state, sourceRef, identity, { byId = false } = {}) {
    if (typeof accounting.resolveAccount !== 'function') throw new Error('Funding source account resolver is unavailable');
    const source = await accounting.resolveAccount(sourceRef, { state, role: 'source', byId });
    if (!source) return retryTransferSourceInput(state, { reason: 'unknown_source', sourceText: String(sourceRef) });
    if (isInactiveAccount(source)) return retryTransferSourceInput(state, { reason: 'inactive_source', source, sourceText: source.account_name });
    const destination = await accounting.resolveAccount(state.account_id, { state, role: 'destination', byId: true });
    if (!destination || destination.account_id !== state.account_id) {
      return retryTransferSourceInput(state, { reason: 'destination_mismatch', source, destination });
    }
    if (source.account_id === destination.account_id) {
      return retryTransferSourceInput(state, { reason: 'same_account', source, destination });
    }
    const next = {
      ...state,
      stage: STAGES.WAITING_FUNDING_AMOUNT,
      selected_source_id: source.account_id,
      selected_source_name: source.account_name || source.account_id,
      destination_name: destination.account_name || state.account_name || state.account_id,
      updated_at: now()
    };
    await saveState(next);
    return {
      status: 'waiting_amount',
      state: next,
      presentation: { text: transferAmountPrompt(next) }
    };
  }

  async function moveToMethodSelection(state) {
    const next = {
      ...state,
      stage: STAGES.WAITING_FUNDING_METHOD,
      updated_at: now()
    };
    await saveState(next);
    return {
      status: 'waiting_method',
      state: next,
      presentation: methodPresentation()
    };
  }

  async function cancelState(state) {
    const cancelled = {
      ...state,
      stage: STAGES.CANCELLED,
      completed_at: now()
    };
    await saveState(cancelled);
    await clearState(cancelled);
    return {
      status: 'cancelled',
      state: cancelled,
      presentation: { text: '\u0647\u0632\u06cc\u0646\u0647 \u0644\u063a\u0648 \u0634\u062f \u0648 \u0686\u06cc\u0632\u06cc \u062b\u0628\u062a \u0646\u0634\u062f.' }
    };
  }

  async function applyIncomeFunding(state, text, identity) {
    return completeWithFunding(state, text, identity, async readyState => {
      if (readyState.funding_applied) return readyState.funding_result || {};
      if (typeof accounting.postIncomeFunding !== 'function') throw new Error('Income funding operation is unavailable');
      return accounting.postIncomeFunding({
        state: readyState,
        amountIrr: Number(readyState.funded_amount_irr || 0),
        text,
        identity,
        operationStep: 'funding_income'
      });
    });
  }

  async function applyTransferFunding(state, sourceRef, identity, transferParts = null, { byId = false } = {}) {
    if (state.funding_applied) {
      return completeWithFunding(state, String(sourceRef || ''), identity, async readyState => readyState.funding_result || {});
    }
    const validation = await validateTransferFundingInput(state, sourceRef, transferParts, { byId });
    if (!validation.ok) return retryTransferSourceInput(state, validation);

    return completeWithFunding(state, String(sourceRef || ''), identity, async readyState => {
      if (readyState.funding_applied) return readyState.funding_result || {};
      if (typeof accounting.postInternalTransfer !== 'function') throw new Error('Internal transfer funding operation is unavailable');
      return accounting.postInternalTransfer({
        state: readyState,
        amountIrr: Number(readyState.funded_amount_irr || 0),
        sourceAccount: validation.source,
        destinationAccount: validation.destination,
        text: String(sourceRef || ''),
        identity,
        operationStep: 'funding_transfer'
      });
    });
  }

  async function validateTransferFundingInput(state, sourceRef, transferParts = null, { byId = false } = {}) {
    if (typeof accounting.resolveAccount !== 'function') throw new Error('Funding source account resolver is unavailable');
    const sourceQuery = byId ? String(sourceRef || '') : String(transferParts?.source || sourceRef || '').trim();
    const source = await accounting.resolveAccount(sourceQuery, { state, role: 'source', byId });
    if (!source) return { ok: false, reason: 'unknown_source', sourceText: sourceQuery };
    if (isInactiveAccount(source)) return { ok: false, reason: 'inactive_source', source, sourceText: source.account_name || sourceQuery };

    const destination = await accounting.resolveAccount(transferParts?.destination || state.account_id, { state, role: 'destination', byId: true });
    if (!destination || destination.account_id !== state.account_id) {
      return { ok: false, reason: 'destination_mismatch', source, destination, sourceText: sourceQuery };
    }
    if (source.account_id === destination.account_id) {
      return { ok: false, reason: 'same_account', source, destination, sourceText: source.account_name || sourceQuery };
    }
    if (Number(source.balance_irr || 0) < Number(state.funded_amount_irr || 0)) {
      return { ok: false, reason: 'source_insufficient', source, destination, sourceText: source.account_name || sourceQuery };
    }
    return { ok: true, source, destination };
  }

  // Any invalid source choice returns to the source-selection buttons with a
  // specific, actionable error — never a generic stage-mismatch message.
  async function retryTransferSourceInput(state, validation) {
    const base = {
      ...state,
      method: FUNDING_METHODS.TRANSFER,
      selected_source_id: '',
      selected_source_name: '',
      last_error: validation.reason || 'invalid_transfer_source'
    };
    return moveToTransferSourceSelection(base, {
      page: Number(state.source_page || 0),
      errorText: transferRetryPresentation(validation)
    });
  }

  async function resumeReadyState(state, text, identity) {
    if (state.method === FUNDING_METHODS.INCOME) return applyIncomeFunding(state, text, identity);
    if (state.method === FUNDING_METHODS.TRANSFER) return applyTransferFunding(state, text, identity);
    return invalidTransition(state);
  }

  async function completeWithFunding(state, text, identity, fundingOperation) {
    let readyState = {
      ...state,
      stage: STAGES.READY_TO_APPLY,
      updated_at: now()
    };
    await saveState(readyState);
    try {
      if (!readyState.funding_applied) {
        if (typeof accounting.preflightFunding === 'function') {
          await accounting.preflightFunding({ state: readyState, identity });
        }
        const fundingResult = await fundingOperation(readyState);
        readyState = {
          ...readyState,
          funding_applied: true,
          funding_result: serializableFundingResult(fundingResult),
          updated_at: now()
        };
        await saveState(readyState);
      }
      if (typeof accounting.postResumedExpense !== 'function') throw new Error('Resumed expense operation is unavailable');
      const expenseResult = await accounting.postResumedExpense({
        state: readyState,
        item: readyState.parsed_expense_item || readyState.item,
        text,
        identity,
        operationStep: 'resume_expense'
      });
      const finalBalance = typeof accounting.getFinalBalance === 'function'
        ? await accounting.getFinalBalance({ state: readyState, identity })
        : { balance_irr: '' };
      const completed = {
        ...readyState,
        stage: STAGES.COMPLETED,
        expense_result: serializableFundingResult(expenseResult),
        final_balance_irr: finalBalance?.balance_irr ?? '',
        completed_at: now()
      };
      await saveState(completed);
      await clearState(completed);
      return {
        status: 'completed',
        state: completed,
        fundingResult: readyState.funding_result,
        expenseResult,
        presentation: successPresentation(completed)
      };
    } catch (err) {
      const failed = {
        ...readyState,
        stage: STAGES.FAILED,
        last_error: err?.message || String(err),
        updated_at: now()
      };
      await saveState(failed);
      return {
        status: 'failed',
        state: failed,
        error: err,
        presentation: {
          text: '\u062a\u0623\u0645\u06cc\u0646 \u0645\u0648\u062c\u0648\u062f\u06cc \u06cc\u0627 \u062b\u0628\u062a \u0647\u0632\u06cc\u0646\u0647 \u06a9\u0627\u0645\u0644 \u0646\u0634\u062f. \u0647\u0632\u06cc\u0646\u0647 \u0627\u0635\u0644\u06cc \u062b\u0628\u062a \u0646\u0634\u062f\u061b \u0648\u0636\u0639\u06cc\u062a \u0628\u0631\u0627\u06cc \u062a\u0644\u0627\u0634 \u062f\u0648\u0628\u0627\u0631\u0647 \u0628\u0627\u0642\u06cc \u0645\u0627\u0646\u062f.'
        }
      };
    }
  }

  async function loadActiveState(identity) {
    const state = await pendingRepository.get(identity);
    if (!state || state.kind !== KIND) return null;
    if (String(state.chat_id || '') !== String(identity.chat_id || '')) return null;
    return state;
  }

  async function staleOrExpiredPresentation(identity) {
    const expired = typeof pendingRepository.consumeExpiredFunding === 'function'
      ? await pendingRepository.consumeExpiredFunding(identity)
      : false;
    return {
      status: expired ? 'expired' : 'stale',
      state: expired ? { stage: STAGES.EXPIRED } : null,
      presentation: {
        text: expired
          ? '\u0645\u0647\u0644\u062a \u062a\u0623\u0645\u06cc\u0646 \u0645\u0648\u062c\u0648\u062f\u06cc \u062a\u0645\u0627\u0645 \u0634\u062f. \u0644\u0637\u0641\u0627\u064b \u062a\u0631\u0627\u06a9\u0646\u0634 \u0627\u0635\u0644\u06cc \u0631\u0627 \u062f\u0648\u0628\u0627\u0631\u0647 \u0628\u0641\u0631\u0633\u062a.'
          : '\u062c\u0631\u06cc\u0627\u0646 \u062a\u0623\u0645\u06cc\u0646 \u0645\u0648\u062c\u0648\u062f\u06cc \u0641\u0639\u0627\u0644\u06cc \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f. \u0647\u06cc\u0686 \u0686\u06cc\u0632\u06cc \u062b\u0628\u062a \u0646\u0634\u062f.'
      }
    };
  }

  function invalidTransition(state) {
    return {
      status: 'invalid_transition',
      state,
      presentation: {
        text: '\u0627\u06cc\u0646 \u0645\u0631\u062d\u0644\u0647 \u0628\u0627 \u0648\u0636\u0639\u06cc\u062a \u0641\u0639\u0644\u06cc \u062a\u0623\u0645\u06cc\u0646 \u0645\u0648\u062c\u0648\u062f\u06cc \u0633\u0627\u0632\u06af\u0627\u0631 \u0646\u06cc\u0633\u062a. \u0686\u06cc\u0632\u06cc \u062b\u0628\u062a \u0646\u0634\u062f.'
      }
    };
  }

  function invalidAmount(state) {
    return {
      status: 'invalid_amount',
      state,
      presentation: {
        text: '\u0645\u0628\u0644\u063a \u0645\u0639\u062a\u0628\u0631 \u0646\u06cc\u0633\u062a.\n\u0645\u062b\u0644\u0627\u064b \u0628\u0646\u0648\u06cc\u0633: \u06f5\u066c\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646'
      }
    };
  }

  // A button press that no longer matches the current page/stage. Re-render the
  // live source buttons when we are still selecting, otherwise one concise note.
  async function staleSelection(state) {
    if (state.stage === STAGES.WAITING_FUNDING_SOURCE) {
      return moveToTransferSourceSelection(state, {
        page: Number(state.source_page || 0),
        errorText: '\u0627\u06cc\u0646 \u0627\u0646\u062a\u062e\u0627\u0628 \u062f\u06cc\u06af\u0631 \u0645\u0639\u062a\u0628\u0631 \u0646\u06cc\u0633\u062a.\n\u0644\u0637\u0641\u0627\u064b \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0632 \u062f\u06a9\u0645\u0647\u200c\u0647\u0627\u06cc \u062c\u062f\u06cc\u062f \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646.'
      });
    }
    return {
      status: 'stale_selection',
      state,
      presentation: { text: '\u0627\u06cc\u0646 \u0627\u0646\u062a\u062e\u0627\u0628 \u062f\u06cc\u06af\u0631 \u0645\u0639\u062a\u0628\u0631 \u0646\u06cc\u0633\u062a.\n\u0644\u0637\u0641\u0627\u064b \u062f\u0648\u0628\u0627\u0631\u0647 \u0627\u0632 \u062f\u06a9\u0645\u0647\u200c\u0647\u0627\u06cc \u062c\u062f\u06cc\u062f \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646.' }
    };
  }

  function unsupportedOperation(state) {
    return {
      status: 'unsupported_operation',
      state,
      presentation: {
        text: '\u0627\u06cc\u0646 \u0631\u0648\u0634 \u062a\u0623\u0645\u06cc\u0646 \u0647\u0646\u0648\u0632 \u062f\u0631 \u0645\u062f\u0644 \u062d\u0633\u0627\u0628\u062f\u0627\u0631\u06cc \u067e\u0634\u062a\u06cc\u0628\u0627\u0646\u06cc \u0646\u0634\u062f\u0647 \u0627\u0633\u062a. \u0647\u06cc\u0686 \u062a\u0631\u0627\u06a9\u0646\u0634\u06cc \u062b\u0628\u062a \u0646\u0634\u062f\u061b \u0648\u0636\u0639\u06cc\u062a \u062a\u0623\u0645\u06cc\u0646 \u0645\u0648\u062c\u0648\u062f\u06cc \u0628\u0631\u0627\u06cc \u0627\u0635\u0644\u0627\u062d \u0628\u0627\u0642\u06cc \u0645\u0627\u0646\u062f.'
      }
    };
  }

  async function saveState(state) {
    return pendingRepository.save(state, state);
  }

  async function clearState(state) {
    return pendingRepository.clear(state);
  }
}

function handledResult(result = {}) {
  return { handled: true, ...result };
}

function transferRetryPresentation(validation = {}) {
  const label = String(validation.sourceText || validation.source?.account_name || validation.source?.account_id || '\u0627\u06cc\u0646 \u062d\u0633\u0627\u0628').trim();
  if (validation.reason === 'unknown_source') {
    return `\u062d\u0633\u0627\u0628 \u00ab${label}\u00bb \u067e\u06cc\u062f\u0627 \u0646\u0634\u062f.\n\u0627\u0632 \u062f\u06a9\u0645\u0647\u200c\u0647\u0627 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646 \u06cc\u0627 \u0646\u0627\u0645 \u062d\u0633\u0627\u0628 \u0631\u0627 \u062f\u0648\u0628\u0627\u0631\u0647 \u0628\u0641\u0631\u0633\u062a.`;
  }
  if (validation.reason === 'same_account') {
    return '\u062d\u0633\u0627\u0628 \u0645\u0628\u062f\u0623 \u0648 \u0645\u0642\u0635\u062f \u0646\u0645\u06cc\u200c\u062a\u0648\u0627\u0646\u0646\u062f \u06cc\u06a9\u06cc \u0628\u0627\u0634\u0646\u062f.\n\u06cc\u06a9 \u062d\u0633\u0627\u0628 \u062f\u06cc\u06af\u0631 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646.';
  }
  if (validation.reason === 'inactive_source') {
    return `\u062d\u0633\u0627\u0628 \u00ab${label}\u00bb \u0641\u0639\u0627\u0644 \u0646\u06cc\u0633\u062a.\n\u06cc\u06a9 \u062d\u0633\u0627\u0628 \u062f\u06cc\u06af\u0631 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646.`;
  }
  if (validation.reason === 'source_insufficient') {
    return `\u0645\u0648\u062c\u0648\u062f\u06cc \u00ab${label}\u00bb \u0628\u0631\u0627\u06cc \u0627\u06cc\u0646 \u0627\u0646\u062a\u0642\u0627\u0644 \u06a9\u0627\u0641\u06cc \u0646\u06cc\u0633\u062a.\n\u062d\u0633\u0627\u0628 \u062f\u06cc\u06af\u0631\u06cc \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646 \u06cc\u0627 \u0645\u0628\u0644\u063a \u0631\u0627 \u062a\u063a\u06cc\u06cc\u0631 \u0628\u062f\u0647.`;
  }
  if (validation.reason === 'destination_mismatch') {
    return '\u062d\u0633\u0627\u0628 \u0645\u0642\u0635\u062f \u062a\u063a\u06cc\u06cc\u0631 \u06a9\u0631\u062f\u0647 \u0627\u0633\u062a.\n\u06cc\u06a9 \u062d\u0633\u0627\u0628 \u0645\u0628\u062f\u0623 \u062f\u06cc\u06af\u0631 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646.';
  }
  return '\u06cc\u06a9 \u062d\u0633\u0627\u0628 \u0645\u0628\u062f\u0623 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646.';
}

// Build the source-account keyboard from runtime accounts (two per row), with
// pagination, add-account and cancel controls. Names are display-only; callback
// data carries a short deterministic token, never the account name or balance.
export function sourceSelectionPresentation(state = {}, listing = {}, errorText = '') {
  const destinationLabel = state.account_name || state.account_id || '';
  const accounts = Array.isArray(listing.accounts) ? listing.accounts : [];

  if (!accounts.length && Number(listing.total || 0) === 0) {
    const lines = [];
    if (errorText) lines.push(errorText, '');
    lines.push('\u062d\u0633\u0627\u0628 \u062f\u06cc\u06af\u0631\u06cc \u0628\u0631\u0627\u06cc \u0627\u0646\u062a\u0642\u0627\u0644 \u0645\u0648\u062c\u0648\u062f \u0646\u06cc\u0633\u062a.', '', '\u06cc\u06a9 \u062d\u0633\u0627\u0628 \u0627\u0636\u0627\u0641\u0647 \u06a9\u0646 \u06cc\u0627 \u00ab\u0644\u063a\u0648\u00bb \u0628\u0632\u0646.');
    return {
      text: lines.join('\n'),
      replyMarkup: {
        inline_keyboard: [[
          { text: '\u2795 \u0627\u0641\u0632\u0648\u062f\u0646 \u062d\u0633\u0627\u0628', callback_data: ACCOUNT_SELECT.ADD },
          { text: '\u0644\u063a\u0648', callback_data: ACCOUNT_SELECT.CANCEL }
        ]]
      }
    };
  }

  const rows = [];
  for (let i = 0; i < accounts.length; i += 2) {
    rows.push(accounts.slice(i, i + 2).map(account => ({
      text: account.account_name || account.account_id,
      callback_data: `${ACCOUNT_SELECT.PREFIX}:${accountCallbackToken(account.account_id)}`
    })));
  }
  const nav = [];
  if (listing.hasPrev) nav.push({ text: '\u0642\u0628\u0644\u06cc', callback_data: ACCOUNT_SELECT.PREV });
  if (listing.hasNext) nav.push({ text: '\u0628\u0639\u062f\u06cc', callback_data: ACCOUNT_SELECT.NEXT });
  if (nav.length) rows.push(nav);
  rows.push([{ text: '\u2795 \u0627\u0641\u0632\u0648\u062f\u0646 \u062d\u0633\u0627\u0628', callback_data: ACCOUNT_SELECT.ADD }]);
  rows.push([{ text: '\u0644\u063a\u0648', callback_data: ACCOUNT_SELECT.CANCEL }]);

  const prompt = `\u0627\u0632 \u06a9\u062f\u0627\u0645 \u062d\u0633\u0627\u0628 \u0628\u0647 \u00ab${destinationLabel}\u00bb \u0645\u0646\u062a\u0642\u0644 \u06a9\u0631\u062f\u06cc\u061f`;
  return {
    text: errorText ? `${errorText}\n\n${prompt}` : prompt,
    replyMarkup: { inline_keyboard: rows }
  };
}

function transferAmountPrompt(state = {}) {
  const source = state.selected_source_name || state.selected_source_id || '';
  const destination = state.destination_name || state.account_name || state.account_id || '';
  return `\u0686\u0642\u062f\u0631 \u0627\u0632 \u00ab${source}\u00bb \u0628\u0647 \u00ab${destination}\u00bb \u0645\u0646\u062a\u0642\u0644 \u0634\u062f\u061f`;
}

// Short, deterministic, Telegram-safe token derived from the account id.
export function accountCallbackToken(accountId) {
  let hash = 2166136261 >>> 0;
  for (const ch of String(accountId || '')) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(36).padStart(7, '0').slice(0, 7);
}

function isInactiveAccount(snapshot = {}) {
  const flag = snapshot.account?.is_active ?? snapshot.is_active ?? '';
  return ['false', '0', 'inactive', 'no'].includes(String(flag).trim().toLowerCase());
}

function normalizeStartState(details, identity, timestamp) {
  return {
    ...details,
    kind: KIND,
    version: VERSION,
    stage: STAGES.WAITING_FUNDING_CONFIRMATION,
    raw_text: details.raw_text || details.item?.raw_text || '',
    parsed_expense_item: details.parsed_expense_item || details.item || null,
    account_id: String(details.account_id || details.item?.account_id || '').trim(),
    account_name: details.account_name || details.item?.account_name || details.account_id || '',
    current_balance: Number(details.current_balance || 0),
    expense_amount: Number(details.expense_amount || details.item?.amount_rial || 0),
    shortage_amount: Number(details.shortage_amount || 0),
    parser_used: details.parser_used || details.item?.parser_used || 'rules',
    chat_id: String(details.chat_id || identity.chat_id || ''),
    telegram_user_id: String(identity.telegram_user_id || details.telegram_user_id || ''),
    business_id: String(identity.business_id || details.business_id || ''),
    source_event_id: String(identity.source_event_id || ''),
    created_at: details.timestamp || timestamp,
    updated_at: timestamp
  };
}

export function firstPresentation(state = {}) {
  return {
    text: [
      `\u0645\u0648\u062c\u0648\u062f\u06cc \u00ab${state.account_name || state.account_id || ''}\u00bb \u06a9\u0627\u0641\u06cc \u0646\u06cc\u0633\u062a.`,
      `\u06a9\u0645\u0628\u0648\u062f: ${formatIrrAsToman(state.shortage_amount)} \u062a\u0648\u0645\u0627\u0646`,
      '',
      '\u0645\u0648\u062c\u0648\u062f\u06cc \u0631\u0627 \u0627\u0641\u0632\u0627\u06cc\u0634 \u0645\u06cc\u200c\u062f\u0647\u06cc\u061f'
    ].join('\n'),
    replyMarkup: {
      inline_keyboard: [[
        { text: '\u0628\u0644\u0647', callback_data: CALLBACKS.YES },
        { text: '\u062e\u06cc\u0631', callback_data: CALLBACKS.NO }
      ]]
    }
  };
}

function methodPresentation() {
  return {
    text: '\u0631\u0648\u0634 \u0627\u0641\u0632\u0627\u06cc\u0634 \u0645\u0648\u062c\u0648\u062f\u06cc \u0631\u0627 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646:',
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '\u0642\u0631\u0636 \u06af\u0631\u0641\u062a\u0645', callback_data: CALLBACKS.BORROW },
          { text: '\u062f\u0631\u0622\u0645\u062f \u062f\u0627\u0634\u062a\u0645', callback_data: CALLBACKS.INCOME }
        ],
        [
          { text: '\u0627\u0646\u062a\u0642\u0627\u0644 \u0627\u0632 \u062d\u0633\u0627\u0628 \u062f\u06cc\u06af\u0631', callback_data: CALLBACKS.TRANSFER },
          { text: '\u062f\u0627\u0631\u0627\u06cc\u06cc \u0641\u0631\u0648\u062e\u062a\u0645', callback_data: CALLBACKS.ASSET_SALE }
        ]
      ]
    }
  };
}

function successPresentation(state) {
  return {
    text: [
      '\u2705 \u0645\u0648\u062c\u0648\u062f\u06cc \u0627\u0641\u0632\u0627\u06cc\u0634 \u06cc\u0627\u0641\u062a',
      '',
      `\u0631\u0648\u0634 \u062a\u0623\u0645\u06cc\u0646: ${methodLabel(state.method)}`,
      `\u0645\u0628\u0644\u063a \u0648\u0627\u0631\u06cc\u0632\u06cc: ${formatIrrAsToman(state.funded_amount_irr)} \u062a\u0648\u0645\u0627\u0646`,
      `\u0647\u0632\u06cc\u0646\u0647 \u062b\u0628\u062a\u200c\u0634\u062f\u0647: ${formatIrrAsToman(state.expense_amount)} \u062a\u0648\u0645\u0627\u0646`,
      `\u0645\u0627\u0646\u062f\u0647 \u062d\u0633\u0627\u0628 ${state.account_name || state.account_id || ''}: ${formatIrrAsToman(state.final_balance_irr)} \u062a\u0648\u0645\u0627\u0646`
    ].join('\n')
  };
}

function detailPrompt(method) {
  if (method === FUNDING_METHODS.TRANSFER) return '\u0627\u0632 \u06a9\u062f\u0627\u0645 \u062d\u0633\u0627\u0628 \u0645\u0646\u062a\u0642\u0644 \u06a9\u0631\u062f\u06cc\u061f';
  if (method === FUNDING_METHODS.BORROW) return '\u0627\u0632 \u0686\u0647 \u06a9\u0633\u06cc \u0642\u0631\u0636 \u06af\u0631\u0641\u062a\u06cc\u061f';
  if (method === FUNDING_METHODS.ASSET_SALE) return '\u0686\u0647 \u062f\u0627\u0631\u0627\u06cc\u06cc\u200c\u0627\u06cc \u0641\u0631\u0648\u062e\u062a\u06cc\u061f';
  return '\u062c\u0632\u0626\u06cc\u0627\u062a \u0631\u0627 \u0628\u0641\u0631\u0633\u062a.';
}

function methodLabel(method) {
  const labels = {
    [FUNDING_METHODS.INCOME]: '\u062f\u0631\u0622\u0645\u062f \u062f\u0627\u0634\u062a\u0645',
    [FUNDING_METHODS.TRANSFER]: '\u0627\u0646\u062a\u0642\u0627\u0644 \u0627\u0632 \u062d\u0633\u0627\u0628 \u062f\u06cc\u06af\u0631',
    [FUNDING_METHODS.BORROW]: '\u0642\u0631\u0636 \u06af\u0631\u0641\u062a\u0645',
    [FUNDING_METHODS.ASSET_SALE]: '\u062f\u0627\u0631\u0627\u06cc\u06cc \u0641\u0631\u0648\u062e\u062a\u0645'
  };
  return labels[method] || method || '';
}

function isAffirmative(text) {
  return [
    '\u0628\u0644\u0647',
    '\u0622\u0631\u0647',
    '\u0627\u0631\u0647',
    '\u0628\u0627\u0634\u0647',
    '\u0627\u0648\u06a9\u06cc'
  ].includes(normalizeText(text));
}

function isNegative(text) {
  return [
    '\u062e\u06cc\u0631',
    '\u0646\u0647',
    '\u0644\u063a\u0648',
    '\u0628\u06cc\u062e\u06cc\u0627\u0644'
  ].includes(normalizeText(text));
}

function legacyFundingIntent(text) {
  const value = normalizeText(text);
  const transferParts = parseFundingTransferParts(text);
  if (transferParts) return { method: FUNDING_METHODS.TRANSFER, transferParts };
  if (/\u062f\u0631\u0622\u0645\u062f/u.test(value)) return { method: FUNDING_METHODS.INCOME };
  if (/\u0645\u062f\u06cc\u0631\u06cc\u062a\s+\u0646\u0642\u062f|\u0627\u0646\u062a\u0642\u0627\u0644/u.test(value)) return { method: FUNDING_METHODS.TRANSFER };
  if (/\u0642\u0631\u0636|\u0648\u0627\u0645/u.test(value)) return { method: FUNDING_METHODS.BORROW };
  if (/\u0641\u0631\u0648\u062e\u062a|\u0641\u0631\u0648\u0634|\u062f\u0627\u0631\u0627\u06cc\u06cc|\u0637\u0644\u0627|\u0633\u0631\u0645\u0627\u06cc\u0647/u.test(value)) return { method: FUNDING_METHODS.ASSET_SALE };
  return null;
}

function parseFundingAmount(text, fallbackIrr) {
  const parsed = parseAmount(text);
  if (!parsed?.amount) return Number(fallbackIrr || 0);
  const currency = parsed.currency && parsed.currency !== 'UNKNOWN' ? parsed.currency : 'TOMAN_DEFAULT';
  return normalizeToRial(parsed.amount, currency);
}

export function buildIncomeFundingItem(state, text) {
  return validateParsedItem({
    type: 'income',
    amount_rial: Number(state.funded_amount_irr || 0),
    amount_original: Math.round(Number(state.funded_amount_irr || 0) / 10),
    currency_original: 'TOMAN',
    account_id: state.account_id,
    account_name: state.account_name,
    account_scope: state.item?.account_scope || state.parsed_expense_item?.account_scope || 'personal',
    category: 'income',
    description: text,
    raw_text: text,
    parser_used: 'insufficient_funds_income',
    confidence: 1,
    needs_clarification: false
  }, text, 'insufficient_funds_income');
}

export function buildFundingTransfer(state, sourceAccount, destinationAccount, text) {
  return {
    type: 'internal_transfer',
    from: { account_id: sourceAccount.account_id, name: sourceAccount.account_name },
    to: { account_id: destinationAccount.account_id, name: destinationAccount.account_name },
    source_account_id: sourceAccount.account_id,
    destination_account_id: destinationAccount.account_id,
    amount_rial: Number(state.funded_amount_irr || 0),
    amount_original: Math.round(Number(state.funded_amount_irr || 0) / 10),
    currency_original: 'TOMAN',
    raw_text: text,
    needs_clarification: false,
    confidence: 1
  };
}

export function parseFundingTransferParts(text) {
  const cleaned = String(text || '')
    .replace(/[0-9\u06f0-\u06f9\u0660-\u0669][0-9\u06f0-\u06f9\u0660-\u0669\u066c\u060c,\s]*(?:\u062a\u0648\u0645\u0627\u0646|\u062a\u0648\u0645\u0646|\u0631\u06cc\u0627\u0644)?/gu, '')
    .trim();
  const match = cleaned.match(/^\u0627\u0632\s+(.+?)\s+(?:\u0632\u062f\u0645|\u0648\u0627\u0631\u06cc\u0632 \u06a9\u0631\u062f\u0645|\u0645\u0646\u062a\u0642\u0644 \u06a9\u0631\u062f\u0645|\u0627\u0646\u062a\u0642\u0627\u0644 \u062f\u0627\u062f\u0645)\s+\u0628\u0647\s+(.+)$/u);
  return match ? { source: match[1].trim(), destination: match[2].trim() } : null;
}

function methodForCallback(callbackData) {
  return {
    [CALLBACKS.INCOME]: FUNDING_METHODS.INCOME,
    [CALLBACKS.TRANSFER]: FUNDING_METHODS.TRANSFER,
    [CALLBACKS.BORROW]: FUNDING_METHODS.BORROW,
    [CALLBACKS.ASSET_SALE]: FUNDING_METHODS.ASSET_SALE
  }[callbackData] || '';
}

function isValidFundingCallback(callbackData) {
  return Object.values(CALLBACKS).includes(callbackData);
}

function normalizeText(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\s+/g, ' ');
}

function serializableFundingResult(result = {}) {
  return {
    duplicate: Boolean(result.duplicate),
    transaction_id: result.transaction?.transaction_id || result.transactions?.[0]?.transaction_id || result.transaction_id || '',
    target_row: result.target_row || result.transaction?.__target_row || ''
  };
}

function requireWorkflowIdentity(identity = {}) {
  const chatId = String(identity.chat_id || identity.chatId || '').trim();
  const sourceEventId = String(identity.source_event_id || '').trim();
  if (!chatId) {
    const error = new Error('Funding workflow requires chat identity');
    error.code = 'MISSING_FUNDING_IDENTITY';
    throw error;
  }
  return {
    ...identity,
    chat_id: chatId,
    telegram_user_id: String(identity.telegram_user_id || identity.telegramUserId || ''),
    business_id: String(identity.business_id || identity.businessId || ''),
    source_event_id: sourceEventId
  };
}

function formatIrrAsToman(value) {
  return Math.round(Number(value || 0) / 10).toLocaleString('en-US');
}
