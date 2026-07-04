import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { ACCOUNTING_CORE_SHEETS, CORE_DEFAULT_ACCOUNTS, CORE_EXCHANGE_RATES } from './accountingConfig.js';
import { rowToRecord } from './accountingRepository.js';
import { getSheetHeaders } from './sheets.js';
import { handleTelegramUpdate } from './telegram.js';

const CHAT_ID = '1';
const INITIAL_TEXT = '\u0627\u0632 \u06a9\u0627\u0631\u062a \u0645\u0644\u062a \u062a\u0633\u062a \u062d\u0633\u0627\u0628\u062f\u0627\u0631\u06cc \u06f1\u06f0\u06f0\u06f0 \u062a\u0648\u0645\u0627\u0646';
const SCOPE_REPLY = '\u0634\u062e\u0635\u06cc';

const result = await runScopeClarificationFlow();

assert.equal(result.afterInitial.pending?.kind, 'scope_clarification', 'initial message should save scope clarification pending context');
assert.equal(result.afterInitial.pending?.item?.account_id, 'acc_mellat_toman', 'pending item should preserve Mellat account_id');
assert.equal(Number(result.afterInitial.pending?.item?.amount_rial), 10000, 'pending item should preserve rial base amount');
assert.ok(
  result.afterInitial.replyText.includes('\u0634\u062e\u0635\u06cc') && result.afterInitial.replyText.includes('\u06a9\u0627\u0631\u06cc'),
  'initial reply should ask for personal/business scope'
);

assert.equal(result.afterScopeReply.pending, null, 'scope reply should clear pending context');
assert.equal(result.records.AccountingEntries.length, 0, 'enabled scope completion should not write only to AccountingEntries');
assert.equal(result.records.Transactions.length, 1, 'scope completion should create exactly one Transactions row');

const transaction = result.records.Transactions[0];
assert.equal(transaction.status, 'posted', 'scope completion should create posted Transaction');
assert.equal(transaction.account_id, 'acc_mellat_toman', 'scope completion should preserve Mellat account_id');
assert.equal(Number(transaction.amount), 1000, 'scope completion should write toman amount');
assert.equal(Number(transaction.base_currency_amount), 10000, 'scope completion should write rial base_currency_amount');
assert.equal(result.counters.metadataReads, 0, 'normal enabled accounting runtime should not read sheet metadata');
assert.equal(result.counters.headerWrites, 0, 'normal enabled accounting runtime should not write headers');
assert.equal(result.counters.batchUpdates, 0, 'normal enabled accounting runtime should not run batchUpdate setup');
assert.ok(result.appendTargets.includes(ACCOUNTING_CORE_SHEETS.TRANSACTIONS), 'append targets should include Transactions');
assert.ok(result.counters.sheetApiCalls <= 15, `normal enabled accounting runtime should stay under Sheets API budget, got ${result.counters.sheetApiCalls}`);

console.log(JSON.stringify({
  ok: true,
  initial_reply: result.afterInitial.replyText,
  scope_reply: result.afterScopeReply.replyText,
  append_targets: result.appendTargets,
  counters: result.counters,
  transaction: {
    status: transaction.status,
    account_id: transaction.account_id,
    amount: Number(transaction.amount),
    base_currency_amount: Number(transaction.base_currency_amount)
  }
}, null, 2));

async function runScopeClarificationFlow() {
  const kv = createMemoryKV();
  const sheets = createMockSheets();
  const telegramMessages = [];
  const counters = {
    oauthCalls: 0,
    telegramCalls: 0
  };
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const method = String(options.method || 'GET').toUpperCase();

    if (href.includes('oauth2.googleapis.com/token')) {
      counters.oauthCalls += 1;
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendMessage')) {
      counters.telegramCalls += 1;
      telegramMessages.push(JSON.parse(options.body || '{}'));
      return jsonResponse({ ok: true, result: { message_id: telegramMessages.length } });
    }

    if (href.includes('api.telegram.org/bot') && href.includes('/sendChatAction')) {
      counters.telegramCalls += 1;
      return jsonResponse({ ok: true, result: true });
    }

    if (href.includes('sheets.googleapis.com')) {
      return sheets.handle(href, method, options.body);
    }

    return jsonResponse({});
  };

  try {
    await handleTelegramUpdate(buildUpdate(21001, 1, INITIAL_TEXT), env(kv, privateKeyPem));
    const pendingAfterInitial = await readPending(kv);
    const initialReply = telegramMessages.at(-1)?.text || '';

    await handleTelegramUpdate(buildUpdate(21002, 2, SCOPE_REPLY), env(kv, privateKeyPem));
    const pendingAfterScopeReply = await readPending(kv);
    const scopeReply = telegramMessages.at(-1)?.text || '';

    return {
      afterInitial: {
        pending: pendingAfterInitial,
        replyText: initialReply
      },
      afterScopeReply: {
        pending: pendingAfterScopeReply,
        replyText: scopeReply
      },
      appendTargets: sheets.appendTargets(),
      counters: {
        ...sheets.counters,
        ...counters
      },
      records: {
        AccountingEntries: sheets.records('AccountingEntries'),
        Transactions: sheets.records(ACCOUNTING_CORE_SHEETS.TRANSACTIONS)
      },
      telegramMessages
    };
  } finally {
    globalThis.fetch = originalFetch;
  }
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

