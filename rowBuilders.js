import { getDefaultAccount } from './accountRegistry.js';

export function normalizeRecord(data) {
  const createdAt = data.created_at || data.timestamp || new Date().toISOString();
  const currency = data.currency_original || inferCurrencyFromDisplay(data.amount_display);
  const amountOriginal = data.amount_original || inferOriginalAmount(data.amount_rial, currency);
  const amountRial = Math.round(Number(data.amount_rial || 0));
  const scopeInfo = normalizeScopeAndProject(data.account_scope, data.business_project);

  const descriptionValue = data.type === 'reminder'
    ? (data.description || '')
    : (data.description || data.raw_text || '');

  return {
    ...data,
    type: data.type || 'unknown',
    date: normalizeDate(data.date),
    amount_rial: amountRial,
    currency_original: currency,
    amount_original: amountOriginal,
    category: data.category || 'misc',
    description: descriptionValue,
    person: data.person || '',
    account_scope: scopeInfo.scope || (data.type === 'expense' ? 'unknown' : ''),
    business_project: scopeInfo.business_project,
    customer_name: data.customer_name || '',
    raw_text: data.raw_text || '',
    confidence: data.confidence || '',
    created_at: createdAt,
    status: data.status || 'active',
    paid_amount_rial: Math.round(Number(data.paid_amount_rial || 0)),
    remaining_amount_rial: Math.round(Number(data.remaining_amount_rial || amountRial || 0)),
    due_date: data.due_date || (data.date && data.date !== 'today' ? data.date : ''),
    title: data.title || data.description || 'یادآوری بدون عنوان',
    reminder_datetime: data.reminder_datetime || data.datetime || ''
  };
}

export function reminderRow(record) {
  return [
    record.reminder_code || '',
    record.title,
    record.person || '',
    record.reminder_datetime,
    record.description || '',
    record.status,
    record.raw_text,
    record.created_at
  ];
}

export function accountingEntryRow(record, context = {}) {
  const now = new Date();
  const originalCurrency = normalizeCurrencyLabel(record.currency_original);
  const amount = record.amount_original || inferOriginalAmount(record.amount_rial, record.currency_original);
  return [
    jalaliDate(now),
    tehranTime(now),
    transactionTypeLabel(record.type),
    categoryLabel(record.category),
    record.description || record.raw_text || '',
    formatPlainNumber(amount),
    originalCurrency,
    record.account_name || record.account || context.accountName || getDefaultAccount()?.name || '',
    accountingScopeLabel(record.account_scope),
    record.person || record.counterparty_name || record.customer_name || record.supplier_name || '',
    record.project_name || record.business_project || '',
    context.statusLabel || 'آزمایشی',
    context.traceId || ''
  ];
}

function normalizeDate(value) {
  if (!value || value === 'today' || value === 'امروز') return tehranDate();
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return value;
  return tehranDate();
}

function tehranDate() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function categoryLabel(category) {
  const labels = {
    food: 'غذا',
    fuel: 'سوخت',
    medical: 'درمان',
    rent: 'اجاره',
    telecom: 'مخابرات',
    export: 'صادرات',
    transport: 'حمل‌ونقل',
    agriculture: 'کشاورزی',
    livestock: 'دامداری',
    labor: 'کارگر',
    misc: 'متفرقه'
  };
  return labels[category] || category || 'متفرقه';
}

function transactionTypeLabel(type) {
  const labels = {
    expense: 'هزینه',
    income: 'درآمد',
    debt: 'بدهی',
    receivable: 'طلب',
    expense_on_behalf: 'هزینه از طرف دیگران',
    project_expense: 'هزینه پروژه',
    advance_payment: 'بیعانه'
  };
  return labels[type] || type || '';
}

function accountingScopeLabel(scope) {
  const labels = {
    personal: 'شخصی',
    business: 'کاری',
    unknown: 'نامشخص'
  };
  return labels[scope] || scope || '';
}

function normalizeCurrencyLabel(currency) {
  const normalized = String(currency || '').toUpperCase();
  if (normalized === 'IRR' || normalized === 'RIAL') return 'ریال';
  if (normalized === 'TOMAN' || normalized === 'TOMAN_DEFAULT') return 'تومان';
  if (normalized === 'USD') return 'دلار';
  if (normalized === 'RUB') return 'روبل';
  return currency || '';
}

function formatPlainNumber(value) {
  const number = Number(String(value || '').replace(/,/g, ''));
  if (!Number.isFinite(number) || number === 0) return value || '';
  return number.toLocaleString('fa-IR');
}

function jalaliDate(date) {
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch {
    return tehranDate();
  }
}

function tehranTime(date) {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

function inferCurrencyFromDisplay(display = '') {
  if (/ریال/.test(display)) return 'RIAL';
  if (/تومان|تومن/.test(display)) return 'TOMAN';
  return 'TOMAN_DEFAULT';
}

function inferOriginalAmount(amountRial, currency) {
  const amount = Number(amountRial || 0);
  if (!amount) return '';
  return currency === 'RIAL' ? amount : Math.round(amount / 10);
}

function normalizeScopeAndProject(scope, businessProject = '') {
  if (scope === 'export' || scope === 'agriculture' || scope === 'livestock') {
    return { scope: 'business', business_project: businessProject || scope };
  }
  if (scope === 'business') return { scope: 'business', business_project: businessProject || '' };
  if (scope === 'personal') return { scope: 'personal', business_project: '' };
  return { scope: scope || '', business_project: businessProject || '' };
}
