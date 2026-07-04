import assert from 'node:assert/strict';
import { routeIntentV13 } from './intentRouterV13.js';

const directCases = [
  ['گزارش امروز', 'REPORT'],
  ['موجودی کارت ملت', 'REPORT'],
  ['طلبکاران', 'REPORT'],
  ['بدهکاران', 'REPORT'],
  ['بنزین ۶۰ هزار', 'ACCOUNTING'],
  ['ناهار ۱۵۰ هزار', 'ACCOUNTING'],
  ['بدهیمو نقد دادم ۲ میلیون', 'ACCOUNTING'],
  ['فردا بنزین بزنم', 'REMINDER'],
  ['فردا ساعت ۵ زنگ بزنم به علی', 'REMINDER'],
  ['یادداشت کن شماره علی ۰۹۱۲', 'NOTE']
];

for (const [text, expectedIntent] of directCases) {
  const result = routeIntentV13(text);
  assert.equal(result.intent, expectedIntent, text);
  assert.equal(result.requiresConfirmation, false, `${text} should not require confirmation`);
  assert.equal(result.requiresClarification, false, `${text} should not require clarification`);
  assert.equal(result.conflicts.length, 0, `${text} should not have conflicts`);
  assert.ok(result.confidence >= 0.8, `${text} should be direct`);
  assert.ok(Array.isArray(result.candidates), `${text} should return candidates`);
}

const conflict = routeIntentV13('فردا بنزین بزنم ۶۰ هزار');
assert.equal(conflict.intent, 'UNKNOWN');
assert.equal(conflict.requiresClarification, true);
assert.equal(conflict.requiresConfirmation, false);
assert.equal(conflict.reason, 'conflicting_candidates');
assert.ok(conflict.conflicts.some(candidate => candidate.intent === 'REMINDER'));
assert.ok(conflict.conflicts.some(candidate => candidate.intent === 'ACCOUNTING'));

const unknown = routeIntentV13('علی فردا ۵');
assert.equal(unknown.intent, 'UNKNOWN');
assert.equal(unknown.requiresClarification, true);
assert.equal(unknown.requiresConfirmation, false);
assert.ok(unknown.confidence < 0.5);

const confirmation = routeIntentV13('۶۰ هزار');
assert.equal(confirmation.intent, 'ACCOUNTING');
assert.equal(confirmation.requiresConfirmation, true);
assert.equal(confirmation.requiresClarification, false);
assert.ok(confirmation.confidence >= 0.5 && confirmation.confidence < 0.8);

console.log(JSON.stringify({
  ok: true,
  direct_cases: directCases.length,
  conflict_reason: conflict.reason,
  unknown_reason: unknown.reason,
  confirmation_reason: confirmation.reason
}, null, 2));
