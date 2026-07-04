import {
  isReminderAction,
  normalizeReminderTaskText,
  splitReminderTaskAndDetails
} from './reminderTextParser.js';

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

const CURRENCY = {
  TOMAN: 'TOMAN',
  RIAL: 'RIAL',
  UNKNOWN: 'UNKNOWN',
  TOMAN_DEFAULT: 'TOMAN_DEFAULT'
};

const CATEGORY_RULES = [
  { category: 'agriculture', keywords: ['کارگر زمین', 'آبیاری', 'آبپاش', 'کود', 'سم', 'زمین', 'بذر', 'برداشت', 'محصول'] },
  { category: 'livestock', keywords: ['واکسن دام', 'خوراک دام', 'گوسفند', 'دام', 'علوفه', 'جو', 'کاه', 'دامپزشک'] },
  { category: 'cold_storage', keywords: ['سردخانه'] },
  { category: 'packing', keywords: ['کارتن', 'سبد', 'پالت', 'بسته بندی', 'بسته‌بندی'] },
  { category: 'transport', keywords: ['کرایه بار', 'کرایه ماشین', 'راننده', 'کامیون', 'حمل', 'باربری'] },
  { category: 'export', keywords: ['ترخیص', 'گمرک', 'سورتینگ', 'محموله', 'صادرات'] },
  { category: 'food', keywords: ['پنیر', 'نان', 'نون', 'برنج', 'مرغ', 'گوشت', 'میوه', 'آب معدنی', 'نوشابه', 'غذا', 'ناهار', 'شام', 'صبحانه', 'رستوران', 'کافه'] },
  { category: 'fuel', keywords: ['بنزین', 'بنزين', 'گازوئیل', 'سوخت', 'fuel', 'benzin', 'benzine', 'gasoline', 'diesel'] },
  { category: 'medical', keywords: ['بیمارستان', 'درمان', 'دکتر', 'پزشک', 'دارو', 'دندانپزشکی', 'دندان پزشک'] },
  { category: 'rent', keywords: ['اجاره', 'کرایه'] },
  { category: 'telecom', keywords: ['اینترنت', 'شارژ', 'موبایل', 'تلفن'] },
  { category: 'clothing', keywords: ['لباس', 'کفش', 'پوشاک'] },
  { category: 'labor', keywords: ['کارگر', 'حقوق', 'دستمزد', 'مزد'] },
  { category: 'purchase_goods', keywords: ['خرید کالا', 'خرید محصول', 'کالای خریداری'] }
];

const SCOPE_RULES = [
  { scope: 'business', keywords: ['کارگر زمین', 'کارگرها', 'کشاورزی', 'آبیاری', 'آبپاش', 'کود', 'سم', 'زمین', 'بذر', 'برداشت', 'محصول'] },
  { scope: 'business', keywords: ['دامداری', 'واکسن دام', 'خوراک دام', 'گوسفند', 'دام', 'علوفه', 'جو', 'کاه', 'دامپزشک'] },
  { scope: 'business', keywords: ['برای آقای', 'به حساب', 'برای کار', 'بابت کار', 'برای پروژه', 'برای بار', 'کرایه بار', 'صادرات', 'کارگاه', 'بار', 'راننده', 'سردخانه', 'مشتری', 'کشاورز', 'مزرعه', 'پالت', 'ترخیص', 'گمرک', 'سبد', 'سورتینگ', 'کامیون', 'محموله', 'بسته بندی', 'بسته‌بندی', 'شرکت', 'تجارت', 'تجاری', 'کاری'] },
  { scope: 'personal', keywords: ['شخصی', 'خانه', 'خونه', 'پنیر', 'نان', 'نون', 'برنج', 'مرغ', 'گوشت', 'میوه', 'آب معدنی', 'نوشابه', 'ناهار', 'شام', 'غذا', 'رستوران', 'دکتر', 'دارو', 'درمان', 'دندانپزشکی', 'لباس', 'بنزین', 'اینترنت', 'شارژ', 'موبایل', 'اجاره', 'کرایه'] }
];

const BUSINESS_PROJECT_RULES = [
  { project: 'export', keywords: ['صادرات', 'ترخیص', 'گمرک', 'محموله'] },
  { project: 'agriculture', keywords: ['کارگر زمین', 'کشاورزی', 'آبیاری', 'آبپاش', 'کود', 'سم', 'زمین', 'بذر', 'برداشت', 'محصول'] },
  { project: 'livestock', keywords: ['دامداری', 'واکسن دام', 'خوراک دام', 'گوسفند', 'دام', 'علوفه', 'جو', 'کاه', 'دامپزشک'] },
  { project: 'sorting', keywords: ['کارگاه سورتینگ', 'سورتینگ'] },
  { project: 'transportation', keywords: ['کرایه بار', 'راننده', 'کامیون', 'حمل', 'باربری', 'بار'] },
  { project: 'cold_storage', keywords: ['سردخانه'] },
  { project: 'packing', keywords: ['بسته بندی', 'بسته‌بندی', 'کارتن', 'سبد', 'پالت'] },
  { project: 'trade', keywords: ['تجارت', 'تجاری', 'بازرگانی'] },
  { project: 'company', keywords: ['شرکت', 'اداری'] }
];

const NUMBER_WORDS = {
  صفر: 0,
  یک: 1,
  يه: 1,
  یه: 1,
  دو: 2,
  سه: 3,
  چهار: 4,
  پنج: 5,
  شش: 6,
  شیش: 6,
  هفت: 7,
  هشت: 8,
  نه: 9,
  ده: 10,
  یازده: 11,
  دوازده: 12,
  سیزده: 13,
  چهارده: 14,
  پانزده: 15,
  شانزده: 16,
  هفده: 17,
  هجده: 18,
  نوزده: 19,
  بیست: 20,
  سی: 30,
  چهل: 40,
  پنجاه: 50,
  شصت: 60,
  شست: 60,
  هفتاد: 70,
  هشتاد: 80,
  نود: 90,
  صد: 100,
  یکصد: 100,
  دویست: 200,
  سیصد: 300,
  چهارصد: 400,
  پانصد: 500,
  ششصد: 600,
  هفتصد: 700,
  هشتصد: 800,
  نهصد: 900
};

const MULTIPLIERS = {
  هزار: 1000,
  میلیون: 1000000,
  میلیارد: 1000000000
};

