// ============================================
// sheets.js - English sheet names + routed data model
// ============================================

import { ACCOUNTING_CORE_HEADERS } from './accountingConfig.js';
import {
  accountingEntryRow,
  normalizeRecord,
  reminderRow
} from './rowBuilders.js';
import { getAccessToken } from './sheetsAuth.js';
import { buildSheetPresentationRequests } from './sheetPresentation.js';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

const SHEETS = {
  ACCOUNTING_ENTRIES: 'AccountingEntries',
  PERSONAL_EXPENSES: 'PersonalExpenses',
  BUSINESS_EXPENSES: 'BusinessExpenses',
  INCOME: 'Income',
  DEBTS: 'Debts',
  RECEIVABLES: 'Receivables',
  REMINDERS: 'Reminders',
  LOGS: 'Logs',
  AUDIT_TRAIL: 'AuditTrail'
};

const LEGACY_HEADERS = {
  [SHEETS.ACCOUNTING_ENTRIES]: [
    'تاریخ', 'ساعت', 'نوع تراکنش', 'دسته‌بندی', 'شرح', 'مبلغ',
    'واحد پول', 'حساب', 'حوزه', 'طرف حساب', 'پروژه', 'وضعیت', 'کد پیگیری'
  ],
  [SHEETS.PERSONAL_EXPENSES]: [
    'date', 'account_scope', 'type', 'amount_rial', 'currency_original',
    'amount_original', 'category', 'description', 'person', 'business_project',
    'raw_text', 'confidence', 'created_at', 'status'
  ],
  [SHEETS.BUSINESS_EXPENSES]: [
    'date', 'account_scope', 'type', 'amount_rial', 'currency_original',
    'amount_original', 'category', 'description', 'person', 'business_project',
    'raw_text', 'confidence', 'created_at', 'status'
  ],
  [SHEETS.INCOME]: [
    'date', 'account_scope', 'amount_rial', 'currency_original', 'amount_original',
    'category', 'description', 'person', 'customer_name', 'business_project',
    'raw_text', 'confidence', 'created_at'
  ],
  [SHEETS.DEBTS]: [
    'date', 'person', 'amount_rial', 'description', 'due_date', 'status',
    'paid_amount_rial', 'remaining_amount_rial', 'raw_text', 'created_at'
  ],
  [SHEETS.RECEIVABLES]: [
    'date', 'person', 'amount_rial', 'description', 'due_date', 'status',
    'paid_amount_rial', 'remaining_amount_rial', 'raw_text', 'created_at'
  ],
  [SHEETS.REMINDERS]: [
    'کد یادآوری', 'عنوان / کار', 'شخص', 'تاریخ و ساعت یادآوری', 'توضیحات', 'وضعیت', 'متن اصلی', 'زمان ثبت'
  ],
  [SHEETS.LOGS]: [
    'timestamp', 'raw_text', 'parser_used', 'result_json', 'error', 'confidence'
  ],
  [SHEETS.AUDIT_TRAIL]: [
    'timestamp', 'action', 'record_type', 'record_id', 'old_value', 'new_value', 'raw_user_command'
  ]
};

const HEADERS = {
  ...LEGACY_HEADERS,
  ...ACCOUNTING_CORE_HEADERS
};

const ensuredWorkbooks = new Set();

// ─── PEM Parser ───────────────────────────────────────────────

// ─── Workbook Setup ──────────────────────────────────────────

async function ensureWorkbook(token, sheetId) {
  if (ensuredWorkbooks.has(sheetId)) return;

  const metaRes = await fetch(
    `${SHEETS_API}/${sheetId}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metaRes.ok) throw new Error('Sheets metadata failed: ' + await metaRes.text());

  const metadata = await metaRes.json();
  const existing = new Set((metadata.sheets || []).map(sheet => sheet.properties.title));
  const missing = Object.keys(HEADERS).filter(sheetName => !existing.has(sheetName));

  if (missing.length) {
    const addRes = await fetch(`${SHEETS_API}/${sheetId}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: missing.map(title => ({ addSheet: { properties: { title } } }))
      })
    });
    if (!addRes.ok) throw new Error('Sheets addSheet failed: ' + await addRes.text());
  }

  for (const [sheetName, headers] of Object.entries(HEADERS)) {
    await writeHeaders(token, sheetId, sheetName, headers);
  }

  ensuredWorkbooks.add(sheetId);
}

