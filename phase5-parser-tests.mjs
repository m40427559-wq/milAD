import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ACCOUNT_DEFINITIONS, applyAccountHints, applyBalanceEffect, parseAccountCommand } from './accountTracking.js';
import { CORE_DEFAULT_ACCOUNTS, CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';
import { normalizeToRial, parseAmount, parseWithRules, validateParsedItem } from './ruleParser.js';

const parserCases = [
  {
    text: '\u06f5\u06f0\u06f0 \u0647\u0632\u0627\u0631 \u0628\u0631\u0627\u06cc \u0622\u0642\u0627\u06cc \u0631\u0636\u0627\u06cc\u06cc \u062e\u0631\u062c \u06a9\u0631\u062f\u0645',
    expected: {
      type: 'expense_on_behalf',
      amount_rial: 5000000,
      counterparty_name: '\u0622\u0642\u0627\u06cc \u0631\u0636\u0627\u06cc\u06cc',
      receivable_created: true,
      settlement_status: 'open',
      account_scope: 'business'
    }
  },
  {
    text: '\u0628\u0631\u0627\u06cc \u06a9\u0627\u0631 \u0622\u0642\u0627\u06cc \u0631\u0636\u0627\u06cc\u06cc \u06f2 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u062e\u0631\u06cc\u062f \u06a9\u0631\u062f\u0645',
    expected: {
      type: 'project_expense',
      amount_rial: 20000000,
      counterparty_name: '\u0622\u0642\u0627\u06cc \u0631\u0636\u0627\u06cc\u06cc',
      project_name: '\u06a9\u0627\u0631 \u0622\u0642\u0627\u06cc \u0631\u0636\u0627\u06cc\u06cc',
      category: 'purchase_goods',
      billable: true,
      account_scope: 'business'
    }
  },
  {
    text: '\u0628\u0631\u0627\u06cc \u067e\u0631\u0648\u0698\u0647 \u06af\u0648\u062c\u0647 \u0631\u0636\u0627 \u06f3 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u06a9\u0631\u0627\u06cc\u0647 \u062f\u0627\u062f\u0645',
    expected: {
      type: 'project_expense',
      amount_rial: 30000000,
      project_name: '\u067e\u0631\u0648\u0698\u0647 \u06af\u0648\u062c\u0647 \u0631\u0636\u0627',
      category: 'transport',
      billable: true,
      account_scope: 'business'
    }
  },
  {
    text: '\u0627\u06cc\u0646 \u0647\u0632\u06cc\u0646\u0647 \u0631\u0627 \u0628\u0632\u0646 \u0628\u0647 \u062d\u0633\u0627\u0628 \u062d\u0633\u0646',
    expected: {
      needs_clarification: true,
      clarification_question: '\u0627\u06cc\u0646 \u0645\u0628\u0644\u063a \u0631\u0627 \u0628\u0647 \u0639\u0646\u0648\u0627\u0646 \u0642\u0631\u0636/\u0637\u0644\u0628 \u062b\u0628\u062a \u06a9\u0646\u0645 \u06cc\u0627 \u0647\u0632\u06cc\u0646\u0647 \u067e\u0631\u0648\u0698\u0647\u061f',
      counterparty_name: '\u062d\u0633\u0646'
    }
  }
];

for (const testCase of parserCases) {
  const result = parseWithRules(testCase.text);
  // Deterministic: rules always own the result, never an AI fallback.
  assert.equal(result.parser_used, 'rules', testCase.text);
  assert.equal(result.unsupported_reason, '', testCase.text);
  assert.equal(result.items.length, 1, testCase.text);
  const item = validateParsedItem(result.items[0], testCase.text, 'rules');
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(item[key], value, `${testCase.text} -> ${key}`);
  }
}

const accountAttributionCases = [
  {
    text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a \u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631',
    expected: {
      account_id: 'acc_mellat_toman',
      paid_by_account: '\u0645\u0644\u062a',
      paid_by_account_id: 'acc_mellat_toman'
    }
  },
  {
    text: '\u0628\u0627 \u0646\u0642\u062f \u0646\u0627\u0647\u0627\u0631 \u06f1\u06f5\u06f0 \u0647\u0632\u0627\u0631',
    expected: {
      account_id: 'acc_cash_toman',
      paid_by_account: '\u0646\u0642\u062f',
      paid_by_account_id: 'acc_cash_toman'
    }
  },
  {
    text: '\u0639\u0644\u06cc \u0628\u062f\u0647\u06cc\u0634\u0648 \u0646\u0642\u062f \u062f\u0627\u062f \u06f3 \u0645\u06cc\u0644\u06cc\u0648\u0646',
    expected: {
      account_id: 'acc_cash_toman',
      paid_by_account: '\u0646\u0642\u062f',
      paid_by_account_id: 'acc_cash_toman'
    }
  },
  {
    text: '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a \u0628\u062f\u0647\u06cc\u0645\u0648 \u062f\u0627\u062f\u0645 \u06f5\u06f0\u06f0 \u0647\u0632\u0627\u0631',
    expected: {
      account_id: 'acc_mellat_toman',
      paid_by_account: '\u0645\u0644\u062a',
      paid_by_account_id: 'acc_mellat_toman'
    }
  }
];

