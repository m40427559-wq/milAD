import assert from 'node:assert/strict';
import { reminderTaskText, splitReminderTaskAndDetails } from './reminders.js';

const cases = [
  {
    input: 'فردا ساعت ۲ زنگ بزنم به علی',
    expectedTitle: 'زنگ بزنم به علی'
  },
  {
    input: 'فردا ساعت دو به حسین زنگ بزنم',
    expectedTitle: 'زنگ بزنم به حسین'
  },
  {
    input: 'هفته دیگه زنگ بزنم به میلاد ساعت ۴',
    expectedTitle: 'زنگ بزنم به میلاد'
  },
  {
    input: 'جمعه این هفته ساعت ۵ عصر به رضا پیام بدم',
    expectedTitle: 'پیام بدم به رضا'
  },
  {
    input: 'پس‌فردا ساعت ۱۰ شب به مرتضی رضایی تماس بگیرم',
    expectedTitle: 'تماس بگیرم به مرتضی رضایی'
  },
  {
    input: 'فردا ساعت دو به علی زنگ بزنم بابت پول بار',
    expectedTitle: 'زنگ بزنم به علی',
    expectedDetails: 'بابت پول بار'
  }
];

for (const c of cases) {
  const { input, expectedTitle, expectedDetails } = c;
  // splitReminderTaskAndDetails expects cleaned/normalized text; pass raw input
  const { task, details } = splitReminderTaskAndDetails(input);
  const title = reminderTaskText(task || input);
  assert.equal(title, expectedTitle, `title mismatch for: ${input}`);
  if (expectedDetails !== undefined) {
    assert.equal(details.trim(), expectedDetails, `details mismatch for: ${input}`);
  }
}

console.log('reminder-parsing-tests: OK');
