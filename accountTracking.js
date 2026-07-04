import { normalizeToRial, parseAmount } from './ruleParser.js';
import { normalizeAccountAlias } from './normalizer.js';

const BALANCE_KEY = 'account_balances:v1';
const DEFAULT_ACCOUNT_KEY_PREFIX = 'account_default:v1:';

export const ACCOUNT_DEFINITIONS = [
  {
    key: 'bluebank',
    account_id: 'acc_bluebank_toman',
    name: 'بلو بانک',
    currency_id: 'TOMAN',
    aliases: ['بلو', 'بلو بانک', 'بلوبانک', 'بلو‌بانک', 'کارت بلو', 'کارت بلو بانک', 'حساب بلو', 'حساب بلو بانک', 'bluebank']
  },
  {
    key: 'mellat',
    account_id: 'acc_mellat_toman',
    name: 'ملت',
    currency_id: 'TOMAN',
    aliases: ['ملت', 'بانک ملت', 'mellat']
  },
  {
    key: 'saderat',
    account_id: 'acc_saderat_toman',
    name: 'صادرات',
    currency_id: 'TOMAN',
    aliases: ['صادرات', 'بانک صادرات', 'حساب صادرات', 'export']
  },
  {
    key: 'cash',
    account_id: 'acc_cash_toman',
    name: 'نقد',
    currency_id: 'TOMAN',
    aliases: ['نقد', 'نقدی', 'کش', 'cash']
  }
];

export const DEFAULT_ACCOUNT = ACCOUNT_DEFINITIONS[0];

export function parseAccountCommand(text) {
  const normalized = normalizeText(text);
  if (!normalized) return null;

  if (/^موجودی\s+حساب\s*ها$|^موجودی\s+حساب‌ها$/.test(normalized)) {
    return { type: 'account_balances' };
  }

  if (/^جمع\s+دارایی\s+نقدی$/.test(normalized)) {
    return { type: 'cash_position' };
  }

  const accountReport = normalized.match(/^گزارش\s+حساب\s+(.+)$/);
  if (accountReport) {
    const account = findAccount(accountReport[1]);
    return account ? { type: 'account_report', account } : null;
  }

  const transfer = parseTransferCommand(normalized);
  if (transfer) return transfer;

  const balanceSet = parseBalanceSetCommand(normalized);
  if (balanceSet) return balanceSet;

  return null;
}

export function applyAccountHints(item, rawText = '', options = {}) {
  const account = detectAccountForItem(rawText, item?.type, options);
  const enriched = {
    ...item,
    account_id: item.account_id || account.account_id,
    paid_by_account: item.paid_by_account || account.name,
    paid_by_account_id: item.paid_by_account_id || account.account_id
  };

  if (account.needs_clarification) {
    enriched.needs_clarification = true;
    enriched.clarification_question = account.clarification_question;
    enriched.account_resolution = account.source || 'unknown';
    enriched.unknown_account_text = account.unknown_account_text || '';
  }

  if (!enriched.currency_original || enriched.currency_original === 'UNKNOWN') {
    enriched.currency_original = account.currency_id || 'TOMAN';
  }

  return enriched;
}

export function detectAccountForItem(text, type = '', options = {}) {
  const normalized = normalizeText(text);
  const accounts = Array.isArray(options.accounts) && options.accounts.length ? options.accounts : ACCOUNT_DEFINITIONS;
  const directionPatterns = type === 'income'
    ? [/به\s+(.+?)(?:\s|$)/g]
    : [/از\s+(.+?)(?:\s|$)/g, /با\s+(.+?)(?:\s|$)/g];

  for (const pattern of directionPatterns) {
    let match;
    while ((match = pattern.exec(normalized)) !== null) {
      const account = findAccount(match[1], accounts);
      if (account) return account;
    }
  }

  const direct = findAccount(normalized, accounts);
  if (direct) return direct;

  const unknownAccountText = extractUnknownAccountMention(normalized);
  if (unknownAccountText) {
    return {
      key: 'unknown',
      account_id: '',
      name: '',
      currency_id: 'TOMAN',
      aliases: [],
      source: 'unknown_account',
      unknown_account_text: unknownAccountText,
      needs_clarification: true,
      clarification_question: `حساب «${unknownAccountText}» را نمی‌شناسم. می‌خوای ثبتش کنم؟`
    };
  }

  return accountById(options.defaultAccountId, accounts) || accountById(DEFAULT_ACCOUNT.account_id, accounts) || DEFAULT_ACCOUNT;
}