for (const testCase of accountAttributionCases) {
  const result = parseWithRules(testCase.text);
  assert.equal(result.items.length, 1, `${testCase.text} should parse one accounting item`);
  const item = applyAccountHints(
    validateParsedItem(result.items[0], testCase.text, 'rules'),
    testCase.text
  );
  assert.equal(item.account_id, testCase.expected.account_id, `${testCase.text} -> account_id`);
  assert.equal(item.paid_by_account, testCase.expected.paid_by_account, `${testCase.text} -> paid_by_account`);
  assert.equal(item.paid_by_account_id, testCase.expected.paid_by_account_id, `${testCase.text} -> paid_by_account_id`);
  assert.equal(item.account_name, undefined, `${testCase.text} currently does not expose account_name`);
}

const noAccountText = '\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631';
const noAccountResult = parseWithRules(noAccountText);
const noAccountItem = applyAccountHints(
  validateParsedItem(noAccountResult.items[0], noAccountText, 'rules'),
  noAccountText
);
assert.equal(noAccountItem.account_id, 'acc_bluebank_toman', 'no-account message defaults to Blue Bank');
assert.equal(noAccountItem.paid_by_account, '\u0628\u0644\u0648 \u0628\u0627\u0646\u06a9', 'no-account message defaults paid_by_account to Blue Bank');
assert.equal(noAccountItem.paid_by_account_id, 'acc_bluebank_toman', 'no-account message defaults paid_by_account_id to Blue Bank');

const transferText = '\u0627\u0632 \u0628\u0644\u0648 \u0628\u0627\u0646\u06a9 \u06f5\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646 \u0632\u062f\u0645 \u0628\u0647 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a';
const transferGuardrail = detectInternalTransferIntentForGuardrail(transferText);
assert.equal(transferGuardrail.type, 'internal_transfer');
assert.equal(transferGuardrail.source_account_id, 'acc_bluebank_toman');
assert.equal(transferGuardrail.destination_account_id, 'acc_mellat_toman');
assert.equal(transferGuardrail.amount, 5000);
assert.equal(transferGuardrail.base_currency_amount, 50000);
assert.notEqual(transferGuardrail.type, 'expense', 'internal transfer guardrail must not model normal expense');
assert.notEqual(transferGuardrail.type, 'income', 'internal transfer guardrail must not model normal income');

const routedTransfer = parseAccountCommand(transferText);
assert.equal(routedTransfer.type, 'internal_transfer');
assert.equal(routedTransfer.source_account_id, 'acc_bluebank_toman');
assert.equal(routedTransfer.destination_account_id, 'acc_mellat_toman');
assert.equal(routedTransfer.amount_original, 5000);
assert.equal(routedTransfer.amount_rial, 50000);
assert.equal(routedTransfer.needs_clarification, false);

const currentTransferParse = validateParsedItem(parseWithRules(transferText).items[0], transferText, 'rules');
assert.equal(currentTransferParse.type, 'expense', 'generic rules parser is still bypassed by account-command transfer routing');
assert.equal(currentTransferParse.needs_clarification, true, 'generic transfer-like expense parse must remain blocked if reached');

const balanceEnv = { KV: createMemoryKV() };
const balanceText = '\u06f5\u06f0\u06f0 \u0647\u0632\u0627\u0631 \u0628\u0631\u0627\u06cc \u0622\u0642\u0627\u06cc \u0631\u0636\u0627\u06cc\u06cc \u062e\u0631\u062c \u06a9\u0631\u062f\u0645';
const balanceItem = validateParsedItem(parseWithRules(balanceText).items[0], '', 'rules');
const balanceResult = await applyBalanceEffect(balanceEnv, {
  ...balanceItem,
  account_id: 'acc_mellat_toman',
  raw_text: balanceText
});
assert.equal(balanceResult.changed, true);
assert.equal(balanceResult.balance_rial, -5000000);