const CURRENCY_WORD_TOKENS = new Set([
  '\u062a\u0648\u0645\u0627\u0646',
  '\u062a\u0648\u0645\u0646',
  '\u062a\u0648\u0645\u0646\u06cc',
  '\u0631\u06cc\u0627\u0644'
]);

const TOMAN_WORD_TOKENS = new Set([
  '\u062a\u0648\u0645\u0627\u0646',
  '\u062a\u0648\u0645\u0646',
  '\u062a\u0648\u0645\u0646\u06cc'
]);

const DESCRIPTION_REMOVE_TERMS = [
  '\u062e\u0631\u062c \u06a9\u0631\u062f\u0645',
  '\u0647\u0632\u06cc\u0646\u0647 \u06a9\u0631\u062f\u0645',
  '\u067e\u0631\u062f\u0627\u062e\u062a \u06a9\u0631\u062f\u0645',
  '\u0648\u0627\u0631\u06cc\u0632 \u06a9\u0631\u062f\u0645',
  '\u0627\u0646\u062a\u0642\u0627\u0644 \u062f\u0627\u062f\u0645',
  '\u062d\u0633\u0627\u0628 \u06a9\u0631\u062f\u0645',
  '\u062a\u0633\u0648\u06cc\u0647 \u06a9\u0631\u062f\u0645',
  '\u062f\u0631\u06cc\u0627\u0641\u062a \u06a9\u0631\u062f\u0645',
  '\u062f\u0627\u062f\u0645',
  '\u062e\u0631\u06cc\u062f\u0645',
  '\u06af\u0631\u0641\u062a\u0645',
  '\u0628\u0631\u0627\u06cc',
  '\u062a\u0648\u0645\u0627\u0646',
  '\u062a\u0648\u0645\u0646',
  '\u062a\u0648\u0645\u0646\u06cc',
  '\u0631\u06cc\u0627\u0644',
  '\u0647\u0632\u0627\u0631',
  '\u0645\u06cc\u0644\u06cc\u0648\u0646',
  '\u0645\u06cc\u0644\u06cc\u0627\u0631\u062f',
  '\u062a'
];

export function parseWithRules(text) {
  const input = normalizeInput(text);
  if (!input.normalizedText) {
    return buildRuleResult([], 0, 'empty', { unsupportedReason: 'empty' });
  }

  const intent = detectIntent(input);
  const result = parseByIntent(intent, input);
  return finalizeRuleResult(result);
}

function normalizeInput(text) {
  const rawText = String(text || '').trim();
  return {
    rawText,
    normalizedText: normalizeText(rawText)
  };
}

function detectIntent({ normalizedText, rawText }) {
  const report = detectReport(normalizedText, rawText);
  if (report) return { kind: 'report', payload: report };

  if (isReminderAction(normalizedText)) return { kind: 'reminder' };

  const type = detectType(normalizedText);
  if (type !== 'unknown') return { kind: 'financial', payload: { type } };
  if (findAmountCandidates(normalizedText).length) return { kind: 'financial', payload: { type: 'expense' } };

  return { kind: 'unknown' };
}

function parseByIntent(intent, { normalizedText, rawText }) {
  switch (intent.kind) {
    case 'report':
      return buildRuleResult([intent.payload], intent.payload.confidence, 'report');
    case 'reminder': {
      const reminder = parseReminderEvent(normalizedText, rawText, extractSharedContext(normalizedText));
      return buildRuleResult([reminder], reminder.confidence, 'reminder');
    }
    case 'financial':
      return parseFinancialMessage(normalizedText, rawText);
    default:
      return buildRuleResult([], 0.25, 'no_simple_financial_intent', { unsupportedReason: 'no_financial_intent' });
  }
}

function parseFinancialMessage(normalizedText, rawText) {
  if (isMultiTransactionCandidate(normalizedText)) {
    const multiEvent = parseMultiEventWithRules(normalizedText, rawText);
    if (multiEvent) return multiEvent;
  }
  return parseSingleFinancialEvent(normalizedText, rawText);
}

function finalizeRuleResult(result) {
  if (!result || typeof result !== 'object') {
    return buildRuleResult([], 0, 'no_simple_financial_intent', { unsupportedReason: 'no_financial_intent' });
  }

  if (!result.parser_used) result.parser_used = 'rules';
  if (result.reason === 'no_simple_financial_intent' && !result.unsupported_reason) {
    result.unsupported_reason = 'no_financial_intent';
  }

  return result;
}

function parseSingleFinancialEvent(normalizedText, rawText, sharedContext = {}) {
  const allocation = detectCounterpartyProjectAllocation(normalizedText);
  const type = allocation.type_override || detectType(normalizedText);
  const amount = parseAmount(normalizedText);

  if (!type || type === 'unknown') {
    return buildRuleResult([], 0.25, 'no_simple_financial_intent', { unsupportedReason: 'no_financial_intent' });
  }

  if (!amount) {
    if (allocation.needs_clarification) {
      return buildRuleResult([buildAllocationClarification(allocation, normalizedText, rawText)], 0.48, 'allocation_needs_clarification', { requiresClarification: true });
    }
    return buildRuleResult([], 0.25, 'no_simple_financial_intent', { unsupportedReason: 'no_financial_intent' });
  }

  const category = resolveCategory(normalizedText, allocation);
  const accountScope = resolveAccountScope(normalizedText, allocation, type);
  const currency = resolveCurrency(normalizedText, amount, type, category, accountScope);
  const amountRial = normalizeToRial(amount.amount, currency);

  if (!amountRial) {
    return buildRuleResult([], 0.35, 'ambiguous_currency', { requiresClarification: true });
  }

  const item = buildFinancialItem({
    type,
    amount,
    amountRial,
    category,
    accountScope,
    allocation,
    normalizedText,
    rawText,
    sharedContext
  });

  if (allocation.needs_clarification) {
    item.needs_clarification = true;
    item.clarification_question = allocation.clarification_question;
  }

  item.confidence = calculateConfidence({
    ...item,
    currency_explicit: amount.currency !== CURRENCY.UNKNOWN,
    category_confidence: category.confidence,
    scope_confidence: accountScope.confidence,
    amount_confidence: amount.confidence
  });

  return buildRuleResult([item], item.confidence, 'simple_financial_message', clarificationForItem(item));
}