function env(kv, privateKeyPem) {
  return {
    KV: kv,
    AUTHORIZED_CHAT_ID: CHAT_ID,
    OWNER_CHAT_ID: CHAT_ID,
    TELEGRAM_TOKEN: 'telegram-token',
    ACCOUNTING_CORE_MODE: 'enabled',
    GOOGLE_SHEET_ID: 'sheet-id-scope-clarification',
    GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
    GOOGLE_PRIVATE_KEY: privateKeyPem
  };
}

async function readPending(kv) {
  const raw = await kv.get(`pending_${CHAT_ID}`);
  return raw ? JSON.parse(raw) : null;
}

function createMockSheets() {
  const rowsBySheet = new Map();
  const appendTargets = [];
  const counters = {
    sheetApiCalls: 0,
    metadataReads: 0,
    headerWrites: 0,
    batchUpdates: 0
  };
  seedRecords(ACCOUNTING_CORE_SHEETS.EXCHANGE_RATES, CORE_EXCHANGE_RATES);
  seedRecords(ACCOUNTING_CORE_SHEETS.ACCOUNTS, CORE_DEFAULT_ACCOUNTS.map(account => ({
    ...account,
    opening_balance: '10000000',
    opening_balance_irr: '100000000'
  })));

  return {
    counters,
    handle(href, method, body) {
      const sheetName = sheetNameFromUrl(href);
      counters.sheetApiCalls += 1;

      if (method === 'GET' && href.includes('?fields=sheets.properties.title')) {
        counters.metadataReads += 1;
        return jsonResponse({
          sheets: [...rowsBySheet.keys()].map((title, index) => ({
            properties: { title, sheetId: index + 1 }
          }))
        });
      }

      if (method === 'POST' && href.includes(':batchUpdate')) {
        counters.batchUpdates += 1;
        const requests = JSON.parse(body || '{}').requests || [];
        for (const request of requests) {
          const title = request.addSheet?.properties?.title;
          if (title && !rowsBySheet.has(title)) rowsBySheet.set(title, []);
        }
        return jsonResponse({});
      }

      if (method === 'GET') {
        return jsonResponse({
          values: [
            getSheetHeaders(sheetName),
            ...(rowsBySheet.get(sheetName) || [])
          ]
        });
      }

      if (method === 'PUT') {
        if (/!A1:/.test(href)) counters.headerWrites += 1;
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
        const values = JSON.parse(body || '{}').values || [];
        const rows = rowsBySheet.get(sheetName) || [];
        appendTargets.push(sheetName);
        rows.push(...values);
        rowsBySheet.set(sheetName, rows);
        return jsonResponse({
          updates: {
            updatedRange: `${sheetName}!A${rows.length + 1}:ZZ${rows.length + 1}`
          }
        });
      }

      return jsonResponse({});
    },
    records(sheetName) {
      const headers = getSheetHeaders(sheetName);
      return (rowsBySheet.get(sheetName) || [])
        .filter(row => row.some(cell => cell !== ''))
        .map(row => rowToRecord(row, headers));
    },
    appendTargets() {
      return appendTargets;
    }
  };

  function seedRecords(sheetName, records) {
    const headers = getSheetHeaders(sheetName);
    rowsBySheet.set(sheetName, records.map(record => headers.map(header => record[header] ?? '')));
  }
}

function sheetNameFromUrl(href) {
  const marker = '/values/';
  const index = href.indexOf(marker);
  if (index === -1) return '';
  const after = href.slice(index + marker.length);
  const encoded = after.split('!')[0];
  return decodeURIComponent(encoded);
}

function createMemoryKV() {
  const store = new Map();
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
    dump() {
      return Object.fromEntries(store.entries());
    }
  };
}

function jsonResponse(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: init.status || 200,
    headers: { 'Content-Type': 'application/json' }
  });
}