const e2eText = '\u0628\u0631\u0627\u06cc \u067e\u0631\u0648\u0698\u0647 \u06af\u0648\u062c\u0647 \u0631\u0636\u0627 \u06f3 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u06a9\u0631\u0627\u06cc\u0647 \u062f\u0627\u062f\u0645';
const e2e = await runMockedTelegramE2E(e2eText);
assert.equal(e2e.transaction.transaction_type, 'project_expense');
assert.equal(e2e.transaction.category, 'transport');
assert.equal(e2e.transaction.status, 'posted');
assert.equal(Number(e2e.transaction.base_currency_amount), 30000000);
assert.match(e2e.reply, /\u2705 \u062b\u0628\u062a \u0634\u062f/);
assert.match(e2e.reply, /\u0647\u0632\u06cc\u0646\u0647/);
assert.match(e2e.reply, /\u06f3\u06f0\u066c\u06f0\u06f0\u06f0\u066c\u06f0\u06f0\u06f0 \u0631\u06cc\u0627\u0644/);

console.log(JSON.stringify({
  ok: true,
  parser_cases: parserCases.length,
  mocked_e2e_transaction_type: e2e.transaction.transaction_type,
  mocked_e2e_sheet_rows: e2e.transactions.length,
  telegram_replies: e2e.telegramMessages.length
}, null, 2));

async function runMockedTelegramE2E(text) {
  const kv = createMemoryKV();
  const sheets = createMockSheets();
  const telegramMessages = [];
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = String(options.method || 'GET').toUpperCase();

    if (href.includes('oauth2.googleapis.com/token')) {
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
      telegramMessages.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: { message_id: telegramMessages.length } });
    }

    if (href.includes('sheets.googleapis.com')) {
      return sheets.handle(href, method, options.body);
    }

    return jsonResponse({});
  };

  try {
    await handleTelegramUpdate({
      update_id: 501,
      message: {
        message_id: 9001,
        chat: { id: '1' },
        text
      }
    }, {
      KV: kv,
      AUTHORIZED_CHAT_ID: '1',
      OWNER_CHAT_ID: '1',
      TELEGRAM_TOKEN: 'telegram-token',
      ACCOUNTING_CORE_MODE: 'shadow',
      GOOGLE_SHEET_ID: 'sheet-id',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKeyPem
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const transactions = sheets.records('Transactions');
  return {
    transaction: transactions[0],
    transactions,
    telegramMessages,
    reply: telegramMessages.at(-1)?.text || ''
  };
}

function createMockSheets() {
  const rowsBySheet = new Map();
  seedRecords('ExchangeRates', CORE_EXCHANGE_RATES);
  seedRecords('Accounts', CORE_DEFAULT_ACCOUNTS.map(account => ({
    ...account,
    opening_balance: '10000000',
    opening_balance_irr: '100000000'
  })));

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
      if (method === 'POST' && href.includes(':append')) {
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        const rowNumber = rows.length + 1;
        return jsonResponse({
          updates: {
            updatedRange: `${sheetName}!A${rowNumber}:ZZ${rowNumber}`
          }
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
      return jsonResponse({});
    },
    records(sheetName) {
      const headers = getSheetHeaders(sheetName);
      return (rowsBySheet.get(sheetName) || []).map(row => Object.fromEntries(
        headers.map((header, index) => [header, row[index] ?? ''])
      ));
    }
  };

  function seedRecords(sheetName, records) {
    const headers = getSheetHeaders(sheetName);
    rowsBySheet.set(sheetName, records.map(record => headers.map(header => record[header] ?? '')));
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

function detectInternalTransferIntentForGuardrail(text) {
  const amount = parseAmount(text);
  const match = String(text || '').match(/^\s*\u0627\u0632\s+(.+?)\s+[\d\u06f0-\u06f9,]+\s*(?:\u062a\u0648\u0645\u0627\u0646|\u062a\u0648\u0645\u0646|\u0631\u06cc\u0627\u0644)?\s+.*?\s+\u0628\u0647\s+(.+?)\s*$/u);
  const source = guardrailAccount(match?.[1] || '');
  const destination = guardrailAccount(match?.[2] || '');
  return {
    type: source && destination && source.account_id !== destination.account_id ? 'internal_transfer' : 'needs_clarification',
    source_account_id: source?.account_id || '',
    destination_account_id: destination?.account_id || '',
    amount: amount.amount,
    base_currency_amount: normalizeToRial(amount.amount, amount.currency)
  };
}

function guardrailAccount(text) {
  return ACCOUNT_DEFINITIONS.find(account =>
    (account.aliases || []).some(alias => String(text || '').includes(alias))
  ) || null;
}

function createMemoryKV() {
  const values = new Map();

  return {
    async put(key, value) {
      values.set(key, value);
    },
    async get(key) {
      return values.get(key) || null;
    },
    async delete(key) {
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