function parseMultiEventWithRules(normalizedText, rawText) {
  if (!isMultiTransactionCandidate(normalizedText)) return null;

  const segments = splitEventSegments(normalizedText);
  if (segments.length < 2) return null;

  const sharedContext = extractSharedContext(normalizedText);
  const items = segments.map(segment => parseMultiEventSegment(segment, sharedContext, rawText));
  const validItems = items.filter(item => item && item.type && item.type !== 'unknown');

  if (validItems.length < 2) return null;

  applyDominantMultiContext(validItems);
  const confidence = averageConfidence(validItems);
  return buildRuleResult(validItems, confidence, 'multi_event');
}

function parseMultiEventSegment(segment, sharedContext, rawText) {
  const result = parseSingleFinancialEvent(segment, segment, sharedContext);
  const item = result.items?.[0];
  if (!item || item.type === 'unknown') return ambiguousItem(segment, rawText);

  item.raw_text = segment;
  item.parser_used = 'rules';
  return item;
}

function isMultiTransactionCandidate(text) {
  return findAmountCandidates(text).length > 1;
}

function resolveCategory(normalizedText, allocation) {
  if (allocation.category) {
    return { category: allocation.category, keyword: allocation.keyword || '', confidence: 0.95 };
  }
  return detectCategory(normalizedText);
}

function resolveAccountScope(normalizedText, allocation, type) {
  if (allocation.force_business) {
    return { scope: 'business', keyword: allocation.keyword || 'counterparty_project', confidence: 0.98 };
  }

  const accountScope = detectAccountScope(normalizedText);
  if (accountScope.scope !== 'unknown') return accountScope;

  if ((type === 'debt' || type === 'receivable') && !accountScope.scope) {
    return { scope: 'personal', keyword: 'default_personal', confidence: 0.6 };
  }

  return accountScope;
}

function resolveCurrency(normalizedText, amount, type, category, accountScope) {
  if (amount.currency !== CURRENCY.UNKNOWN) return amount.currency;
  if (accountScope.scope === 'business' || isCommonFinancialMessage(type, category, accountScope) || hasExpenseCue(normalizedText)) {
    return CURRENCY.TOMAN_DEFAULT;
  }
  return CURRENCY.UNKNOWN;
}

function buildFinancialItem({ type, amount, amountRial, category, accountScope, allocation, normalizedText, rawText, sharedContext }) {
  const scope = accountScope.scope === 'unknown' ? '' : accountScope.scope;
  const item = {
    type,
    amount_rial: amountRial,
    amount_original: amountRial,
    currency_original: CURRENCY.RIAL,
    amount_display: formatAmountDisplay(amountRial, CURRENCY.RIAL),
    category: category.category,
    description: buildDescription(normalizedText, amount),
    person: allocation.counterparty_name || extractPerson(normalizedText, type),
    account_scope: scope,
    business_project: allocation.business_project || detectBusinessProject(normalizedText, scope),
    subcategory: allocation.subcategory || '',
    counterparty_id: allocation.counterparty_id || '',
    counterparty_name: allocation.counterparty_name || '',
    project_id: allocation.project_id || '',
    project_name: allocation.project_name || '',
    billable: Boolean(allocation.billable),
    receivable_created: Boolean(allocation.receivable_created),
    settlement_status: allocation.settlement_status || '',
    entity_id: allocation.counterparty_id || '',
    customer_name: allocation.customer_name || (type === 'income' ? extractCustomerName(normalizedText) : ''),
    supplier_name: '',
    cargo_item: sharedContext.cargo_item || '',
    truck_or_driver: '',
    destination: '',
    date: 'today',
    datetime: '',
    raw_text: rawText,
    parser_used: 'rules',
    needs_clarification: false,
    clarification_question: ''
  };

  applySharedContext(item, sharedContext, normalizedText);

  if ((type === 'expense' || type === 'income') && item.account_scope === 'unknown') {
    item.needs_clarification = true;
    item.clarification_question = 'این مورد شخصی است یا کاری؟';
  }

  if ((type === 'debt' || type === 'receivable') && !item.account_scope) {
    item.needs_clarification = true;
    item.clarification_question = 'شخصی است یا کاری؟';
  }

  return item;
}

function buildAllocationClarification(allocation, normalizedText, rawText) {
  return {
    type: allocation.type_override || 'expense',
    amount_rial: 0,
    amount_original: '',
    currency_original: CURRENCY.UNKNOWN,
    amount_display: '',
    category: allocation.category || 'misc',
    description: rawText || normalizedText,
    person: allocation.counterparty_name || '',
    account_scope: allocation.force_business ? 'business' : 'unknown',
    business_project: allocation.business_project || '',
    subcategory: allocation.subcategory || '',
    counterparty_id: allocation.counterparty_id || '',
    counterparty_name: allocation.counterparty_name || '',
    project_id: allocation.project_id || '',
    project_name: allocation.project_name || '',
    billable: Boolean(allocation.billable),
    receivable_created: Boolean(allocation.receivable_created),
    settlement_status: allocation.settlement_status || '',
    entity_id: allocation.counterparty_id || '',
    customer_name: allocation.customer_name || '',
    supplier_name: '',
    cargo_item: '',
    truck_or_driver: '',
    destination: '',
    date: 'today',
    datetime: '',
    raw_text: rawText || normalizedText,
    parser_used: 'rules',
    needs_clarification: true,
    clarification_question: allocation.clarification_question || 'این پیام نیاز به اطلاعات بیشتری دارد.',
    confidence: 0.48
  };
}

function splitEventSegments(text) {
  const primaryParts = normalizeText(text)
    .split(/\s*[,؛\n]+\s*/)
    .map(part => part.trim())
    .filter(Boolean);

  const parts = [];
  let contextPrefix = '';

  for (const part of primaryParts) {
    if (!hasAmount(part)) {
      contextPrefix = joinText(contextPrefix, part);
      continue;
    }

    const withContext = contextPrefix ? joinText(contextPrefix, part) : part;
    parts.push(...splitPartByConnectors(withContext));
    contextPrefix = '';
  }

  return parts.map(part => part.trim()).filter(Boolean);
}

function splitPartByConnectors(part) {
  const connectors = /\s+(علاوه بر این|یکی هم|یکیش|از طرفی|همچنین|بعدش|بعد|جدا|و|هم)\s+/g;
  const splits = [];
  let start = 0;
  let match;

  while ((match = connectors.exec(part)) !== null) {
    const left = part.slice(start, match.index).trim();
    const right = part.slice(match.index + match[0].length).trim();
    if (hasAmount(left) && hasAmount(right)) {
      if (!isAmountOnlyText(left)) splits.push(left);
      start = match.index + match[0].length;
    }
  }

  const tail = part.slice(start).trim();
  if (tail) splits.push(tail);
  return splits.length ? splits : [part];
}