export async function getUserDefaultAccountId(env, chatId) {
  const configured = accountById(env?.DEFAULT_ACCOUNT_ID)?.account_id || DEFAULT_ACCOUNT.account_id;
  if (!env?.KV || !chatId) return configured;
  try {
    const raw = await env.KV.get(`${DEFAULT_ACCOUNT_KEY_PREFIX}${chatId}`);
    return accountById(raw)?.account_id || configured;
  } catch {
    return configured;
  }
}

export async function setUserDefaultAccountId(env, chatId, accountId) {
  const account = accountById(accountId);
  if (!account) return null;
  if (env?.KV && chatId) {
    await env.KV.put(`${DEFAULT_ACCOUNT_KEY_PREFIX}${chatId}`, account.account_id);
  }
  return account;
}

export function isDefaultAccountCommand(text) {
  const normalized = normalizeText(text);
  return [
    'حساب پیش‌فرض',
    'حساب پیش فرض',
    'تغییر حساب پیش‌فرض',
    'تغییر حساب پیش فرض',
    '/default_account'
  ].includes(normalized);
}

export function resolveDefaultAccountSelection(text) {
  return findAccount(text);
}

export async function formatDefaultAccountPrompt(env, chatId) {
  const current = accountById(await getUserDefaultAccountId(env, chatId)) || DEFAULT_ACCOUNT;
  return [
    `حساب پیش‌فرض فعلی: ${current.name}`,
    '',
    'برای تغییر، یکی از این‌ها را بفرست:',
    ...ACCOUNT_DEFINITIONS
      .filter(account => ['bluebank', 'mellat', 'cash'].includes(account.key))
      .map(account => `- ${account.name}`)
  ].join('\n');
}

export async function formatDefaultAccountSetMessage(env, chatId, text) {
  const account = resolveDefaultAccountSelection(text);
  if (!account) {
    return {
      ok: false,
      message: 'این حساب را نشناختم. لطفاً یکی از این‌ها را بفرست: بلو بانک، کارت ملت، نقد'
    };
  }
  await setUserDefaultAccountId(env, chatId, account.account_id);
  return {
    ok: true,
    account,
    message: `حساب پیش‌فرض روی ${account.name} تنظیم شد.`
  };
}

export async function handleAccountCommand(env, command) {
  const balances = await getBalances(env);

  if (command.type === 'account_balance_set') {
    balances[command.account.key] = balanceRecord(command.account, command.amount_rial);
    await saveBalances(env, balances);
    return {
      status: 'accepted',
      target_sheet: 'KV:account_balances',
      target_row: command.account.key,
      message: [
        `موجودی حساب ${command.account.name} ثبت شد.`,
        `مانده جدید: ${formatRial(command.amount_rial)}`
      ].join('\n')
    };
  }

  if (command.type === 'account_transfer') {
    const from = ensureBalance(balances, command.from);
    const to = ensureBalance(balances, command.to);
    from.balance_rial -= command.amount_rial;
    to.balance_rial += command.amount_rial;
    from.updated_at = new Date().toISOString();
    to.updated_at = from.updated_at;
    balances[command.from.key] = from;
    balances[command.to.key] = to;
    await saveBalances(env, balances);
    return {
      status: 'accepted',
      target_sheet: 'KV:account_balances',
      target_row: `${command.from.key}->${command.to.key}`,
      message: [
        `انتقال بین حساب‌ها ثبت شد.`,
        `از: ${command.from.name}`,
        `به: ${command.to.name}`,
        `مبلغ: ${formatRial(command.amount_rial)}`,
        `مانده ${command.from.name}: ${formatRial(from.balance_rial)}`,
        `مانده ${command.to.name}: ${formatRial(to.balance_rial)}`
      ].join('\n')
    };
  }

  if (command.type === 'account_balances') {
    return {
      status: 'reported',
      message: formatBalances(balances)
    };
  }

  if (command.type === 'cash_position') {
    return {
      status: 'reported',
      message: `جمع دارایی نقدی: ${formatRial(totalBalances(balances))}`
    };
  }

  if (command.type === 'account_report') {
    const record = ensureBalance(balances, command.account);
    return {
      status: 'reported',
      message: [
        `گزارش حساب ${command.account.name}`,
        `مانده فعلی: ${formatRial(record.balance_rial)}`,
        `آخرین تغییر: ${record.updated_at || ''}`
      ].join('\n')
    };
  }

  return {
    status: 'rejected',
    message: 'دستور حساب قابل تشخیص نیست.'
  };
}

