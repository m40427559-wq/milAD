import assert from 'assert';
import { generateKeyPairSync } from 'node:crypto';
import { ACCOUNTING_CORE_SHEETS } from './accountingConfig.js';
import { getSheetHeaders } from './sheets.js';
import { getAccountBalanceReport, getAccountBalanceSnapshot, loadRuntimeAccounts } from './account-balance-service.mjs';

function sampleAccount(id, name) {
  return { key: id, account_id: id, name, aliases: [name] };
}

function sampleEntry(accountId, amount, type, status = 'posted', toAccountId = null) {
  const entry = {
    account_id: accountId,
    transaction_type: type,
    status,
    base_currency_amount: amount,
    amount: amount
  };
  if (toAccountId !== null) entry.to_account_id = toAccountId;
  return entry;
}

function jsonResponse(value) {
  return {
    ok: true,
    json: async () => value,
    text: async () => JSON.stringify(value)
  };
}

function sheetNameFromUrl(href) {
  const match = href.match(/\/values\/([^!?]+)!/);
  return match ? decodeURIComponent(match[1]) : '';
}

const accounts = [
  { key: 'bluebank', account_id: 'acc_bluebank_toman', name: 'بلو بانک', aliases: ['بلو', 'بلو بانک', 'بلوبانک', 'بلو‌بانک', 'کارت بلو', 'کارت بلو بانک', 'حساب بلو', 'حساب بلو بانک', 'bluebank'] },
  { key: 'mellat', account_id: 'acc_mellat_toman', name: 'ملت', aliases: ['ملت', 'بانک ملت', 'mellat'] },
  { key: 'cash', account_id: 'acc_cash_toman', name: 'نقد', aliases: ['نقد', 'نقدی', 'cash'] }
];

{
  const snapshot = await getAccountBalanceSnapshot({
    accountId: 'acc_mellat_toman',
    accounts: [{ ...accounts[1], opening_balance_irr: 500000 }],
    entries: [sampleEntry('acc_mellat_toman', 200000, 'expense')]
  });
  assert.equal(snapshot.balance_irr, 300000, 'snapshot should return opening balance plus posted transaction effects');
}

// Blue Bank balance aliases resolve to acc_bluebank_toman.
for (const queryText of ['موجودی بلو بانک', 'موجودی بلو', 'موجودی بلوبانک', 'موجودی بلو‌بانک', 'موجودی کارت بلو', 'موجودی کارت بلو بانک', 'موجودی حساب بلو', 'موجودی حساب بلو بانک']) {
  const entries = [sampleEntry('acc_bluebank_toman', 1234560, 'INCOME')];
  const result = await getAccountBalanceReport({ queryText, accounts, entries });
  assert.ok(result.includes('بلو بانک'), `${queryText} should resolve Blue Bank`);
  assert.ok(result.includes('۱۲۳٬۴۵۶ تومان'), `${queryText} should use acc_bluebank_toman entries`);
}

// 1. موجودی کارت ملت → finds Mellat account and returns balance
{
  const entries = [sampleEntry('acc_mellat_toman', 1000000, 'INCOME')];
  const result = await getAccountBalanceReport({ queryText: 'موجودی کارت ملت', accounts, entries });
  assert.ok(result.includes('ملت'), 'should reference ملت');
  assert.ok(result.includes('۱۰۰٬۰۰۰ تومان') || result.includes('100000'), 'should show balance');
}

// 2. موجودی نقد → finds CASH account and returns balance
{
  const entries = [sampleEntry('acc_cash_toman', 500000, 'COLLECTION')];
  const result = await getAccountBalanceReport({ queryText: 'موجودی نقد', accounts, entries });
  assert.ok(result.includes('نقد'), 'should reference نقد');
}