function isAmountOnlyText(text) {
  const normalizedText = normalizeText(text);
  const remaining = normalizedText
    .replace(/[0-9]+/g, '')
    .replace(/[ -]/g, '')
    .replace(/[
-]/g, '')
    .replace(/[-FFFF]/g, '')
    .replace(/[,\.\s،٬٫]/g, '')
    .replace(/\b(هزار|میلیون|میلیارد|تومان|تومن|ریال|ریالیت|ریالی)\b/g, '')
    .trim();
  return remaining === '';
}

function extractSharedContext(text) {
  const normalizedText = normalizeText(text);
  const firstAmount = firstAmountIndex(normalizedText);
  const prefix = firstAmount > 0 ? normalizedText.slice(0, firstAmount).trim() : '';
  const scopeSource = /^(امروز\s+)?برای\b/.test(prefix) || prefix.includes('صادرات') || prefix.includes('زمین')
    ? prefix
    : '';
  const scopeInfo = scopeSource ? detectAccountScope(scopeSource) : { scope: '', confidence: 0 };
  const scope = scopeInfo.scope === 'unknown' ? '' : scopeInfo.scope;
  const businessProject = scope === 'business'
    ? detectBusinessProject(scopeSource || normalizedText, 'business')
    : '';

  return {
    scope,
    business_project: businessProject,
    cargo_item: extractCargoItem(normalizedText),
    context_text: prefix
  };
}

function applySharedContext(item, context, eventText) {
  if (!context) return;

  const explicitScope = detectAccountScope(eventText);
  if (context.scope && (item.account_scope === 'unknown' || !item.account_scope || explicitScope.confidence < 0.9)) {
    item.account_scope = context.scope;
  }

  if (context.business_project && item.account_scope === 'business') {
    item.business_project = context.business_project;
  }

  if (!item.cargo_item && context.cargo_item) {
    item.cargo_item = context.cargo_item;
  }

  if (item.account_scope === 'business' && item.category === 'rent' && /کرایه/.test(eventText)) {
    item.category = 'transport';
  }
}

function applyDominantMultiContext(items) {
  const businessItems = items.filter(item => item.account_scope === 'business');
  const personalItems = items.filter(item => item.account_scope === 'personal');
  if (!businessItems.length || personalItems.length) return;

  const dominantProject = businessItems.find(item => item.business_project)?.business_project || '';
  const dominantCargo = businessItems.find(item => item.cargo_item)?.cargo_item || '';

  for (const item of items) {
    if ((item.type === 'debt' || item.type === 'receivable' || item.type === 'income') && !item.account_scope) {
      item.account_scope = 'business';
      item.business_project = item.business_project || dominantProject;
      item.cargo_item = item.cargo_item || dominantCargo;
      item.needs_clarification = false;
      item.clarification_question = '';
      item.confidence = Math.max(item.confidence || 0, 0.95);
    }
  }
}

function parseReminderEvent(normalizedText, rawText, sharedContext = {}) {
  if (!isReminderAction(normalizedText)) return null;
  const cleanedRaw = normalizeReminderTaskText(rawText);
  const { task, details } = splitReminderTaskAndDetails(cleanedRaw);
  const description = task || cleanedRaw;

  return {
    type: 'reminder',
    amount_rial: 0,
    amount_original: '',
    currency_original: '',
    amount_display: '',
    category: 'reminder',
    description: description || rawText,
    details: details || '',
    person: '',
    account_scope: sharedContext.scope || '',
    business_project: sharedContext.business_project || '',
    customer_name: '',
    supplier_name: '',
    cargo_item: sharedContext.cargo_item || '',
    truck_or_driver: '',
    destination: '',
    date: 'today',
    datetime: normalizedText,
    raw_text: rawText,
    parser_used: 'rules',
    needs_clarification: false,
    clarification_question: '',
    confidence: 0.88
  };
}

function ambiguousItem(segment, rawText) {
  return {
    type: 'unknown',
    raw_text: segment || rawText,
    parser_used: 'rules',
    needs_clarification: true,
    clarification_question: 'این مورد را واضح‌تر بفرستید.',
    confidence: 0.25
  };
}

function hasAmount(text) {
  return findAmountCandidates(text).length > 0;
}

function firstAmountIndex(text) {
  const normalizedText = normalizeText(text);
  const numeric = normalizedText.search(/\d/);
  const wordIndexes = Object.keys(NUMBER_WORDS)
    .map(word => normalizedText.indexOf(word))
    .filter(index => index >= 0);
  const all = [numeric, ...wordIndexes].filter(index => index >= 0);
  return all.length ? Math.min(...all) : -1;
}

function extractCargoItem(text) {
  const normalizedText = normalizeText(text);
  const patterns = [
    /صادرات\s+([آ-یA-Za-z]+)/,
    /بار\s+([آ-یA-Za-z]+)/,
    /برای\s+([آ-یA-Za-z]+)\s*,/
  ];

  for (const pattern of patterns) {
    const match = normalizedText.match(pattern);
    if (match?.[1] && !['کرایه', 'ماشین', 'راننده', 'کارتن', 'سردخانه'].includes(match[1])) {
      return match[1];
    }
  }
  return '';
}

function averageConfidence(items) {
  const values = items.map(item => Number(item.confidence || 0)).filter(Boolean);
  if (!values.length) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2));
}

function joinText(a, b) {
  return [a, b].filter(Boolean).join(' ').trim();
}

export function parseAmount(text) {
  const normalizedText = normalizeText(text);
  const currency = detectCurrency(normalizedText);
  const candidates = findAmountCandidates(normalizedText);

  if (!candidates.length) return null;

  const candidate = candidates[0];
  return {
    amount: Math.round(candidate.value),
    raw: candidate.raw,
    currency,
    confidence: candidate.confidence
  };
}

export function detectCurrency(text) {
  const normalizedText = normalizeText(text);
  if (/(ریال|ريال)/.test(normalizedText)) return CURRENCY.RIAL;
  if (/(تومان|تومن|تومنی|تومانى)/.test(normalizedText)) return CURRENCY.TOMAN;
  if (/(^|[\s\d])ت($|[\s.,،])/.test(normalizedText)) return CURRENCY.TOMAN;
  return CURRENCY.UNKNOWN;
}

export function normalizeToRial(amount, currency) {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (currency === CURRENCY.RIAL) return Math.round(amount);
  if (currency === CURRENCY.TOMAN || currency === CURRENCY.TOMAN_DEFAULT) return Math.round(amount * 10);
  return 0;
}