export async function applyBalanceEffect(env, item) {
  const account = accountById(item.account_id) || detectAccountForItem(item.raw_text || item.description || '', item.type);
  const balances = await getBalances(env);
  const record = ensureBalance(balances, account);
  const amountRial = Number(item.amount_rial || 0);
  let changed = false;

  if (
    item.type === 'expense' ||
    item.type === 'project_expense' ||
    item.type === 'expense_on_behalf' ||
    (item.type === 'receivable' && item.receivable_created)
  ) {
    record.balance_rial -= amountRial;
    changed = true;
  } else if (item.type === 'income') {
    record.balance_rial += amountRial;
    changed = true;
  }

  if (!changed) {
    return {
      account,
      balance_rial: record.balance_rial,
      changed: false
    };
  }

  record.updated_at = new Date().toISOString();
  balances[account.key] = record;
  await saveBalances(env, balances);
  return {
    account,
    balance_rial: record.balance_rial,
    changed: true
  };
}

export function formatBalanceLine(balanceResult) {
  if (!balanceResult?.account) return '';
  return `مانده ${balanceResult.account.name}: ${formatRial(balanceResult.balance_rial)}`;
}

export function accountById(accountId, accounts = ACCOUNT_DEFINITIONS) {
  return accounts.find(account => account.account_id === accountId) || null;
}

function parseBalanceSetCommand(text) {
  if (!text.startsWith('موجودی ')) return null;
  const amount = parseAmountWithDefault(text);
  if (!amount.amount_rial) return null;

  const accountText = text
    .replace(/^موجودی\s+/, '')
    .replace(amount.raw || '', '')
    .replace(/(تومان|تومن|ریال|هزار|میلیون|میلیارد)/g, '')
    .trim();
  const account = findAccount(accountText);
  if (!account) return null;

  return {
    type: 'account_balance_set',
    account,
    amount_rial: amount.amount_rial,
    currency_original: amount.currency_original,
    amount_original: amount.amount_original
  };
}

function parseLegacyTransferCommand(text) {
  if (!/(منتقل|انتقال|جابجا|جابه‌جا|واریز کردم|بردم)/.test(text)) return null;
  const amount = parseAmountWithDefault(text);
  if (!amount.amount_rial) return null;

  const transferMatch = text.match(/از\s+(.+?)\s+به\s+(.+?)\s+(?:منتقل|انتقال|جابجا|جابه‌جا|واریز کردم|بردم)/);
  if (!transferMatch) return null;

  const from = findAccount(transferMatch[1]);
  const to = findAccount(transferMatch[2]);
  if (!from || !to) return null;

  return {
    type: 'account_transfer',
    from,
    to,
    amount_rial: amount.amount_rial,
    currency_original: amount.currency_original,
    amount_original: amount.amount_original
  };
}

function parseTransferCommand(text) {
  if (!/(منتقل|انتقال|جابجا|جابه‌جا|واریز کردم|بردم|زدم)/.test(text)) return null;
  const amount = parseAmountWithDefault(text);
  if (!amount.amount_rial) return null;

  const parts = transferParts(text, amount.raw);
  if (!parts) return null;

  const from = findAccount(parts.fromText);
  const to = findAccount(parts.toText);
  if (!from || !to) {
    return transferClarification({ from, to, amount, text, question: 'حساب مبدا یا مقصد انتقال شناخته نشد.' });
  }
  if (from.account_id === to.account_id) {
    return transferClarification({ from, to, amount, text, question: 'حساب مبدا و مقصد انتقال نمی‌تواند یکی باشد.' });
  }

  return {
    type: 'internal_transfer',
    from,
    to,
    source_account_id: from.account_id,
    destination_account_id: to.account_id,
    amount_rial: amount.amount_rial,
    currency_original: amount.currency_original,
    amount_original: amount.amount_original,
    raw_text: text,
    needs_clarification: false,
    confidence: 1
  };
}

