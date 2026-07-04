import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));

const originalFetch = globalThis.fetch;
const startupFetches = [];
globalThis.fetch = async (...args) => {
  startupFetches.push(args);
  throw new Error('Worker startup must not perform network I/O');
};

let worker;
try {
  worker = (await import(`./index.js?architecture-boundary=${Date.now()}`)).default;
} finally {
  globalThis.fetch = originalFetch;
}

assert.equal(startupFetches.length, 0, 'normal Worker module startup must perform zero network or schema setup calls');

const graph = await productionImportGraph('index.js');
for (const disconnected of ['aiQueue.js', 'gemini.js', 'messageCache.js']) {
  assert.equal(graph.has(disconnected), false, `${disconnected} must not be imported by the live Worker graph`);
}

const scheduledKvPrefixes = [];
const scheduledEnv = {
  KV: {
    async list(options = {}) {
      scheduledKvPrefixes.push(String(options.prefix || ''));
      return { keys: [], list_complete: true };
    },
    async get() { return null; },
    async put() { throw new Error('empty scheduled run must not write KV'); },
    async delete() { throw new Error('empty scheduled run must not delete KV'); }
  }
};
const scheduledPromises = [];
worker.scheduled({}, scheduledEnv, {
  waitUntil(promise) { scheduledPromises.push(Promise.resolve(promise)); }
});
await Promise.all(scheduledPromises);
assert.deepEqual(scheduledKvPrefixes, ['reminder_'], 'live scheduler must run reminders only and must not scan the legacy AI queue');

const { handleTelegramUpdate } = await import('./telegram.js');
const runtimeKv = memoryKv();
const runtimeCalls = [];
globalThis.fetch = async (url, options = {}) => {
  runtimeCalls.push({ url: String(url), options });
  return {
    ok: true,
    async json() { return { ok: true, result: {} }; },
    async text() { return ''; }
  };
};
try {
  const unsupportedMessages = [
    { voice: { file_id: 'voice-1', duration: 5 } },
    { photo: [{ file_id: 'photo-1' }] },
    { document: { file_id: 'document-1', mime_type: 'application/pdf' } },
    { text: 'ورودی پیچیده بدون ساختار مالی' }
  ];
  for (const [index, payload] of unsupportedMessages.entries()) {
    await handleTelegramUpdate({
      update_id: 80000 + index,
      message: { message_id: 90000 + index, chat: { id: '1' }, ...payload }
    }, {
      KV: runtimeKv,
      AUTHORIZED_CHAT_ID: '1',
      TELEGRAM_TOKEN: 'test-token'
    });
  }
} finally {
  globalThis.fetch = originalFetch;
}
assert.ok(runtimeCalls.length >= 4, 'unsupported inputs should return a clear Telegram result');
assert.equal(runtimeCalls.some(call => /sheets\.googleapis\.com|generativelanguage|gemini/i.test(call.url)), false, 'unsupported inputs must not call Sheets or AI');
assert.equal(runtimeCalls.every(call => call.url.includes('/sendMessage')), true, 'unsupported media must only send a fail-closed Telegram reply');