export function detectCategory(text) {
  const normalizedText = normalizeText(text);
  for (const rule of CATEGORY_RULES) {
    const keyword = rule.keywords.find(k => normalizedText.includes(k));
    if (keyword) {
      return { category: rule.category, keyword, confidence: keyword.includes(' ') ? 0.95 : 0.85 };
    }
  }
  return { category: 'misc', keyword: '', confidence: 0.35 };
}

export function detectAccountScope(text) {
  const normalizedText = normalizeText(text);

  if (/\b(شخصی|خونه|خانه|خانوادگی|فامیل|خانواده|همسر|دوست)\b/.test(normalizedText)) {
    return { scope: 'personal', keyword: 'شخصی', confidence: 0.98 };
  }

  if (/\b(صادرات|صادراتی|تجاری|کسب و کار|کسب‌وکار|شرکت|شرکتی|اداری|دفتر|حساب|فروش|مشتری|فاکتور|سفارش|پروژه|برای کار|بابت کار|برای پروژه|به حساب|کارگاه|مکان|پروژه)\b/.test(normalizedText)) {
    return { scope: 'business', keyword: 'کاری', confidence: 0.98 };
  }

  if (/\b(کشاورزی|زراعت)\b/.test(normalizedText)) {
    return { scope: 'business', keyword: 'کشاورزی', confidence: 0.98 };
  }
  if (/\b(دامداری|دامپروری)\b/.test(normalizedText)) {
    return { scope: 'business', keyword: 'دامداری', confidence: 0.98 };
  }

  for (const rule of SCOPE_RULES) {
    const keyword = rule.keywords.find(k => normalizedText.includes(k));
    if (keyword) {
      return { scope: rule.scope, keyword, confidence: keyword.includes(' ') ? 0.9 : 0.78 };
    }
  }

  return { scope: 'unknown', keyword: '', confidence: 0.2 };
}

export function calculateConfidence(result) {
  if (!result || result.type === 'unknown') return 0;

  let score = 0.2;
  if (result.amount_rial > 0) score += 0.25;
  if (result.type && result.type !== 'unknown') score += 0.15;
  if (result.category && result.category !== 'misc') score += 0.12;
  if (result.person) score += 0.08;
  if (result.account_scope && result.account_scope !== 'unknown') score += 0.15;
  if (result.currency_explicit) score += 0.1;
  else if (result.currency_original === CURRENCY.TOMAN_DEFAULT) score += 0.03;
  score += Math.min(result.category_confidence || 0, 1) * 0.05;
  score += Math.min(result.scope_confidence || 0, 1) * 0.05;
  score += Math.min(result.amount_confidence || 0, 1) * 0.05;
  if (isPersonBalanceRecord(result)) score += 0.25;
  if (result.needs_clarification) score -= 0.08;

  return Math.max(0, Math.min(0.99, Number(score.toFixed(2))));
}

function isPersonBalanceRecord(result) {
  return (
    (result.type === 'debt' || result.type === 'receivable' || result.type === 'expense_on_behalf') &&
    result.amount_rial > 0 &&
    Boolean(result.person) &&
    (result.currency_original === CURRENCY.TOMAN_DEFAULT || result.currency_original === CURRENCY.TOMAN || result.currency_original === CURRENCY.RIAL)
  );
}

export function validateParsedItem(item, rawText = '', parserUsed = 'unknown') {
  const normalized = { ...(item || {}) };
  const amount = Number(normalized.amount_rial || 0);

  normalized.type = normalized.type || 'unknown';
  normalized.amount_rial = Number.isFinite(amount) ? Math.round(amount) : 0;
  normalized.currency_original = normalized.currency_original || inferCurrencyFromDisplay(normalized.amount_display);
  normalized.amount_original = normalized.amount_original || inferOriginalAmount(normalized);
  normalized.amount_display = normalized.amount_display || formatAmountDisplay(normalized.amount_original, normalized.currency_original);
  normalized.account_scope = normalized.account_scope || (normalized.type === 'expense' ? 'unknown' : '');
  if ((normalized.type === 'debt' || normalized.type === 'receivable') && normalized.account_scope === 'unknown') {
    normalized.account_scope = '';
  }
  normalized.category = normalized.category || 'misc';
  normalized.description = normalized.description || rawText || normalized.raw_text || '';
  normalized.person = normalized.person || '';
  normalized.business_project = normalized.business_project || '';
  normalized.subcategory = normalized.subcategory || '';
  normalized.counterparty_id = normalized.counterparty_id || '';
  normalized.counterparty_name = normalized.counterparty_name || '';
  normalized.project_id = normalized.project_id || '';
  normalized.project_name = normalized.project_name || '';
  normalized.entity_id = normalized.entity_id || normalized.counterparty_id || '';
  normalized.billable = Boolean(normalized.billable);
  normalized.receivable_created = Boolean(normalized.receivable_created);
  normalized.settlement_status = normalized.settlement_status || '';
  normalized.paid_by_account = normalized.paid_by_account || '';
  normalized.paid_by_account_id = normalized.paid_by_account_id || '';
  normalized.customer_name = normalized.customer_name || '';
  normalized.raw_text = normalized.raw_text || rawText || '';
  normalized.created_at = normalized.created_at || normalized.timestamp || new Date().toISOString();
  normalized.timestamp = normalized.timestamp || normalized.created_at;
  normalized.parser_used = normalized.parser_used || parserUsed;
  normalized.confidence = Number(normalized.confidence || 0.5);
  normalized.needs_clarification = Boolean(normalized.needs_clarification);
  normalized.clarification_question = normalized.clarification_question || '';

  if ((normalized.type === 'expense' || normalized.type === 'income') && normalized.account_scope === 'unknown') {
    normalized.needs_clarification = true;
    normalized.clarification_question = normalized.clarification_question || 'این مورد شخصی است یا کاری؟';
  }

  if ((normalized.type === 'debt' || normalized.type === 'receivable') && !normalized.account_scope) {
    normalized.needs_clarification = true;
    normalized.clarification_question = normalized.clarification_question || 'شخصی است یا کاری؟';
  }

  return normalized;
}

// Deterministic result contract. No AI/Gemini escalation exists in the runtime.
// `requires_clarification` routes recoverable ambiguity back to the user;
// `unsupported_reason` marks input that cannot be interpreted safely (fail closed).
function buildRuleResult(items, confidence, reason, { requiresClarification = false, unsupportedReason = '' } = {}) {
  return {
    items,
    parser_used: 'rules',
    confidence,
    reason,
    requires_clarification: requiresClarification,
    unsupported_reason: unsupportedReason
  };
}

