import assert from 'node:assert/strict';

import { ACCOUNT_REGISTRY } from './accountRegistry.js';
import { ACCOUNT_DEFINITIONS, applyAccountHints, DEFAULT_ACCOUNT, parseAccountCommand } from './accountTracking.js';
import { CORE_DEFAULT_ACCOUNTS } from './accountingConfig.js';
import { parseWithRules, validateParsedItem } from './ruleParser.js';

const failures = [];

const KNOWN_RUNTIME_ACCOUNT_IDS = new Set(ACCOUNT_DEFINITIONS.map(account => account.account_id));
const registryBlueBank = ACCOUNT_REGISTRY.find(account =>
  account.isDefault || account.id === 'bluebank'
);
const runtimeBlueBank = ACCOUNT_DEFINITIONS.find(isBlueBankAccount);
const coreBlueBank = CORE_DEFAULT_ACCOUNTS.find(isBlueBankAccount);
const blueBankAccountId = runtimeBlueBank?.account_id || coreBlueBank?.account_id || '';

await check('Blue Bank exists as a canonical runtime account_id before it can be the default', () => {
  assert.ok(registryBlueBank, 'Blue Bank is missing from accountRegistry');
  assert.ok(
    blueBankAccountId,
    'Blue Bank exists only as accountRegistry id bluebank; no canonical acc_* runtime account_id is defined'
  );
});

await check('no explicit card/account defaults to Blue Bank', () => {
  const item = parseAccountingItem('بنزین ۶۰ هزار شخصی');
  assert.equal(
    item.account_id,
    blueBankAccountId,
    `expected default ${blueBankAccountId || '<missing Blue Bank account_id>'}, got ${item.account_id}`
  );
});

await check('explicit Mellat overrides default', () => {
  const item = parseAccountingItem('از کارت ملت بنزین ۶۰ هزار شخصی');
  assert.equal(item.account_id, 'acc_mellat_toman');
  assert.equal(item.paid_by_account_id, 'acc_mellat_toman');
});

await check('explicit cash overrides default', () => {
  const item = parseAccountingItem('با نقد ناهار ۱۵۰ هزار شخصی');
  assert.equal(item.account_id, 'acc_cash_toman');
  assert.equal(item.paid_by_account_id, 'acc_cash_toman');
});

await check('explicit Blue Bank resolves to the real Blue Bank account_id', () => {
  const item = parseAccountingItem('از کارت بلو بانک خرید ۱۰۰۰ تومان شخصی');
  assert.equal(
    item.account_id,
    blueBankAccountId,
    `expected explicit Blue Bank ${blueBankAccountId || '<missing Blue Bank account_id>'}, got ${item.account_id}`
  );
});

for (const alias of ['بلو', 'بلو بانک', 'بلوبانک', 'بلو‌بانک', 'کارت بلو', 'کارت بلو بانک', 'حساب بلو', 'حساب بلو بانک']) {
  await check(`Blue Bank alias ${alias} resolves to the real Blue Bank account_id`, () => {
    const item = parseAccountingItem(`از ${alias} خرید ۱۰۰۰ تومان شخصی`);
    assert.equal(item.account_id, blueBankAccountId);
  });
}

await check('Blue Bank ZWNJ alias resolves in internal transfers', () => {
  const transfer = parseAccountCommand('از حساب بلو‌بانک ۵۰۰۰ تومان زدم به کارت ملت');
  assert.equal(transfer?.source_account_id, blueBankAccountId);
  assert.equal(transfer?.destination_account_id, 'acc_mellat_toman');
  assert.equal(transfer?.needs_clarification, false);
});

await check('unknown account does not silently fall back to a known real account', () => {
  const item = parseAccountingItem('از کارت ناشناس خرید ۱۰۰۰ تومان شخصی');
  assert.equal(
    KNOWN_RUNTIME_ACCOUNT_IDS.has(item.account_id),
    false,
    `unknown card was silently attributed to ${item.account_id}`
  );
  assert.equal(item.needs_clarification, true);
  assert.equal(item.account_resolution, 'unknown_account');
  assert.equal(item.unknown_account_text, 'ناشناس');
  assert.ok(item.clarification_question.includes('می‌خوای ثبتش کنم؟'));
});

if (failures.length) {
  console.log(JSON.stringify({
    ok: false,
    current_default_account_id: DEFAULT_ACCOUNT?.account_id || '',
    blue_bank_registry_id: registryBlueBank?.id || '',
    blue_bank_runtime_account_id: blueBankAccountId,
    failures
  }, null, 2));
  assert.fail(`${failures.length} account resolution guardrail(s) failed`);
}

console.log(JSON.stringify({
  ok: true,
  current_default_account_id: DEFAULT_ACCOUNT?.account_id || '',
  blue_bank_registry_id: registryBlueBank?.id || '',
  blue_bank_runtime_account_id: blueBankAccountId,
  invariants: [
    'no explicit account defaults to Blue Bank',
    'explicit Mellat overrides default',
    'explicit cash overrides default',
    'explicit Blue Bank resolves to canonical account_id',
    'unknown account does not silently post to a real account'
  ]
}, null, 2));

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failures.push({
      name,
      message: err?.message || String(err)
    });
  }
}

function parseAccountingItem(text) {
  const result = parseWithRules(text);
  assert.equal(result.items.length, 1, `${text} should parse one accounting item`);
  return applyAccountHints(
    validateParsedItem(result.items[0], text, 'rules'),
    text
  );
}

function isBlueBankAccount(account) {
  const values = [
    account?.account_id,
    account?.id,
    account?.key,
    account?.name,
    account?.account_name,
    account?.bank_name,
    ...(account?.aliases || [])
  ].filter(Boolean);

  return values.some(value => /blue/i.test(String(value)) || /بلو/.test(String(value)));
}
