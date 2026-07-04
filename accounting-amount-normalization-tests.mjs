import assert from 'node:assert/strict';
import { accountingEntryRow } from './rowBuilders.js';
import { parseWithRules, validateParsedItem } from './ruleParser.js';

const RIAL = '\u0631\u06cc\u0627\u0644';

const cases = [
  {
    text: '\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631 \u062a\u0648\u0645\u0627\u0646',
    amount: 600000,
    description: '\u0628\u0646\u0632\u06cc\u0646'
  },
  {
    text: '\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0\u06f0\u06f0\u06f0\u06f0 \u0631\u06cc\u0627\u0644',
    amount: 600000,
    description: '\u0628\u0646\u0632\u06cc\u0646'
  },
  {
    text: '\u0647\u0634\u062a\u0627\u062f \u062a\u0648\u0645\u0646 \u062f\u0627\u062f\u0645 \u0628\u0646\u0632\u06cc\u0646',
    amount: 800000,
    description: '\u0628\u0646\u0632\u06cc\u0646'
  },
  {
    text: '\u0635\u062f \u0648 \u0628\u06cc\u0633\u062a \u062a\u0648\u0645\u0646 \u0628\u0646\u0632\u06cc\u0646',
    amount: 1200000,
    description: '\u0628\u0646\u0632\u06cc\u0646'
  },
  {
    text: '\u0628\u0631\u0627\u06cc \u0646\u0648\u0646 \u0647\u0634\u062a\u0627\u062f \u062a\u0648\u0645\u0646 \u062f\u0627\u062f\u0645',
    amount: 800000,
    description: '\u0646\u0648\u0646'
  },
  {
    text: '\u0628\u0631\u0627\u06cc \u0646\u0648\u0646 \u0635\u062f \u0648 \u0628\u06cc\u0633\u062a \u062a\u0648\u0645\u0627\u0646 \u062e\u0631\u062c \u06a9\u0631\u062f\u0645',
    amount: 1200000,
    description: '\u0646\u0648\u0646'
  }
];

for (const testCase of cases) {
  const result = parseWithRules(testCase.text);
  assert.equal(result.requires_clarification, false, testCase.text);
  assert.equal(result.unsupported_reason, '', testCase.text);
  assert.equal(result.items.length, 1, testCase.text);

  const item = validateParsedItem(result.items[0], testCase.text, 'rules');
  assert.equal(item.type, 'expense', testCase.text);
  assert.equal(item.amount_rial, testCase.amount, testCase.text);
  assert.equal(item.amount_original, testCase.amount, testCase.text);
  assert.equal(item.currency_original, 'RIAL', testCase.text);
  assert.equal(item.description, testCase.description, testCase.text);
  assert.equal(item.needs_clarification, false, testCase.text);

  const row = accountingEntryRow(item, { statusLabel: '\u0622\u0632\u0645\u0627\u06cc\u0634\u06cc', traceId: 'test-trace' });
  assert.equal(row[4], testCase.description, `${testCase.text} -> row description`);
  assert.equal(normalizeNumberCell(row[5]), testCase.amount, `${testCase.text} -> row amount`);
  assert.equal(row[6], RIAL, `${testCase.text} -> row currency`);
}

const accountingTexts = [
  '\u0628\u0646\u0632\u06cc\u0646 \u06f6\u06f0 \u0647\u0632\u0627\u0631 \u062a\u0648\u0645\u0627\u0646',
  '\u0628\u0631\u0627\u06cc \u0646\u0648\u0646 \u0647\u0634\u062a\u0627\u062f \u062a\u0648\u0645\u0646 \u062f\u0627\u062f\u0645',
  '\u0627\u0632 \u0639\u0644\u06cc \u06f2 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u0637\u0644\u0628 \u062f\u0627\u0631\u0645',
  '\u0628\u0647 \u0631\u0636\u0627 \u06f1 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u0628\u062f\u0647\u06a9\u0627\u0631\u0645',
  '\u0635\u0627\u062f\u0631\u0627\u062a \u06f2 \u0645\u06cc\u0644\u06cc\u0648\u0646 \u062a\u0648\u0645\u0627\u0646'
];

for (const text of accountingTexts) {
  const result = parseWithRules(text);
  assert.equal(result.items.length, 1, text);
  assert.notEqual(result.items[0].type, 'reminder', text);
}

const reminderTexts = [
  '\u0641\u0631\u062f\u0627 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc',
  '\u0627\u0645\u0631\u0648\u0632 \u0633\u0627\u0639\u062a \u06f1\u06f0 \u0634\u0628 \u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc',
  '\u0632\u0646\u06af \u0628\u0632\u0646\u0645 \u0628\u0647 \u0639\u0644\u06cc \u0633\u0627\u0639\u062a \u062f\u0647'
];

for (const text of reminderTexts) {
  const result = parseWithRules(text);
  assert.equal(result.items.length, 1, text);
  assert.equal(result.items[0].type, 'reminder', text);
}

console.log(JSON.stringify({
  ok: true,
  normalized_cases: cases.length,
  accounting_routing_cases: accountingTexts.length,
  reminder_routing_cases: reminderTexts.length
}, null, 2));

function normalizeNumberCell(value) {
  return Number(String(value)
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[,\u066c\s]/g, ''));
}