function clarificationForItem(item) {
  return { requiresClarification: Boolean(item?.needs_clarification) };
}

function normalizeText(text) {
  return normalizeDigits(String(text || ''))
    .replace(/ك/g, 'ک')
    .replace(/ي/g, 'ی')
    .replace(/ۀ/g, 'ه')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/أ|إ/g, 'ا')
    .replace(/٫/g, '.')
    .replace(/٬|،/g, ',')
    .replace(/\u200c/g, '‌')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDigits(text) {
  return String(text || '').replace(/[۰-۹٠-٩]/g, ch => {
    const persianIndex = PERSIAN_DIGITS.indexOf(ch);
    if (persianIndex !== -1) return String(persianIndex);
    const arabicIndex = ARABIC_DIGITS.indexOf(ch);
    if (arabicIndex !== -1) return String(arabicIndex);
    return ch;
  });
}

function findAmountCandidates(text) {
  const normalizedText = normalizeText(text);
  const candidates = [];
  const numericPattern = /\d+(?:[,\s]\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?/g;
  let match;

  while ((match = numericPattern.exec(normalizedText)) !== null) {
    const beforeChar = normalizedText[match.index - 1] || '';
    const afterChar = normalizedText[match.index + match[0].length] || '';
    if (/[A-Za-z_]/.test(beforeChar) || /[A-Za-z_]/.test(afterChar)) {
      continue;
    }
    const after = normalizedText.slice(match.index + match[0].length).trimStart();
    const multiplierMatch = after.match(/^(هزار|میلیون|میلیارد)(?=\s|$)/);
    const multiplier = multiplierMatch ? MULTIPLIERS[multiplierMatch[1]] : 1;
    const raw = multiplierMatch ? `${match[0]} ${multiplierMatch[1]}` : match[0];
    const numeric = Number(match[0].replace(/[\s,]/g, ''));
    if (Number.isFinite(numeric) && numeric > 0) {
      candidates.push({ value: numeric * multiplier, raw, confidence: multiplierMatch ? 0.95 : 0.85 });
    }
  }

  candidates.push(...findWordAmountCandidates(normalizedText));

  return candidates.sort((a, b) => b.confidence - a.confidence);
}

function findWordAmountCandidates(text) {
  const tokens = normalizeText(text).split(' ');
  const segments = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = cleanToken(tokens[i]);
    const multiplier = MULTIPLIERS[token];
    const isCurrencyToken = CURRENCY_WORD_TOKENS.has(token);
    if (!multiplier && !isCurrencyToken) continue;

    const { phraseTokens, phraseIndices } = numberWordTokensBefore(tokens, i);
    const base = parseNumberWords(phraseTokens);
    if (base <= 0) continue;

    const scale = isCurrencyToken ? (TOMAN_WORD_TOKENS.has(token) ? 1000 : 1) : multiplier;
    const raw = `${phraseTokens.join(' ')} ${tokens[i]}`.trim().replace(/^و\s+/, '');
    const value = base * scale;
    segments.push({ value, raw, confidence: isCurrencyToken ? 0.92 : 0.9, start: phraseIndices[0] ?? i, end: i, indices: [...phraseIndices, i] });
  }

  const combined = combineConnectedAmountSegments(tokens, segments);
  return combined.map(({ value, raw, confidence }) => ({ value, raw, confidence }));
}

function combineConnectedAmountSegments(tokens, segments) {
  if (!segments.length) return [];
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const output = [];

  let current = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i];
    const separatorIndex = current.end + 1;
    const separator = separatorIndex < tokens.length ? cleanToken(tokens[separatorIndex]) : '';

    if (next.start === separatorIndex && separator === 'و' && next.value < current.value) {
      const combinedValue = current.value + next.value;
      const combinedStart = current.start;
      const combinedEnd = next.end;
      const combinedRaw = tokens.slice(combinedStart, combinedEnd + 1).join(' ').replace(/^و\s+/, '');
      current = {
        value: combinedValue,
        raw: combinedRaw,
        confidence: Math.min(1, Math.max(current.confidence, next.confidence) + 0.02),
        start: combinedStart,
        end: combinedEnd,
        indices: [...new Set([...current.indices, ...next.indices, separatorIndex])]
      };
      continue;
    }

    output.push(current);
    current = next;
  }

  output.push(current);
  return output;
}

function numberWordTokensBefore(tokens, index) {
  const phraseTokens = [];
  const phraseIndices = [];
  for (let i = index - 1; i >= 0 && phraseIndices.length < 7; i--) {
    const token = cleanToken(tokens[i]);
    if (token === '\u0648' || NUMBER_WORDS[token] !== undefined) {
      phraseTokens.unshift(tokens[i]);
      phraseIndices.unshift(i);
      continue;
    }
    break;
  }
  const filtered = phraseIndices.filter(idx => {
    const token = cleanToken(tokens[idx]);
    return token === 'و' || NUMBER_WORDS[token] !== undefined;
  });
  return {
    phraseTokens: filtered.map(idx => tokens[idx]),
    phraseIndices: filtered
  };
}

function parseNumberWords(tokens) {
  return tokens.reduce((sum, token) => sum + (NUMBER_WORDS[cleanToken(token)] || 0), 0);
}

function cleanToken(token) {
  return String(token || '').replace(/^[\s.,،؛:!?؟]+|[\s.,،؛:!?؟]+$/g, '');
}