// 3. env-driven read-only sheet lookup returns posted transactions for matched accounts
{
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    GOOGLE_SHEET_ID: 'sheet-id',
    GOOGLE_SERVICE_ACCOUNT_EMAIL: 'service@example.iam.gserviceaccount.com',
    GOOGLE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' })
  };

  const headersAccounts = getSheetHeaders(ACCOUNTING_CORE_SHEETS.ACCOUNTS);
  const headersTransactions = getSheetHeaders(ACCOUNTING_CORE_SHEETS.TRANSACTIONS);
  const accountRow = headersAccounts.map(header => {
    if (header === 'account_id') return 'acc_mellat_toman';
    if (header === 'account_name') return 'ملت';
    if (header === 'bank_name') return 'بانک ملت';
    if (header === 'card_number') return '1234';
    if (header === 'currency_id') return 'TOMAN';
    if (header === 'opening_balance_irr') return '0';
    return '';
  });
  const blueAccountRow = headersAccounts.map(header => {
    if (header === 'account_id') return 'acc_bluebank_toman';
    if (header === 'account_name') return 'بلو بانک';
    if (header === 'bank_name') return 'بلو بانک';
    if (header === 'currency_id') return 'TOMAN';
    if (header === 'opening_balance_irr') return '0';
    return '';
  });
  const transactionRow = headersTransactions.map(header => {
    if (header === 'transaction_type') return 'INCOME';
    if (header === 'status') return 'posted';
    if (header === 'account_id') return 'acc_mellat_toman';
    if (header === 'base_currency_amount') return '1000000';
    return '';
  });
  const blueTransactionRow = headersTransactions.map(header => {
    if (header === 'transaction_type') return 'INCOME';
    if (header === 'status') return 'posted';
    if (header === 'account_id') return 'acc_bluebank_toman';
    if (header === 'base_currency_amount') return '2000000';
    return '';
  });
  const futureAccountRow = headersAccounts.map(header => {
    if (header === 'account_id') return 'acc_ayande_toman';
    if (header === 'account_name') return 'آینده';
    if (header === 'account_type') return 'personal_bank';
    if (header === 'bank_name') return 'آینده';
    if (header === 'currency_id') return 'TOMAN';
    if (header === 'opening_balance_irr') return '0';
    if (header === 'is_active') return 'TRUE';
    return '';
  });
  let liveAccountRows = [accountRow, blueAccountRow];

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    if (href.includes('oauth2.googleapis.com/token')) {
      return jsonResponse({ access_token: 'mock-token', expires_in: 3600 });
    }
    if (href.includes('sheets.googleapis.com')) {
      const sheetName = sheetNameFromUrl(href);
      if (sheetName === ACCOUNTING_CORE_SHEETS.ACCOUNTS) {
        return jsonResponse({ values: [headersAccounts, ...liveAccountRows] });
      }
      if (sheetName === ACCOUNTING_CORE_SHEETS.TRANSACTIONS) {
        return jsonResponse({ values: [headersTransactions, transactionRow, blueTransactionRow] });
      }
    }
    return jsonResponse({});
  };

  try {
    const beforeAppend = await loadRuntimeAccounts(env);
    assert.equal(beforeAppend.some(account => account.account_id === 'acc_ayande_toman'), false);
    liveAccountRows = [...liveAccountRows, futureAccountRow];
    const afterAppend = await loadRuntimeAccounts(env);
    const future = afterAppend.find(account => account.account_id === 'acc_ayande_toman');
    assert.ok(future, 'fresh account load should see a newly appended row');
    assert.equal(future.account_type, 'personal_bank', 'personal_bank should remain a supported runtime account type');
    for (const alias of ['آینده', 'کارت آینده', 'بانک آینده', 'حساب آینده', 'بانک‌آینده']) {
      assert.ok(future.aliases.includes(alias), `sheet-backed account should generate alias: ${alias}`);
    }
    const result = await getAccountBalanceReport({ env, queryText: 'موجودی کارت ملت' });
    assert.ok(result.includes('ملت'), 'should reference ملت from sheet data');
    assert.ok(result.includes('۱۰۰٬۰۰۰ تومان') || result.includes('100000'), 'should calculate sheet balance');
    for (const queryText of ['موجودی بلو', 'موجودی بلوبانک', 'موجودی بلو‌بانک', 'موجودی کارت بلو', 'موجودی کارت بلو بانک', 'موجودی حساب بلو', 'موجودی حساب بلو بانک']) {
      const blueResult = await getAccountBalanceReport({ env, queryText });
      assert.ok(blueResult.includes('بلو بانک'), `${queryText} should resolve the sheet-backed Blue Bank account`);
      assert.ok(blueResult.includes('۲۰۰٬۰۰۰ تومان'), `${queryText} should use acc_bluebank_toman transactions`);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// 3. مانده حساب without default → asks clarification
{
  const result = await getAccountBalanceReport({ queryText: 'مانده حساب', accounts, entries: [] });
  assert.strictEqual(result, 'کدوم حساب یا کارت؟\nمثلاً: موجودی کارت ملت یا موجودی نقد');
}

// 4. account not found → Persian not-found message
{
  const result = await getAccountBalanceReport({ queryText: 'موجودی بانک ناشناخته', accounts, entries: [] });
  assert.strictEqual(result, 'حساب یا کارت موردنظر پیدا نشد.');
}

// 5. empty entries → opening balance only
{
  const acc = { key: 'cash', account_id: 'acc_cash_toman', name: 'نقد', aliases: ['نقد'], opening_balance_irr: 250000 };
  const result = await getAccountBalanceReport({ queryText: 'موجودی نقد', accounts: [acc], entries: [] });
  assert.ok(result.includes('نقد'), 'should reference نقد');
}

// 6. ignored statuses are excluded through helper
{
  const entries = [
    sampleEntry('acc_mellat_toman', 1000000, 'INCOME', 'posted'),
    sampleEntry('acc_mellat_toman', 200000, 'INCOME', 'void'),
    sampleEntry('acc_mellat_toman', 300000, 'INCOME', 'reversed'),
  ];
  const result = await getAccountBalanceReport({ queryText: 'موجودی کارت ملت', accounts, entries });
  assert.ok(result.includes('ملت'), 'should reference ملت');
  assert.ok(result.includes('۱۰۰٬۰۰۰ تومان') || result.includes('100000'), 'should ignore void/reversed entries');
}

console.log('account-balance-service-tests: OK');