const telegramSource = await readFile(resolve(ROOT, 'telegram.js'), 'utf8');
assert.doesNotMatch(telegramSource, /from ['"]\.\/gemini\.js['"]/, 'Telegram runtime must not import Gemini');
assert.doesNotMatch(telegramSource, /from ['"]\.\/aiQueue\.js['"]/, 'Telegram runtime must not import the AI queue');
assert.doesNotMatch(telegramSource, /from ['"]\.\/messageCache\.js['"]/, 'Telegram runtime must not import the AI cache');
assert.doesNotMatch(telegramSource, /\bsaveToSheets\s*\(/, 'Telegram transport must not call legacy financial persistence');
assert.doesNotMatch(telegramSource, /\bapplyBalanceEffect\s*\(/, 'canonical runtime must not mutate account_balances:v1');
assert.doesNotMatch(telegramSource, /\bsaveParsedItemToAccountingCore\s*\(/, 'Telegram transport must call the Accounting Application Use Case, not Accounting Core adapters');
assert.doesNotMatch(telegramSource, /\bsaveInternalTransferToAccountingCore\s*\(/, 'Telegram transport must not bypass the Accounting Application Use Case for transfers');
assert.doesNotMatch(telegramSource, /\brequireSufficientExpenseBalance\s*\(/, 'Balance Guard orchestration must live in the Accounting Application Use Case');

const accountingTelegramSource = await readFile(resolve(ROOT, 'accountingTelegram.js'), 'utf8');
assert.doesNotMatch(accountingTelegramSource, /saveCleanAccountingEntry|AccountingEntries|LEGACY_SHADOW_WRITES_ENABLED/, 'Accounting Core adapter must not retain a live AccountingEntries shadow branch');

const applicationSource = await readFile(resolve(ROOT, 'accountingApplication.js'), 'utf8');
assert.match(applicationSource, /saveParsedItemToAccountingCore/, 'Accounting Application Use Case must own parsed-item posting orchestration');
assert.match(applicationSource, /saveInternalTransferToAccountingCore/, 'Accounting Application Use Case must own transfer posting orchestration');
assert.doesNotMatch(applicationSource, /saveToSheets|applyBalanceEffect|AccountingEntries|account_balances:v1/, 'Accounting Application Use Case must have no legacy fallback');
assert.doesNotMatch(applicationSource, /diagnostics\.js/, 'Diagnostics must not influence Accounting Application routing, validation, or persistence');

const repositorySource = await readFile(resolve(ROOT, 'accountingRepository.js'), 'utf8');
const coreSource = await readFile(resolve(ROOT, 'accountingCore.js'), 'utf8');
assert.match(coreSource, /this\.repo\.append\(S\.TRANSACTIONS|this\.repo\.append\(S\.TRANSACTIONS|appendTransaction/, 'Accounting Core must delegate Transactions writes to its repository');
assert.match(repositorySource, /appendSheetRowNoEnsure/, 'Accounting Repository must own the physical append adapter');

const { postFinancialItem } = await import('./accountingApplication.js');
let failureFetches = 0;
globalThis.fetch = async () => {
  failureFetches += 1;
  throw new Error('canonical validation failure must not perform fallback I/O');
};
try {
  await assert.rejects(
    postFinancialItem({}, { type: 'expense', amount_rial: 10000, account_id: 'account-from-input' }, {}),
    error => error?.code === 'MISSING_REQUEST_CONTEXT'
  );
} finally {
  globalThis.fetch = originalFetch;
}
assert.equal(failureFetches, 0, 'canonical failure must fail closed before any direct Sheets, AI, or legacy fallback I/O');

console.log(JSON.stringify({
  test: 'architecture-accounting-boundary-tests',
  live_modules: [...graph].sort(),
  scheduled_kv_prefixes: scheduledKvPrefixes,
  startup_fetches: startupFetches.length,
  status: 'OK'
}, null, 2));

async function productionImportGraph(entry) {
  const visited = new Set();
  const pending = [entry];
  while (pending.length) {
    const relative = pending.pop();
    if (visited.has(relative)) continue;
    visited.add(relative);
    const source = await readFile(resolve(ROOT, relative), 'utf8');
    for (const match of source.matchAll(/(?:import|export)\s+(?:[^'";]+?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g)) {
      const targetUrl = new URL(match[1], pathToFileURL(resolve(ROOT, relative)));
      if (targetUrl.protocol !== 'file:') continue;
      const target = fileURLToPath(targetUrl).slice(ROOT.length + 1).replaceAll('\\', '/');
      if (target.endsWith('.js') || target.endsWith('.mjs')) pending.push(target);
    }
  }
  return visited;
}

function memoryKv() {
  const values = new Map();
  return {
    async get(key) { return values.get(key) ?? null; },
    async put(key, value) { values.set(key, String(value)); },
    async delete(key) { values.delete(key); },
    async list() { return { keys: [], list_complete: true }; }
  };
}