async function writeHeaders(token, sheetId, sheetName, headers) {
  const range = `${encodeURIComponent(sheetName)}!A1:${columnLetter(headers.length)}1`;
  const res = await fetch(
    `${SHEETS_API}/${sheetId}/values/${range}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [headers] })
    }
  );
  if (!res.ok) throw new Error(`Sheets header failed (${sheetName}): ` + await res.text());
}

function columnLetter(index) {
  let n = index;
  let out = '';
  while (n > 0) {
    const mod = (n - 1) % 26;
    out = String.fromCharCode(65 + mod) + out;
    n = Math.floor((n - mod) / 26);
  }
  return out;
}

// ─── Sheet Helpers ────────────────────────────────────────────

async function appendRow(token, sheetId, sheetName, row) {
  const res = await fetch(
    `${SHEETS_API}/${sheetId}/values/${encodeURIComponent(sheetName)}!A:ZZ:append?valueInputOption=USER_ENTERED`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] })
    }
  );
  if (!res.ok) throw new Error('Sheets append failed: ' + await res.text());
  return res.json();
}

async function readSheet(token, sheetId, sheetName) {
  const res = await fetch(
    `${SHEETS_API}/${sheetId}/values/${encodeURIComponent(sheetName)}!A:ZZ`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) throw new Error(`Sheets read failed (${sheetName}): ` + await res.text());
  const data = await res.json();
  return data.values || [];
}

async function updateRow(token, sheetId, sheetName, rowNumber, row) {
  const range = `${encodeURIComponent(sheetName)}!A${rowNumber}:${columnLetter(row.length)}${rowNumber}`;
  const res = await fetch(
    `${SHEETS_API}/${sheetId}/values/${range}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] })
    }
  );
  if (!res.ok) throw new Error(`Sheets update failed (${sheetName} row ${rowNumber}): ` + await res.text());
}

export function getSheetHeaders(sheetName) {
  return HEADERS[sheetName] || [];
}

export function getAccountingCoreSheetNames() {
  return Object.keys(ACCOUNTING_CORE_HEADERS);
}

export async function ensureAllSheets(env) {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;
  await ensureWorkbook(token, sheetId);
  return Object.keys(HEADERS);
}

export async function listSheetTitles(env) {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;
  const metaRes = await fetch(
    `${SHEETS_API}/${sheetId}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metaRes.ok) throw new Error('Sheets metadata failed: ' + await metaRes.text());
  const metadata = await metaRes.json();
  return (metadata.sheets || []).map(sheet => sheet.properties.title);
}

export async function formatSheetPresentation(env, sheetName, headers = getSheetHeaders(sheetName)) {
  const token = await getAccessToken(env);
  const spreadsheetId = env.GOOGLE_SHEET_ID;
  const sheetMeta = await getSheetMetadataByTitle(token, spreadsheetId, sheetName);
  if (!sheetMeta) throw new Error(`Sheet not found for formatting: ${sheetName}`);

  const requests = buildSheetPresentationRequests(sheetMeta.sheetId, headers);
  if (!requests.length) return { sheet: sheetName, formatted: false, requests: 0 };

  const res = await fetch(`${SHEETS_API}/${spreadsheetId}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests })
  });
  if (!res.ok) throw new Error(`Sheets format failed (${sheetName}): ` + await res.text());

  return { sheet: sheetName, formatted: true, requests: requests.length };
}

export async function appendSheetRow(env, sheetName, row) {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;
  await ensureWorkbook(token, sheetId);
  return appendRow(token, sheetId, sheetName, row);
}