function detectCounterpartyProjectAllocation(text) {
  const normalizedText = normalizeText(text);

  const project = normalizedText.match(/برای\s+پروژه\s+(.+?)\s+(?:\d|هزار|میلیون|میلیارد|کرایه|خرید|خرج|هزینه|دادم)/);
  if (project) {
    const projectName = cleanPartyName(project[1]);
    return {
      force_business: true,
      keyword: 'برای پروژه',
      type_override: 'project_expense',
      category: /کرایه|حمل|بار/.test(normalizedText) ? 'transport' : '',
      business_project: 'project',
      project_id: makeStableId('project', `پروژه ${projectName}`),
      project_name: `پروژه ${projectName}`,
      billable: true,
      receivable_created: false,
      settlement_status: 'project_open',
      subcategory: 'billable_project_expense'
    };
  }

  const workFor = normalizedText.match(/(?:برای کار|بابت کار)\s+(.+?)\s+(?:\d|هزار|میلیون|میلیارد|کرایه|خرید|خرج|هزینه|دادم)/);
  if (workFor) {
    const party = cleanPartyName(workFor[1]);
    return {
      force_business: true,
      keyword: 'برای کار',
      type_override: 'project_expense',
      category: /خرید/.test(normalizedText) ? 'purchase_goods' : '',
      counterparty_id: makeStableId('counterparty', party),
      counterparty_name: party,
      project_id: makeStableId('project', party),
      project_name: `کار ${party}`,
      customer_name: party,
      billable: true,
      receivable_created: false,
      settlement_status: 'project_open',
      subcategory: 'billable_project_expense'
    };
  }

  const forPerson = normalizedText.match(/برای\s+(.+?)\s+(?:خرج|هزینه|پرداخت|دادم|خریدم)/);
  if (forPerson) {
    const party = cleanPartyName(forPerson[1]);
    if (!isExplicitPersonParty(party)) return {};
    return {
      force_business: true,
      keyword: 'برای آقای',
      type_override: 'expense_on_behalf',
      category: 'receivable',
      counterparty_id: makeStableId('counterparty', party),
      counterparty_name: party,
      billable: false,
      receivable_created: true,
      settlement_status: 'open',
      subcategory: 'counterparty_receivable'
    };
  }

  const accountAllocation = normalizedText.match(/به\s+حساب\s+(.+?)(?:\s|$)/);
  if (accountAllocation) {
    const party = cleanPartyName(accountAllocation[1]);
    return {
      force_business: true,
      keyword: 'به حساب',
      counterparty_id: makeStableId('counterparty', party),
      counterparty_name: party,
      needs_clarification: true,
      clarification_question: 'این مبلغ را به عنوان قرض/طلب ثبت کنم یا هزینه پروژه؟',
      settlement_status: 'needs_classification'
    };
  }

  return {};
}

function isExplicitPersonParty(party) {
  return /^(آقای|اقای|خانم)\s+/.test(normalizeText(party));
}

function cleanPartyName(value) {
  return normalizeText(value)
    .replace(/\b(خرج|هزینه|پرداخت|دادم|خریدم|کرایه|برای|بابت)\b/g, '')
    .trim();
}

function makeStableId(prefix, value) {
  const slug = normalizeText(value)
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return slug ? `${prefix}_${slug}` : '';
}

function detectType(text) {
  const normalizedText = normalizeText(text);
  if (/(طلب دارم|طلبکارم|باید از .* بگیرم|به من بدهکار)/.test(normalizedText)) return 'receivable';
  if (/(بدهکارم|بدهی|قرض گرفتم|باید به .* بدهم|باید به .* بدم)/.test(normalizedText)) return 'debt';
  if (/(قرض دادم)/.test(normalizedText)) return 'receivable';
  if (/(درآمد|فروختم|فروش|دریافت کردم|واریز شد|واریز کرد|واریز کردند|پرداخت شد به من)/.test(normalizedText)) return 'income';
  if (findAmountCandidates(normalizedText).length && /(خریدم|خرج|هزینه|دادم|شد|زدم)/.test(normalizedText)) return 'expense';
  if (findAmountCandidates(normalizedText).length && /گرفتم/.test(normalizedText) && detectCategory(normalizedText).category !== 'misc' && !/^از\s+/.test(normalizedText)) return 'expense';
  if (/(گرفتم)/.test(normalizedText)) return 'income';
  if (/(یادم بنداز|یادآوری|یاداور|یادآور)/.test(normalizedText)) return 'reminder';
  if (findAmountCandidates(normalizedText).length) return 'expense';
  return 'unknown';
}

function detectReport(text, rawText) {
  const normalizedText = normalizeText(text);
  const dateRange = detectReportDateRange(normalizedText);
  const period = dateRange.date_from || dateRange.date_to
    ? 'range'
    : normalizedText.includes('ماه') ? 'monthly' : normalizedText.includes('امروز') ? 'daily' : 'all';
  const reportScope = detectReportScope(normalizedText);
  const categoryFilter = detectReportCategoryFilter(normalizedText);
  const filters = {
    ...dateRange,
    category: categoryFilter.category
  };

  if (/^(طلب‌ها|طلب ها|مطالبات)$/.test(normalizedText)) {
    return reportItem(rawText, 'receivables', period, reportScope || 'all', '', filters);
  }
  if (/^(بدهی‌ها|بدهی ها|بدهی)$/.test(normalizedText)) {
    return reportItem(rawText, 'debts', period, reportScope || 'all', '', filters);
  }
  if (!normalizedText.includes('گزارش')) {
    return null;
  }
  if (normalizedText.includes('گزارش') && normalizedText.includes('درآمد')) {
    return reportItem(rawText, 'income', period === 'all' ? 'daily' : period, reportScope || 'all', '', filters);
  }
  if (normalizedText.includes('هزینه') && normalizedText.includes('صادرات')) {
    return reportItem(rawText, 'expenses', period, 'business', 'export', filters);
  }
  if (normalizedText.includes('هزینه') && normalizedText.includes('شخصی')) {
    return reportItem(rawText, 'expenses', period, 'personal', '', filters);
  }
  if (normalizedText.includes('هزینه') && normalizedText.includes('کاری')) {
    return reportItem(rawText, 'expenses', period, 'business', '', filters);
  }
  if (normalizedText.includes('گزارش') && normalizedText.includes('هزینه')) {
    return reportItem(rawText, 'expenses', period === 'all' ? 'daily' : period, reportScope || 'all', '', filters);
  }
  if (normalizedText.includes('گزارش') && normalizedText.includes('شخصی')) {
    return reportItem(rawText, 'summary', period === 'all' ? 'daily' : period, 'personal', '', filters);
  }
  if (normalizedText.includes('گزارش') && normalizedText.includes('صادرات')) {
    return reportItem(rawText, 'summary', period === 'all' ? 'daily' : period, 'business', 'export', filters);
  }
  if (normalizedText.includes('گزارش') && normalizedText.includes('کاری')) {
    return reportItem(rawText, 'summary', period === 'all' ? 'daily' : period, 'business', '', filters);
  }
  if (normalizedText.includes('گزارش') && normalizedText.includes('کل')) {
    return reportItem(rawText, 'summary', period === 'all' ? 'monthly' : period, reportScope || 'all', '', filters);
  }
  if (normalizedText.includes('گزارش')) {
    return reportItem(rawText, 'summary', period === 'all' ? 'daily' : period, reportScope || 'all', '', filters);
  }

  return null;
}

