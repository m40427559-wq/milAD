import { normalizeAccountAlias, normalizeAccountText } from './normalizer.js';

export const ACCOUNT_REGISTRY = [
  {
    id: 'acc_bluebank_toman',
    name: 'بلو بانک',
    aliases: [
      'بلو',
      'بلو بانک',
      'بلوبانک',
      'بلو‌بانک',
      'کارت بلو',
      'کارت بلو بانک',
      'حساب بلو',
      'حساب بلو بانک'
    ],
    isDefault: true
  },
  {
    id: 'mellat',
    name: 'ملت',
    aliases: [
      'ملت',
      'بانک ملت',
      'کارت ملت',
      'حساب ملت'
    ]
  }
];

export function getDefaultAccount(registry = ACCOUNT_REGISTRY) {
  return registry.find(account => account.isDefault) || registry[0] || null;
}

export function resolveAccount(text, registry = ACCOUNT_REGISTRY) {
  const normalizedText = normalizeAccountAlias(text);
  const aliasMatches = [];

  for (const account of registry) {
    for (const alias of account.aliases || []) {
      const normalizedAlias = normalizeAccountAlias(alias);
      if (normalizedAlias && normalizedText.includes(normalizedAlias)) {
        aliasMatches.push({ account, alias, normalizedAlias });
      }
    }
  }

  if (aliasMatches.length) {
    aliasMatches.sort((a, b) => b.normalizedAlias.length - a.normalizedAlias.length);
    const match = aliasMatches[0];
    return {
      account_id: match.account.id,
      account_name: match.account.name,
      source: 'explicit',
      matched_alias: match.alias,
      is_default: Boolean(match.account.isDefault),
      warning: null
    };
  }

  const unknownMention = extractUnknownAccountMention(normalizeAccountText(text));
  if (unknownMention) {
    return {
      account_id: '',
      account_name: '',
      source: 'unknown',
      matched_alias: '',
      is_default: false,
      warning: {
        type: 'unknown_account',
        account_text: unknownMention,
        message: `حساب «${unknownMention}» شناخته نشد. لطفاً نام حساب را از فهرست حساب‌های تعریف‌شده بفرستید.`
      }
    };
  }

  const fallback = getDefaultAccount(registry);
  return {
    account_id: fallback?.id || '',
    account_name: fallback?.name || '',
    source: 'default',
    matched_alias: '',
    is_default: true,
    warning: null
  };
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
