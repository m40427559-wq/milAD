# راهنمای نصب و راه‌اندازی منشی مالی تلگرام

## ۱. ساخت بات تلگرام

1. به `@BotFather` در تلگرام پیام بده.
2. دستور `/newbot` را بزن.
3. نام بات را وارد کن.
4. توکن را به‌عنوان `TELEGRAM_TOKEN` نگه دار.

## ۲. دریافت Chat ID

1. به `@userinfobot` پیام بده.
2. عدد ID را برای `AUTHORIZED_CHAT_ID` نگه دار.

## ۳. Gemini API Key

1. به `https://aistudio.google.com` برو.
2. API key بساز.
3. کلید را در secret با نام `GEMINI_API_KEY` ذخیره کن.

نکته: پروژه برای Free Tier طراحی شده و پیام‌های ساده مثل `نان 60000`، `بنزین 200000` و `کارتن صادرات 2000000` بدون Gemini پردازش می‌شوند.

Scope اصلی کاربر فقط دو مقدار دارد:

- `personal` = شخصی
- `business` = کاری

موارد صادرات، کشاورزی، دامداری، سورتینگ، حمل‌ونقل، سردخانه، راننده، کامیون، بسته‌بندی، شرکت و تجارت همگی زیر scope کاری ذخیره می‌شوند. اگر جزئیات لازم باشد در `business_project` ثبت می‌شود؛ مثل `export`، `agriculture`، `livestock`، `sorting` یا `transportation`.

## ۴. Google Sheets

یک Google Sheet بساز و ID آن را از URL بردار. کد در زمان اجرا sheetهای لازم و headerها را می‌سازد یا به‌روز می‌کند.

نام sheetها باید انگلیسی باشند:

- `PersonalExpenses`
- `BusinessExpenses`
- `Income`
- `Debts`
- `Receivables`
- `Reminders`
- `Logs`
- `AuditTrail`

از نام فارسی در API range استفاده نکن.

## ۵. Google Service Account

1. در Google Cloud یک پروژه بساز.
2. Google Sheets API را فعال کن.
3. از مسیر IAM > Service Accounts یک service account بساز.
4. کلید JSON بگیر.
5. مقدارهای زیر را از JSON بردار:
   - `client_email` برای `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `private_key` برای `GOOGLE_PRIVATE_KEY`
6. ایمیل service account را در Google Sheet به‌عنوان Editor اضافه کن.

## ۶. Cloudflare Workers

در پوشه پروژه:

```bash
npm install -g wrangler
wrangler login
```

KV namespace:

```bash
wrangler kv:namespace create "KV"
```

ID را در `wrangler.toml` برای binding با نام `KV` قرار بده.

Secrets:

```bash
wrangler secret put TELEGRAM_TOKEN
wrangler secret put GEMINI_API_KEY
wrangler secret put GOOGLE_SHEET_ID
wrangler secret put GOOGLE_SERVICE_ACCOUNT_EMAIL
wrangler secret put GOOGLE_PRIVATE_KEY
wrangler secret put AUTHORIZED_CHAT_ID
wrangler secret put OWNER_CHAT_ID
```

`OWNER_CHAT_ID` برای دریافت هشدارهای خطای بحرانی در تلگرام است. اگر تنظیم نشود، سیستم موقتاً از `AUTHORIZED_CHAT_ID` استفاده می‌کند.

Deploy:

```bash
wrangler deploy
```

## ۷. ثبت Webhook

بعد از deploy، آدرس Worker را در این URL بگذار:

```text
https://api.telegram.org/botYOUR_TOKEN/setWebhook?url=https://telegram-assistant.username.workers.dev/webhook
```

## تست سریع

این پیام‌ها باید بدون Gemini ثبت شوند:

- `نان 60000`
- `بنزین 200000`
- `ناهار 150000`
- `شخصی نان 60000`
- `صادرات کرایه بار 3000000`
- `به علی ۵ میلیون بدهکارم`
- `از رضا ۸ میلیون طلب دارم`

گزارش‌ها:

- `/report_daily`
- `/report_monthly`
- `/report_personal`
- `/report_export`
- `/debts`
- `/receivables`
- `گزارش شخصی امروز`
- `گزارش صادرات امروز`
- `گزارش کل ماه`
- `طلب‌ها`
- `بدهی‌ها`

## ساختار فایل‌ها

```text
telegram-assistant/
├── wrangler.toml
├── index.js
├── telegram.js
├── gemini.js
├── ruleParser.js
├── messageCache.js
├── aiQueue.js
├── sheets.js
└── reminders.js
```
