const DIRECT_THRESHOLD = 0.8;
const CONFIRMATION_THRESHOLD = 0.5;
const CONFLICT_DELTA = 0.15;

export function routeIntentV13(text) {
  const normalized = normalizePersianText(text);
  const candidates = scoreCandidates(normalized)
    .filter(candidate => candidate.confidence > 0)
    .sort((a, b) => b.confidence - a.confidence);

  const top = candidates[0] || candidate('UNKNOWN', 0.25, 'no_signal');
  const runnerUp = candidates[1] || null;
  const conflicts = runnerUp && top.confidence - runnerUp.confidence <= CONFLICT_DELTA
    ? [top, runnerUp]
    : [];

  if (conflicts.length) {
    return buildResult({
      intent: 'UNKNOWN',
      confidence: top.confidence,
      candidates,
      conflicts,
      requiresConfirmation: false,
      requiresClarification: true,
      reason: 'conflicting_candidates'
    });
  }

  if (top.confidence >= DIRECT_THRESHOLD) {
    return buildResult({
      intent: top.intent,
      confidence: top.confidence,
      candidates,
      conflicts: [],
      requiresConfirmation: false,
      requiresClarification: false,
      reason: top.reason
    });
  }

  if (top.confidence >= CONFIRMATION_THRESHOLD) {
    return buildResult({
      intent: top.intent,
      confidence: top.confidence,
      candidates,
      conflicts: [],
      requiresConfirmation: true,
      requiresClarification: false,
      reason: top.reason
    });
  }

  return buildResult({
    intent: 'UNKNOWN',
    confidence: top.confidence,
    candidates,
    conflicts: [],
    requiresConfirmation: false,
    requiresClarification: true,
    reason: top.reason || 'low_confidence'
  });
}

function scoreCandidates(text) {
  if (!text) return [candidate('UNKNOWN', 0.25, 'empty')];

  return [
    scoreReport(text),
    scoreNote(text),
    scoreReminder(text),
    scoreAccounting(text)
  ];
}

function scoreReport(text) {
  if (/^(طلبکاران|بدهکاران|مطالبات)$/.test(text)) {
    return candidate('REPORT', 0.96, 'balance_list_query');
  }
  if (text.includes('گزارش')) {
    return candidate('REPORT', 0.95, 'report_keyword');
  }
  if (/^موجودی\s+(?:کارت|حساب|بانک)?\s*\S+/.test(text) || /^موجودی\s+حساب(?: ها|‌ها)?$/.test(text)) {
    return candidate('REPORT', 0.92, 'balance_query');
  }
  if (/^(جمع\s+دارایی\s+نقدی|حساب\s+.+\s+چقدر|حساب\s+.+\s+را)$/.test(text)) {
    return candidate('REPORT', 0.88, 'account_query');
  }
  return candidate('REPORT', 0, '');
}

function scoreNote(text) {
  if (/^(یادداشت\s+کن|یادداشت|نکته|note)(?:\s|$)/i.test(text)) {
    return candidate('NOTE', 0.94, 'note_keyword');
  }
  return candidate('NOTE', 0, '');
}

function scoreReminder(text) {
  const dateCue = hasFutureDateCue(text);
  const timeCue = hasTimeCue(text);
  const explicitReminder = /(یادم\s+بنداز|یادآوری\s+کن|یاداور|یادآور)/.test(text);
  const actionCue = /(زنگ\s+بزنم?|تماس\s+بگیرم?|پیام\s+(?:بدم|بدهم|بفرستم)|انجام\s+بدم|انجام\s+بدهم|بزنم)(?:\s|$)/.test(text);

  if (explicitReminder && (dateCue || timeCue)) {
    return candidate('REMINDER', 0.96, 'explicit_reminder_with_time');
  }
  if (dateCue && timeCue && actionCue) {
    return candidate('REMINDER', 0.95, 'future_time_action');
  }
  if (dateCue && actionCue) {
    return candidate('REMINDER', 0.86, 'future_action');
  }
  if (timeCue && actionCue) {
    return candidate('REMINDER', 0.72, 'time_action');
  }
  if (explicitReminder) {
    return candidate('REMINDER', 0.68, 'explicit_reminder_missing_time');
  }
  if (dateCue || timeCue) {
    return candidate('REMINDER', 0.42, 'temporal_cue_only');
  }
  return candidate('REMINDER', 0, '');
}

function scoreAccounting(text) {
  const explicitAmount = hasExplicitAmount(text);
  const bareNumber = hasBareNumber(text);
  const categoryCue = /(بنزین|گازوئیل|سوخت|ناهار|شام|صبحانه|نان|نون|پنیر|اجاره|کرایه|دارو|دکتر|اینترنت|شارژ)/.test(text);
  const financialCue = /(خرید|خریدم|خرج|هزینه|دادم|نقد\s+دادم|دریافت|گرفتم|واریز|طلب|طلبکار|بدهکار|بدهی|بدهیمو|قرض|درآمد)/.test(text);
  const amount = explicitAmount || (bareNumber && (categoryCue || financialCue) && !hasFutureDateCue(text));

  if (amount && (categoryCue || financialCue)) {
    return candidate('ACCOUNTING', 0.9, 'amount_with_financial_cue');
  }
  if (explicitAmount) {
    return candidate('ACCOUNTING', 0.58, 'amount_only');
  }
  if (financialCue) {
    return candidate('ACCOUNTING', 0.48, 'financial_cue_without_amount');
  }
  return candidate('ACCOUNTING', 0, '');
}

function candidate(intent, confidence, reason) {
  return {
    intent,
    confidence: Number(confidence.toFixed(2)),
    reason
  };
}

function buildResult(result) {
  return {
    intent: result.intent,
    confidence: Number((result.confidence || 0).toFixed(2)),
    candidates: result.candidates || [],
    conflicts: result.conflicts || [],
    requiresConfirmation: Boolean(result.requiresConfirmation),
    requiresClarification: Boolean(result.requiresClarification),
    reason: result.reason || ''
  };
}

function hasExplicitAmount(text) {
  return /(?:^|\s)\d+(?:[,\s]\d{3})*(?:\.\d+)?\s*(?:تومان|تومن|ریال|هزار|میلیون|میلیارد)(?:\s|$)/.test(text) ||
    /(یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده)\s+(?:هزار|میلیون|میلیارد|تومان|تومن|ریال)/.test(text);
}

function hasBareNumber(text) {
  return /(?:^|\s)\d+(?:[,\s]\d{3})*(?:\.\d+)?(?:\s|$)/.test(text);
}

function hasFutureDateCue(text) {
  return /(امروز|امشب|فردا|پس\s*فردا|پس‌فردا|هفته\s+دیگه|هفته\s+دیگر|شنبه|یکشنبه|دوشنبه|سه\s*شنبه|چهارشنبه|پنجشنبه|جمعه)/.test(text);
}

function hasTimeCue(text) {
  return /ساعت\s*(?:\d{1,2}|یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|یازده|دوازده)(?::\d{1,2})?/.test(text) ||
    /(?:^|\s)(?:\d{1,2}|یک|یه|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|یازده|دوازده)\s*(?:صبح|ظهر|عصر|شب)(?:\s|$)/.test(text);
}

export function normalizePersianText(text) {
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
