import assert from 'node:assert/strict';

import { parseWithRules, validateParsedItem } from './ruleParser.js';

const cases = [
  'ساعت دو زنگ میزنم به علی',
  'امروز ساعت ۳ زنگ بزنم به علی',
  'امروز ساعت ۱۰ شب زنگ بزنم به علی',
  'پس فردا زنگ بزنم به علی ساعت ده',
  'پس فردا ساعت ۱۰ زنگ بزنم به علی',
  'زنگ بزنم به علی',
  'تماس بگیرم با علی فردا ساعت ۹',
  'یادم بنداز فردا ساعت ۵ به علی زنگ بزنم'
];

for (const input of cases) {
  const result = parseWithRules(input);
  assert.equal(result.reason, 'reminder', `${input} should use reminder parser path`);
  assert.equal(result.requires_clarification, false, `${input} should not require clarification (deterministic, no AI fallback)`);
  assert.equal(result.unsupported_reason, '', `${input} should not be marked unsupported`);
  assert.equal(result.items.length, 1, `${input} should produce one reminder item`);

  const item = validateParsedItem(result.items[0], input, 'rules');
  assert.equal(item.type, 'reminder', `${input} should parse as reminder`);
  assert.notEqual(item.type, 'expense', `${input} should not parse as accounting expense`);
  assert.equal(item.category, 'reminder', `${input} should keep reminder category`);
  assert.equal(item.raw_text, input, `${input} should preserve raw text`);
}

console.log(JSON.stringify({
  ok: true,
  cases: cases.length,
  parser_path: 'reminder'
}, null, 2));
