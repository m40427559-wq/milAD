import { ACCOUNTING_CORE_SHEETS, CORE_ACCOUNT_TYPES } from './accountingConfig.js';
import { SheetsAccountingRepository } from './accountingRepository.js';
import { normalizeAccountAlias, normalizeDigits } from './normalizer.js';

const ACCOUNT_SLUGS = new Map([
  ['سامان', 'saman']
]);

export async function ensureOnboardedAccount(env, {
  label,
  openingBalance = 0,
  accountScope = 'personal',
  createdBy = '',
  existingAccounts = null
} = {}) {
  const accountName = String(label || '').trim();
  if (!accountName) throw new Error('Account name is required');

  const accountType = accountScope === 'business' ? 'business_bank' : 'personal_bank';
  if (!CORE_ACCOUNT_TYPES.includes(accountType)) throw new Error(`Unsupported account type: ${accountType}`);
  const accountId = accountIdForLabel(accountName, accountScope);
  const normalizedName = normalizeAccountAlias(accountName);
  const repo = new SheetsAccountingRepository(env);
  const accounts = Array.isArray(existingAccounts)
    ? existingAccounts
    : await repo.list(ACCOUNTING_CORE_SHEETS.ACCOUNTS);
  const existing = accounts.find(account =>
    String(account.account_id || '') === accountId ||
    (
      normalizeAccountAlias(account.account_name || '') === normalizedName &&
      String(account.account_type || '') === accountType
    )
  );
  if (existing) return { account: existing, created: false };

  const account = await repo.append(ACCOUNTING_CORE_SHEETS.ACCOUNTS, {
    account_id: accountId,
    account_name: accountName,
    account_type: accountType,
    owner_entity_id: '',
    bank_name: accountName,
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: String(openingBalance),
    opening_balance_irr: String(openingBalance * 10),
    is_active: 'TRUE',
    created_at: new Date().toISOString(),
    created_by: String(createdBy || ''),
    closed_at: '',
    closed_by: ''
  });
  return { account, created: true };
}

export function parseOpeningBalance(text) {
  const raw = normalizeDigits(String(text || '')).trim();
  if (raw === 'صفر') return 0;
  const normalized = raw
    .replace(/[٬،,\s]/g, '')
    .replace(/(?:تومان|تومن)$/u, '')
    .trim();
  if (!/^\d+$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function accountIdForLabel(label, accountScope = 'personal') {
  const normalized = normalizeAccountAlias(label);
  const knownSlug = ACCOUNT_SLUGS.get(normalized);
  if (knownSlug) return `acc_${knownSlug}_toman`;

  const scope = accountScope === 'business' ? 'business' : 'personal';
  const asciiSlug = normalized
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const slug = asciiSlug || 'account';
  const hash = stableAccountIdHash(`${scope}:${normalized}`);
  return `acc_${scope}_${slug}_${hash}_toman`;
}

function stableAccountIdHash(value) {
  const normalized = String(value || '').trim().toLowerCase();
  let hash = 2166136261 >>> 0;
  for (const char of normalized) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(36).padStart(8, '0');
}
