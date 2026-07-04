import { ACCOUNT_DEFINITIONS } from './accountTracking.js';
import { ACCOUNTING_CORE_SHEETS } from './accountingConfig.js';
import { calculateAccountBalance } from './account-balance-helper.mjs';
import { rowToRecord } from './accountingRepository.js';
import { readSheetRowsNoEnsure } from './sheets.js';
import { normalizeAccountAlias } from './normalizer.js';

function normalizeText(text) {
  return String(text || '')
    .replace(/Ùƒ/g, 'Ú©')
    .replace(/ÙŠ/g, 'ÛŒ')
    .replace(/[-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function findAccountFromQuery(queryText, accounts = ACCOUNT_DEFINITIONS) {
  const normalized = normalizeAccountAlias(queryText);
  if (!normalized) return null;

  for (const account of accounts) {
    const aliases = [account.name, ...(account.aliases || [])];
    for (const alias of aliases) {
      const normalizedAlias = normalizeAccountAlias(alias);
      if (normalizedAlias && normalized.includes(normalizedAlias)) {
        return account;
      }
    }
  }

  return null;
}

function buildAccountAliases(account = {}, canonicalAccount = null) {
  const baseNames = [account.account_name, account.bank_name]
    .filter(value => typeof value === 'string' && value.trim());
  const generatedAliases = baseNames.flatMap(value => {
    const name = value.trim();
    return [name, `کارت ${name}`, `بانک ${name}`, `حساب ${name}`, `بانک‌${name}`];
  });
  const values = [
    ...generatedAliases,
    account.account_name,
    account.bank_name,
    account.account_number,
    account.card_number,
    account.iban,
    account.account_id,
    account.account_type,
    canonicalAccount?.name,
    ...(canonicalAccount?.aliases || [])
  ];
  return [...new Set(values.filter(value => typeof value === 'string' && value.trim()))];
}

function accountFromRow(row, headers) {
  const record = rowToRecord(row, headers);
  return runtimeAccountFromRecord(record);
}

function runtimeAccountFromRecord(record) {
  if (!record.account_id) return null;
  const canonicalAccount = ACCOUNT_DEFINITIONS.find(account => account.account_id === record.account_id);

  return {
    ...record,
    key: record.account_id,
    name: record.account_name || record.account_id,
    aliases: buildAccountAliases(record, canonicalAccount)
  };
}

function sheetAccountsFromRows(rows) {
  const headers = rows[0] || [];
  return rows.slice(1)
    .map(row => accountFromRow(row, headers))
    .filter(account => account && !['false', '0', 'inactive'].includes(String(account.is_active || '').trim().toLowerCase()));
}

export async function loadRuntimeAccounts(env, fallbackAccounts = ACCOUNT_DEFINITIONS, requestContext = null) {
  if (!env) return fallbackAccounts;
  const accountRows = await readSheetRowsOrEmpty(env, ACCOUNTING_CORE_SHEETS.ACCOUNTS, requestContext);
  const sheetAccounts = sheetAccountsFromRows(accountRows);
  if (!sheetAccounts.length) return fallbackAccounts;

  return sheetAccounts.reduce((current, account) => mergeRuntimeAccount(current, account), fallbackAccounts);
}

export function mergeRuntimeAccount(accounts = ACCOUNT_DEFINITIONS, record = {}) {
  const account = record.aliases ? record : runtimeAccountFromRecord(record);
  if (!account) return accounts;
  const existing = accounts.find(candidate => (candidate.account_id || candidate.key) === account.account_id);
  const mergedAccount = {
    ...existing,
    ...account,
    key: account.account_id,
    name: account.account_name || account.name || existing?.name || account.account_id,
    aliases: [...new Set([...(existing?.aliases || []), ...(account.aliases || [])])]
  };
  return [...accounts.filter(candidate => (candidate.account_id || candidate.key) !== account.account_id), mergedAccount];
}

function sheetEntriesFromRows(rows) {
  return transactionRecordsFromRows(rows)
    .filter(record => {
      const status = String(record.status || '').toLowerCase();
      return record.account_id && status === 'posted';
    });
}

function transactionRecordsFromRows(rows) {
  const headers = rows[0] || [];
  return rows.slice(1)
    .map((row, index) => ({ ...rowToRecord(row, headers), __rowNumber: index + 2 }))
    .filter(record => Object.entries(record).some(([key, value]) => key !== '__rowNumber' && value !== ''));
}

async function readSheetRowsOrEmpty(env, sheetName, requestContext = null) {
  try {
    return await readSheetRowsNoEnsure(env, sheetName, requestContext);
  } catch {
    return [];
  }
}

function formatToman(rial) {
  const amount = Number(rial || 0);
  const toman = Math.round(amount / 10);
  return toman.toLocaleString('fa-IR');
}

export async function getAccountBalanceReport({ env, queryText = '', accounts = ACCOUNT_DEFINITIONS, runtimeAccounts = null, entries = null } = {}) {
  let targetAccounts = Array.isArray(runtimeAccounts) ? runtimeAccounts : accounts;
  let targetEntries = Array.isArray(entries) ? entries : null;

  if (env) {
    const transactionRowsPromise = readSheetRowsOrEmpty(env, ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
    if (!Array.isArray(runtimeAccounts)) targetAccounts = await loadRuntimeAccounts(env, accounts);
    const transactionRows = await transactionRowsPromise;
    if (targetEntries === null) targetEntries = sheetEntriesFromRows(transactionRows);
  }

  if (!Array.isArray(targetEntries)) targetEntries = [];

  const target = findAccountFromQuery(queryText, targetAccounts);
  if (!target) {
    if (/مانده\s+حساب/.test(normalizeText(queryText))) {
      return 'کدوم حساب یا کارت؟\nمثلاً: موجودی کارت ملت یا موجودی نقد';
    }
    return 'حساب یا کارت موردنظر پیدا نشد.';
  }

  const balance = calculateAccountBalance(target, targetEntries);
  return `${target.name}:\n${formatToman(balance)} تومان`;
}

export async function getAccountBalanceSnapshot({ env, accountId = '', queryText = '', accounts = ACCOUNT_DEFINITIONS, runtimeAccounts = null, entries = null } = {}) {
  let targetAccounts = Array.isArray(runtimeAccounts) ? runtimeAccounts : accounts;
  let targetEntries = Array.isArray(entries) ? entries : null;

  if (env) {
    const transactionRowsPromise = targetEntries === null
      ? readSheetRowsOrEmpty(env, ACCOUNTING_CORE_SHEETS.TRANSACTIONS)
      : null;
    if (!Array.isArray(runtimeAccounts)) targetAccounts = await loadRuntimeAccounts(env, accounts);
    if (transactionRowsPromise) targetEntries = sheetEntriesFromRows(await transactionRowsPromise);
  }

  if (!Array.isArray(targetEntries)) targetEntries = [];
  const target = accountId
    ? targetAccounts.find(account => String(account.account_id || account.key || '') === String(accountId))
    : findAccountFromQuery(queryText, targetAccounts);
  if (!target) return null;

  return {
    account: target,
    account_id: target.account_id || target.key || '',
    account_name: target.account_name || target.name || target.account_id || '',
    balance_irr: calculateAccountBalance(target, targetEntries)
  };
}

export async function loadRuntimeTransactions(env, requestContext = null) {
  if (!env) return [];
  const rows = await readSheetRowsNoEnsure(env, ACCOUNTING_CORE_SHEETS.TRANSACTIONS, requestContext);
  return transactionRecordsFromRows(rows);
}

export async function hasPostedExpense({ env, accountId, rawText } = {}) {
  if (!env || !accountId || !rawText) return false;
  const transactionRows = await readSheetRowsOrEmpty(env, ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
  return sheetEntriesFromRows(transactionRows).some(entry =>
    entry.account_id === accountId &&
    entry.raw_text === rawText &&
    String(entry.transaction_type || '').toLowerCase() === 'expense'
  );
}

export default { getAccountBalanceReport, getAccountBalanceSnapshot, hasPostedExpense, loadRuntimeAccounts, loadRuntimeTransactions, mergeRuntimeAccount };
