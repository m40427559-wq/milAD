import assert from 'node:assert/strict';

import {
  formatJalaliDateTime,
  parseReminderDateTime
} from './reminders.js';

const TIME_ZONE = 'Asia/Tehran';
const BASE_TIME = Date.UTC(2026, 5, 12, 8, 30);

// Explicit dayparts and 24-hour times resolve deterministically (no auto AM/PM).
const cases = [
  ['فردا ساعت ۳ صبح یادم بنداز زنگ بزنم به علی', '۱۴۰۵/۰۳/۲۳ ساعت ۰۳:۰۰'],
  ['فردا ساعت ۳ عصر یادم بنداز زنگ بزنم به علی', '۱۴۰۵/۰۳/۲۳ ساعت ۱۵:۰۰'],
  ['سه روز دیگه ساعت ۸ شب یادم بنداز', '۱۴۰۵/۰۳/۲۵ ساعت ۲۰:۰۰'],
  ['پنج روز دیگه ساعت ۱۰ صبح یادم بنداز', '۱۴۰۵/۰۳/۲۷ ساعت ۱۰:۰۰'],
  ['فردا ساعت ۱۲ ظهر یادم بنداز', '۱۴۰۵/۰۳/۲۳ ساعت ۱۲:۰۰'],
  ['فردا ساعت ۱۲ شب یادم بنداز', '۱۴۰۵/۰۳/۲۳ ساعت ۰۰:۰۰'],
  ['فردا ساعت ۱۵ یادم بنداز', '۱۴۰۵/۰۳/۲۳ ساعت ۱۵:۰۰'],
  ['فردا ساعت ۲۰:۳۰ یادم بنداز', '۱۴۰۵/۰۳/۲۳ ساعت ۲۰:۳۰'],
  ['۱۴۰۵/۰۳/۲۳ ساعت ۱۵:۳۰ یادم بنداز', '۱۴۰۵/۰۳/۲۳ ساعت ۱۵:۳۰']
];

for (const [input, expected] of cases) {
  const parsed = parseReminderDateTime(input, {
    now: BASE_TIME,
    timeZone: TIME_ZONE
  });
  assert.equal(parsed.matched, true, `${input} should parse`);
  assert.equal(formatJalaliDateTime(parsed.timestamp, TIME_ZONE), expected);
}

// A bare 1–12 hour without a daypart is ambiguous and must not resolve to AM or PM.
const ambiguousCases = [
  ['فردا ساعت ۳ یادم بنداز زنگ بزنم به علی', 3],
  ['امروز ساعت ۱۰ یادم بنداز', 10],
  ['پس‌فردا ساعت ۱۲ یادم بنداز', 12]
];
for (const [input, hour] of ambiguousCases) {
  const parsed = parseReminderDateTime(input, { now: BASE_TIME, timeZone: TIME_ZONE });
  assert.equal(parsed.matched, false, `${input} bare 1-12 time must stay ambiguous`);
  assert.equal(parsed.reason, 'ambiguous_time', `${input} should report ambiguous_time`);
  assert.equal(parsed.ambiguous_hour, hour, `${input} should keep the ambiguous hour`);
}

const missingTime = parseReminderDateTime('فردا یادم بنداز زنگ بزنم به علی', {
  now: BASE_TIME,
  timeZone: TIME_ZONE
});
assert.equal(missingTime.matched, false, 'date-only reminder should not create a fake reminder time');
assert.equal(missingTime.reason, 'missing_time');

// An unambiguous time with no date is time-only (the domain treats it as missing date).
const timeOnly = parseReminderDateTime('ساعت ۱۵ یادم بنداز زنگ بزنم به علی', {
  now: BASE_TIME,
  timeZone: TIME_ZONE
});
assert.equal(timeOnly.matched, true, 'unambiguous time-only should parse a time');
assert.equal(timeOnly.reason, 'time_only');

const missingBoth = parseReminderDateTime('یادم بنداز زنگ بزنم به علی', {
  now: BASE_TIME,
  timeZone: TIME_ZONE
});
assert.equal(missingBoth.matched, false, 'reminder without date and time should be incomplete');
assert.equal(missingBoth.reason, 'missing_datetime');

console.log(JSON.stringify({
  ok: true,
  cases: cases.length,
  missing_time_detected: true,
  missing_date_detected: true,
  missing_datetime_detected: true,
  base_time: '۱۴۰۵/۰۳/۲۲ ساعت ۱۲:۰۰',
  time_zone: TIME_ZONE
}, null, 2));