function detectReportScope(text) {
  if (text.includes('شخصی')) return 'personal';
  if (text.includes('کاری') || text.includes('شرکت') || text.includes('صادرات') || text.includes('بار') || text.includes('حمل') || text.includes('مشتری')) return 'business';
  return '';
}

function detectReportDateRange(text) {
  const normalizedText = normalizeText(text);
  const explicit = normalizedText.match(/از(?: تاریخ)?\s+([0-9]{4}[\/\-.][0-9]{1,2}[\/\-.][0-9]{1,2})\s+تا\s+([0-9]{4}[\/\-.][0-9]{1,2}[\/\-.][0-9]{1,2})/);
  if (explicit) {
    return {
      date_from: normalizeReportDateToken(explicit[1]),
      date_to: normalizeReportDateToken(explicit[2])
    };
  }
  return { date_from: '', date_to: '' };
}

function normalizeReportDateToken(value) {
  return normalizeDigits(String(value || '')).replace(/[\/.]/g, '-');
}

function detectReportCategoryFilter(text) {
  const normalizedText = normalizeText(text);
  const rules = [
    { category: 'fuel', keywords: ['سوخت', 'بنزین', 'بنزين', 'گازوئیل', 'fuel', 'benzin'] },
    { category: 'food', keywords: ['خوراک', 'غذا', 'ناهار', 'شام', 'رستوران'] },
    { category: 'transport', keywords: ['حمل و نقل', 'حمل‌ونقل', 'حمل', 'کرایه بار', 'کرایه ماشین', 'باربری'] },
    { category: 'export', keywords: ['صادرات', 'گمرک', 'ترخیص'] },
    { category: 'labor', keywords: ['حقوق', 'دستمزد', 'مزد', 'کارگر'] },
    { category: 'purchase_goods', keywords: ['خرید کالا', 'خرید محصول'] },
    { category: 'income', keywords: ['درآمد'] },
    { category: 'receivable', keywords: ['طلب', 'مطالبات'] },
    { category: 'debt', keywords: ['بدهی'] },
    { category: 'misc', keywords: ['متفرقه'] }
  ];

  const rule = rules.find(item => item.keywords.some(keyword => normalizedText.includes(keyword)));
  return { category: rule?.category || '' };
}

function reportItem(rawText, reportType, period, scope, businessProject = '', filters = {}) {
  const normalizedFilters = { ...(filters || {}) };
  if ((reportType === 'income' && normalizedFilters.category === 'income') ||
      (reportType === 'debts' && normalizedFilters.category === 'debt') ||
      (reportType === 'receivables' && normalizedFilters.category === 'receivable')) {
    normalizedFilters.category = '';
  }

  return {
    type: 'report',
    report_type: reportType,
    period,
    account_scope: scope,
    business_project: businessProject,
    filters: normalizedFilters,
    raw_text: rawText,
    confidence: 0.96,
    parser_used: 'rules'
  };
}

function isCommonFinancialMessage(type, category, accountScope) {
  if (!['expense', 'income', 'debt', 'receivable', 'expense_on_behalf', 'project_expense'].includes(type)) return false;
  if (type === 'debt' || type === 'receivable' || type === 'income') return true;
  if (category.category && category.category !== 'misc') return true;
  return Boolean(accountScope.scope && accountScope.scope !== 'unknown');
}

function hasExpenseCue(text) {
  return /(خرید|خریدم|خرج|هزینه|حساب شد|پرداخت|دادم|شد|زدم)/.test(normalizeText(text));
}

function buildDescription(text, amount) {
  let description = normalizeText(text);
  if (amount?.raw) description = description.replace(amount.raw, ' ');
  for (const term of DESCRIPTION_REMOVE_TERMS) {
    description = removeStandaloneTerm(description, term);
  }
  description = description.replace(/\s+/g, ' ').trim();
  return description || normalizeText(text);
}

function removeStandaloneTerm(text, term) {
  const pattern = new RegExp(`(^|\\s)${escapeRegExp(term)}(?=\\s|$)`, 'g');
  return String(text || '').replace(pattern, ' ');
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractPerson(text, type) {
  const normalizedText = normalizeText(text);
  const namePattern = '([آ-یA-Za-z‌]+(?:\s+[آ-یA-Za-z‌]+)*)';
  const patterns = type === 'debt'
    ? [new RegExp(`به\\s+${namePattern}.*?(?:بدهکارم|بدهی|بدم|بدهم)`), new RegExp(`از\\s+${namePattern}.*?قرض گرفتم`)]
    : type === 'receivable'
      ? [new RegExp(`از\\s+${namePattern}.*?(?:طلب دارم|طلبکارم|بگیرم)`), new RegExp(`به\\s+${namePattern}.*?قرض دادم`), new RegExp(`${namePattern}\\s+به من بدهکار`)]
      : type === 'income'
        ? [new RegExp(`از\\s+${namePattern}.*?(?:گرفتم|دریافت کردم)`)]
        : [];

  for (const pattern of patterns) {
    const match = normalizedText.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return '';
}

function extractCustomerName(text) {
  const normalizedText = normalizeText(text);
  const namePattern = '([آ-یA-Za-z‌]+(?:\s+[آ-یA-Za-z‌]+)*)';
  const match = normalizedText.match(new RegExp(`از\\s+${namePattern}.*?(?:گرفتم|دریافت کردم|فروش)`));
  return match?.[1]?.trim() || '';
}

function detectBusinessProject(text, scope) {
  if (scope !== 'business') return '';
  const normalizedText = normalizeText(text);
  for (const rule of BUSINESS_PROJECT_RULES) {
    if (rule.keywords.some(keyword => normalizedText.includes(keyword))) {
      return rule.project;
    }
  }
  return '';
}

function inferCurrencyFromDisplay(display = '') {
  const currency = detectCurrency(display);
  return currency === CURRENCY.UNKNOWN ? CURRENCY.TOMAN_DEFAULT : currency;
}

function inferOriginalAmount(item) {
  if (item.amount_original) return item.amount_original;
  if (!item.amount_rial) return '';
  return item.currency_original === CURRENCY.RIAL ? item.amount_rial : Math.round(item.amount_rial / 10);
}

function formatAmountDisplay(amount, currency) {
  if (!amount) return '';
  const label = currency === CURRENCY.RIAL ? 'ریال' : 'تومان';
  return `${Number(amount).toLocaleString('fa-IR')} ${label}`;
}