function transferClarification({ from, to, amount, text, question }) {
  return {
    type: 'internal_transfer',
    from,
    to,
    source_account_id: from?.account_id || '',
    destination_account_id: to?.account_id || '',
    amount_rial: amount.amount_rial,
    currency_original: amount.currency_original,
    amount_original: amount.amount_original,
    raw_text: text,
    needs_clarification: true,
    clarification_question: question
  };
}

function transferParts(text, amountRaw = '') {
  const amountIndex = amountRaw ? text.indexOf(amountRaw) : -1;
  if (amountIndex >= 0 && /^از\s+/.test(text)) {
    const fromText = text.slice(0, amountIndex).replace(/^از\s+/, '').trim();
    const afterAmount = text.slice(amountIndex + amountRaw.length);
    const toMatch = afterAmount.match(/\sبه\s+(.+)$/);
    if (fromText && toMatch?.[1]) {
      return {
        fromText: cleanupTransferAccountText(fromText),
        toText: cleanupTransferAccountText(toMatch[1])
      };
    }
  }

  const fromToMatch = text.match(/از\s+(.+?)\s+به\s+(.+?)(?:\s+(?:منتقل|انتقال|جابجا|جابه‌جا|واریز کردم|بردم|زدم).*)?$/);
  if (fromToMatch) {
    return {
      fromText: cleanupTransferAccountText(fromToMatch[1]),
      toText: cleanupTransferAccountText(fromToMatch[2])
    };
  }
  return null;
}

function cleanupTransferAccountText(value) {
  return String(value || '')
    .replace(/\s+(?:منتقل کردم|انتقال دادم|جابجا کردم|جابه‌جا کردم|واریز کردم|بردم|زدم).*$/, '')
    .trim();
}

function parseAmountWithDefault(text) {
  const parsed = parseAmount(text);
  if (!parsed?.amount) return {};
  const currency = parsed.currency && parsed.currency !== 'UNKNOWN' ? parsed.currency : 'TOMAN_DEFAULT';
  return {
    amount_rial: normalizeToRial(parsed.amount, currency),
    amount_original: parsed.amount,
    currency_original: currency,
    raw: parsed.raw
  };
}

function findAccount(text, accounts = ACCOUNT_DEFINITIONS) {
  const normalized = normalizeAccountAlias(text);
  if (!normalized) return null;
  return accounts.find(account =>
    account.aliases.some(alias => normalized.includes(normalizeAccountAlias(alias)))
  ) || null;
}

function extractUnknownAccountMention(text) {
  const patterns = [
    /(?:از|با|به)\s+(?:کارت|حساب|بانک)\s+([آ-یA-Za-z0-9_‌-]+)/,
    /(?:کارت|حساب|بانک)\s+([آ-یA-Za-z0-9_‌-]+)/
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    const candidate = match?.[1]?.trim();
    if (candidate && !isGenericAccountWord(candidate)) return candidate;
  }

  return '';
}

function isGenericAccountWord(value) {
  return ['ها', 'های', 'من', 'خودم', 'شخصی', 'کاری'].includes(value);
}

async function getBalances(env) {
  if (!env?.KV) return {};
  try {
    const raw = await env.KV.get(BALANCE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

async function saveBalances(env, balances) {
  if (!env?.KV) return;
  await env.KV.put(BALANCE_KEY, JSON.stringify(balances));
}

function ensureBalance(balances, account) {
  return balances[account.key] || balanceRecord(account, 0);
}

function balanceRecord(account, balanceRial) {
  return {
    account_id: account.account_id,
    account_name: account.name,
    currency_id: account.currency_id,
    balance_rial: Number(balanceRial || 0),
    updated_at: new Date().toISOString()
  };
}

function formatBalances(balances) {
  const lines = ['موجودی حساب‌ها:'];
  for (const account of ACCOUNT_DEFINITIONS) {
    const record = ensureBalance(balances, account);
    lines.push(`${account.name}: ${formatRial(record.balance_rial)}`);
  }
  lines.push(`جمع دارایی نقدی: ${formatRial(totalBalances(balances))}`);
  return lines.join('\n');
}

function totalBalances(balances) {
  return ACCOUNT_DEFINITIONS.reduce((sum, account) => {
    const record = ensureBalance(balances, account);
    return sum + Number(record.balance_rial || 0);
  }, 0);
}

function formatRial(rial) {
  const toman = Math.round(Number(rial || 0) / 10);
  return `${toman.toLocaleString('fa-IR')} تومان`;
}

function normalizeText(text) {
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