export async function appendSheetRowNoEnsure(env, sheetName, row, requestContext = null) {
  const token = await getAccessToken(env, requestContext);
  const sheetId = env.GOOGLE_SHEET_ID;
  return appendRow(token, sheetId, sheetName, row);
}

export async function readSheetRows(env, sheetName) {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;
  await ensureWorkbook(token, sheetId);
  return readSheet(token, sheetId, sheetName);
}

export async function readSheetRowsNoEnsure(env, sheetName, requestContext = null) {
  const token = await getAccessToken(env, requestContext);
  const sheetId = env.GOOGLE_SHEET_ID;
  return readSheet(token, sheetId, sheetName);
}

export async function updateSheetRowByNumber(env, sheetName, rowNumber, row) {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;
  await ensureWorkbook(token, sheetId);
  await updateRow(token, sheetId, sheetName, rowNumber, row);
}

export async function updateSheetRowByNumberNoEnsure(env, sheetName, rowNumber, row, requestContext = null) {
  const token = await getAccessToken(env, requestContext);
  const sheetId = env.GOOGLE_SHEET_ID;
  await updateRow(token, sheetId, sheetName, rowNumber, row);
}

async function getSheetMetadataByTitle(token, spreadsheetId, sheetName) {
  const metaRes = await fetch(
    `${SHEETS_API}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metaRes.ok) throw new Error('Sheets metadata failed: ' + await metaRes.text());
  const metadata = await metaRes.json();
  return (metadata.sheets || [])
    .map(sheet => sheet.properties)
    .find(properties => properties.title === sheetName) || null;
}

async function logAudit(token, sheetId, action, recordType, recordId, oldValue, newValue, rawCommand) {
  await appendRow(token, sheetId, SHEETS.AUDIT_TRAIL, [
    new Date().toISOString(),
    action,
    recordType || '',
    recordId || '',
    oldValue || '',
    newValue || '',
    rawCommand || ''
  ]);
}

// ─── Save ─────────────────────────────────────────────────────

export async function saveToSheets(env, data) {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;
  await ensureWorkbook(token, sheetId);

  const record = normalizeRecord(data);
  const recordId = `${record.type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (record.type === 'expense') {
    const sheetName = expenseSheetForScope(record.account_scope);
    await appendRow(token, sheetId, sheetName, expenseRow(record));
  } else if (record.type === 'income') {
    await appendRow(token, sheetId, SHEETS.INCOME, incomeRow(record));
  } else if (record.type === 'debt') {
    await appendRow(token, sheetId, SHEETS.DEBTS, debtRow(record));
  } else if (record.type === 'receivable') {
    await appendRow(token, sheetId, SHEETS.RECEIVABLES, debtRow(record));
  } else if (record.type === 'reminder') {
    await appendRow(token, sheetId, SHEETS.REMINDERS, reminderRow(record));
  } else {
    throw new Error(`Unsupported record type: ${record.type}`);
  }

  await logAudit(token, sheetId, 'CREATE', record.type, recordId, '', JSON.stringify(record), record.raw_text);
  console.log('Saved:', record.type, record.amount_display || record.description || '');
}

export async function saveAccountingEntry(env, data, context = {}) {
  const record = normalizeRecord(data);
  await appendSheetRowNoEnsure(env, SHEETS.ACCOUNTING_ENTRIES, accountingEntryRow(record, context));
  return {
    sheet: SHEETS.ACCOUNTING_ENTRIES,
    status: 'shadow',
    trace_id: context.traceId || ''
  };
}

export async function saveCleanAccountingEntry(env, data, context = {}) {
  return saveAccountingEntry(env, data, context);
}

export async function saveReminderEntry(env, data) {
  const record = normalizeRecord({ ...data, type: 'reminder' });
  await appendSheetRowNoEnsure(env, SHEETS.REMINDERS, reminderRow(record));
  return {
    sheet: SHEETS.REMINDERS,
    status: record.status
  };
}

export async function logToSheets(env, rawText, parserUsed, result, error = '', confidence = 0) {
  try {
    const token = await getAccessToken(env);
    const sheetId = env.GOOGLE_SHEET_ID;
    await appendRow(token, sheetId, SHEETS.LOGS, [
      new Date().toISOString(),
      rawText || '',
      parserUsed || '',
      safeJson(result),
      error || '',
      confidence || ''
    ]);
  } catch (err) {
    console.error('Logs write failed:', err.message);
  }
}

function expenseSheetForScope(scope) {
  if (scope === 'personal') return SHEETS.PERSONAL_EXPENSES;
  if (scope === 'business') return SHEETS.BUSINESS_EXPENSES;
  throw new Error('Expense account_scope is required before saving.');
}

function expenseRow(record) {
  return [
    record.date,
    record.account_scope,
    record.type,
    record.amount_rial,
    record.currency_original,
    record.amount_original,
    record.category,
    record.description,
    record.person,
    record.business_project,
    record.raw_text,
    record.confidence,
    record.created_at,
    record.status
  ];
}

function incomeRow(record) {
  return [
    record.date,
    record.account_scope || 'personal',
    record.amount_rial,
    record.currency_original,
    record.amount_original,
    record.category,
    record.description,
    record.person,
    record.customer_name,
    record.business_project,
    record.raw_text,
    record.confidence,
    record.created_at
  ];
}

function debtRow(record) {
  return [
    record.date,
    record.person,
    record.amount_rial,
    record.description,
    record.due_date,
    record.status,
    record.paid_amount_rial,
    record.remaining_amount_rial,
    record.raw_text,
    record.created_at
  ];
}

// ─── Reports ──────────────────────────────────────────────────

export async function getReport(env, period = 'daily', scope = 'all', reportType = 'summary', businessProject = '') {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;

  try {
  if (reportType === 'debts') return getBalanceListReport(token, sheetId, SHEETS.DEBTS, 'بدهی');
  if (reportType === 'receivables') return getBalanceListReport(token, sheetId, SHEETS.RECEIVABLES, 'طلب');

  const normalizedReport = normalizeReportScope(scope, businessProject);
  const expenses = await readExpenses(token, sheetId, period, normalizedReport.scope, normalizedReport.business_project);
  if (reportType === 'expenses') return formatExpenseReport(expenses, period, normalizedReport.scope, normalizedReport.business_project);

  const incomes = await readIncomes(token, sheetId, period, normalizedReport.scope, normalizedReport.business_project);
  const totalExpense = sumColumn(expenses, 3);
  const totalIncome = sumColumn(incomes, 2);
  const balance = totalIncome - totalExpense;

  const cats = {};
  expenses.forEach(row => {
    const category = row[6] || 'misc';
    cats[category] = (cats[category] || 0) + (parseFloat(row[3]) || 0);
  });

  let report = `📊 گزارش ${periodLabel(period)}${scopeLabel(normalizedReport.scope, normalizedReport.business_project)}\n${'─'.repeat(28)}\n`;
  report += `💰 درآمد: ${formatMoney(totalIncome)}\n`;
  report += `💸 هزینه: ${formatMoney(totalExpense)}\n`;
  report += `${balance >= 0 ? '✅' : '❌'} مانده: ${formatMoney(balance)}\n`;

  if (Object.keys(cats).length) {
    report += '\n🏷️ دسته‌بندی:\n';
    Object.entries(cats).sort((a, b) => b[1] - a[1]).forEach(([category, amount]) => {
      report += `  • ${categoryLabel(category)}: ${formatMoney(amount)}\n`;
    });
  }

  report += await debtSummary(token, sheetId);
  return report;
  } catch (err) {
    if (isSheetReadFailure(err)) return formatReadOnlySheetError(err);
    throw err;
  }
}

export async function searchTransactions(env, query) {
  const token = await getAccessToken(env);
  const sheetId = env.GOOGLE_SHEET_ID;

  const sources = [
    { sheet: SHEETS.PERSONAL_EXPENSES, type: 'هزینه شخصی', amountIndex: 3, descIndex: 7, dateIndex: 0 },
    { sheet: SHEETS.BUSINESS_EXPENSES, type: 'هزینه کاری', amountIndex: 3, descIndex: 7, dateIndex: 0 },
    { sheet: SHEETS.INCOME, type: 'درآمد', amountIndex: 2, descIndex: 6, dateIndex: 0 },
    { sheet: SHEETS.DEBTS, type: 'بدهی', amountIndex: 2, descIndex: 3, dateIndex: 0 },
    { sheet: SHEETS.RECEIVABLES, type: 'طلب', amountIndex: 2, descIndex: 3, dateIndex: 0 }
  ];

  const results = [];
  try {
    for (const source of sources) {
      const rows = (await readSheet(token, sheetId, source.sheet)).slice(1);
      rows
        .filter(row => row.some(cell => String(cell || '').includes(query)))
        .forEach(row => results.push({
          date: row[source.dateIndex],
          type: source.type,
          amount: row[source.amountIndex],
          description: row[source.descIndex]
        }));
    }
  } catch (err) {
    if (isSheetReadFailure(err)) return formatReadOnlySheetError(err);
    throw err;
  }

  if (!results.length) return `🔍 نتیجه‌ای برای "${query}" یافت نشد.`;

  let out = `🔍 نتایج "${query}":\n\n`;
  results.slice(0, 10).forEach((result, index) => {
    out += `${index + 1}. ${result.date} | ${result.type} | ${formatMoney(result.amount)} | ${result.description || ''}\n`;
  });
  if (results.length > 10) out += `\n... و ${results.length - 10} مورد دیگر`;
  return out;
}

function isSheetReadFailure(err) {
  return String(err?.message || '').startsWith('Sheets read failed');
}

function formatReadOnlySheetError(err) {
  const sheetName = String(err?.message || '').match(/Sheets read failed \(([^)]+)\)/)?.[1] || '';
  const suffix = sheetName ? `\n\nشیت: ${sheetName}` : '';
  return `شیت مورد نیاز برای گزارش پیدا نشد یا قابل خواندن نیست. لطفاً ابتدا راه‌اندازی شیت‌ها را با دستور تأییدشده انجام دهید.${suffix}`;
}

async function readExpenses(token, sheetId, period, scope, businessProject = '') {
  const rows = [];

  if (scope === 'all' || scope === 'personal') {
    const personalRows = (await readSheet(token, sheetId, SHEETS.PERSONAL_EXPENSES)).slice(1)
      .filter(row => matchPeriod(row[0], period) && isActive(row[13]));
    rows.push(...personalRows);
  }

  if (scope === 'all' || scope === 'business') {
    const businessRows = (await readSheet(token, sheetId, SHEETS.BUSINESS_EXPENSES)).slice(1)
      .filter(row => matchPeriod(row[0], period) && isActive(row[13]))
      .filter(row => scope === 'all' || isBusinessScope(row[1]))
      .filter(row => !businessProject || row[9] === businessProject || row[1] === businessProject);
    rows.push(...businessRows);
  }

  return rows;
}

async function readIncomes(token, sheetId, period, scope, businessProject = '') {
  return (await readSheet(token, sheetId, SHEETS.INCOME)).slice(1)
    .filter(row => matchPeriod(row[0], period))
    .filter(row => scope === 'all' || row[1] === scope || (scope === 'business' && isBusinessScope(row[1])))
    .filter(row => !businessProject || row[9] === businessProject || row[1] === businessProject);
}

async function getBalanceListReport(token, sheetId, sheetName, label) {
  const rows = (await readSheet(token, sheetId, sheetName)).slice(1)
    .filter(row => isActive(row[5]) && (parseFloat(row[7]) || parseFloat(row[2]) || 0) > 0);
  const total = rows.reduce((sum, row) => sum + (parseFloat(row[7]) || parseFloat(row[2]) || 0), 0);

  if (!rows.length) return `✅ ${label} فعالی ثبت نشده.`;

  let report = `📋 ${label}‌ها\n${'─'.repeat(20)}\n`;
  rows.slice(0, 15).forEach((row, index) => {
    report += `${index + 1}. ${row[1] || 'بدون نام'} | ${formatMoney(row[7] || row[2])} | ${row[3] || ''}\n`;
  });
  report += `\nجمع: ${formatMoney(total)}`;
  return report;
}

async function debtSummary(token, sheetId) {
  const debtRows = (await readSheet(token, sheetId, SHEETS.DEBTS)).slice(1).filter(row => isActive(row[5]));
  const recRows = (await readSheet(token, sheetId, SHEETS.RECEIVABLES)).slice(1).filter(row => isActive(row[5]));
  let text = '';

  if (debtRows.length) {
    const total = debtRows.reduce((sum, row) => sum + (parseFloat(row[7]) || parseFloat(row[2]) || 0), 0);
    text += `\n📤 بدهی: ${formatMoney(total)} (${debtRows.length} مورد)\n`;
  }
  if (recRows.length) {
    const total = recRows.reduce((sum, row) => sum + (parseFloat(row[7]) || parseFloat(row[2]) || 0), 0);
    text += `📥 طلب: ${formatMoney(total)} (${recRows.length} مورد)\n`;
  }

  return text;
}

function formatExpenseReport(expenses, period, scope, businessProject = '') {
  if (!expenses.length) return `برای ${periodLabel(period)}${scopeLabel(scope, businessProject)} هزینه‌ای ثبت نشده.`;
  const total = sumColumn(expenses, 3);
  let report = `💸 هزینه‌ها ${periodLabel(period)}${scopeLabel(scope, businessProject)}\n${'─'.repeat(24)}\n`;
  expenses.slice(0, 15).forEach((row, index) => {
    report += `${index + 1}. ${row[0]} | ${formatMoney(row[3])} | ${categoryLabel(row[6])} | ${row[7] || ''}\n`;
  });
  report += `\nجمع: ${formatMoney(total)}`;
  return report;
}

function matchPeriod(dateValue, period) {
  if (!period || period === 'all') return true;
  const today = tehranDate();
  if (period === 'daily') return dateValue === today;
  if (period === 'monthly') return String(dateValue || '').startsWith(today.slice(0, 7));
  return true;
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

function periodLabel(period) {
  if (period === 'daily') return 'امروز';
  if (period === 'monthly') return 'این ماه';
  return 'کل';
}

function scopeLabel(scope, businessProject = '') {
  const labels = {
    personal: ' (شخصی)',
    business: ' (کاری)'
  };
  const project = businessProject ? ` - ${businessProjectLabel(businessProject)}` : '';
  return `${labels[scope] || ''}${project}`;
}

function businessProjectLabel(project) {
  const labels = {
    export: 'صادرات',
    agriculture: 'کشاورزی',
    livestock: 'دامداری',
    sorting: 'سورتینگ',
    transportation: 'حمل‌ونقل',
    cold_storage: 'سردخانه',
    packing: 'بسته‌بندی',
    trade: 'تجارت',
    company: 'شرکت'
  };
  return labels[project] || project;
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

function formatMoney(rial) {
  const amount = parseFloat(rial) || 0;
  return `${(amount / 10).toLocaleString('fa-IR')} تومان`;
}

function sumColumn(rows, index) {
  return rows.reduce((sum, row) => sum + (parseFloat(row[index]) || 0), 0);
}

function isActive(status) {
  return !status || status === 'active' || status === 'فعال';
}

function isBusinessScope(scope) {
  return ['business', 'export', 'agriculture', 'livestock'].includes(scope);
}

function safeJson(value) {
  try {
    return JSON.stringify(value || {});
  } catch {
    return String(value || '');
  }
}

function normalizeReportScope(scope, businessProject = '') {
  if (scope === 'export' || scope === 'agriculture' || scope === 'livestock') {
    return { scope: 'business', business_project: businessProject || scope };
  }
  return { scope: scope || 'all', business_project: businessProject || '' };
}
