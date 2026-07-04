# Sheets Boundary Plan

Scope: `work/telegram-assistant/sheets.js`.

Source context: `docs/LAYER_CLASSIFICATION.md`.

This document is a read-only architecture plan. It does not change runtime code, imports, schema, Telegram flow, or Google Sheets behavior.

## Current State

`sheets.js` currently combines several responsibilities:

- Google service-account authentication.
- Low-level Google Sheets HTTP reads/writes.
- Broad workbook setup through `ensureWorkbook()`.
- Header definitions for legacy sheets and accounting-core sheets.
- Setup formatting through `formatSheetPresentation()`.
- Legacy routed persistence through `saveToSheets()`.
- Shadow accounting persistence through `saveAccountingEntry()`.
- Reminder sheet persistence through `saveReminderEntry()`.
- Diagnostics logging through `logToSheets()`.
- Report/search read queries and Persian output formatting.

The main architectural risk is that some exported helpers look like normal read/write utilities but internally call `ensureWorkbook()`, which can create tabs and rewrite headers. Those helpers must not be used in normal Telegram transaction runtime.

## Export Classification

Categories used exactly as requested:

- Runtime-safe
- Setup-only
- Legacy-only
- Diagnostics-only
- Report/Search-only
- Unsafe for runtime transaction flow

| Exported function | Category | Why it belongs there | Calls `ensureWorkbook`? | Can write schema/header/formatting? | Safe for normal Telegram transaction runtime? | Current known callers/importers | Risk if moved too early |
|---|---|---|---|---|---|---|---|
| `getSheetHeaders(sheetName)` | Runtime-safe | Pure header lookup from in-memory `HEADERS`; no network call. | No | No | Yes | `accountingRepository.js`, `formatSheetPresentation()` default argument, tests may import indirectly. | Low. Moving before consumers are updated would only break imports. |
| `getAccountingCoreSheetNames()` | Setup-only | Exposes configured accounting-core sheet list; mainly setup/introspection. | No | No | Not needed in normal transaction runtime. | No direct caller found in current search. | Low, but moving without a setup boundary may hide needed admin/setup metadata. |
| `ensureAllSheets(env)` | Setup-only | Explicit broad workbook initializer; calls `ensureWorkbook()`. | Yes | Yes: can add missing tabs and write all headers. | No | No direct caller found in current search. | High. If exposed or moved into runtime accidentally, it can reintroduce schema writes during user messages. |
| `listSheetTitles(env)` | Setup-only | Reads spreadsheet metadata; useful for verification/setup. | No | No | Not needed for transaction runtime. | No direct caller found in current search. | Low. Moving is safe only after admin/setup location is clear. |
| `formatSheetPresentation(env, sheetName, headers)` | Setup-only | Applies visual formatting through `batchUpdate`; explicitly setup/schema presentation behavior. | No | Yes: formatting writes through `batchUpdate`. | No | `work/sheet-presentation-formatter-tests.mjs`. | Medium. If mixed into runtime it can create extra subrequests and mutate sheet presentation during messages. |
| `appendSheetRow(env, sheetName, row)` | Unsafe for runtime transaction flow | Appends a row but first calls `ensureWorkbook()`. The name looks generic, but behavior is setup-coupled. | Yes | Yes: indirectly through `ensureWorkbook()` can add tabs and rewrite headers. | No | `accountingRepository.js` via `SheetsAccountingRepository.append()`. | Critical. Moving or reusing this as a generic writer can silently reintroduce broad schema verification in runtime. |
| `appendSheetRowNoEnsure(env, sheetName, row)` | Runtime-safe | Appends a row without workbook/schema setup. | No | No | Yes, if target sheet already exists and headers are correct. | `saveAccountingEntry()`, `saveReminderEntry()`. | Medium. Moving before row writers are separated can break cleaned accounting/reminder routing. |
| `readSheetRows(env, sheetName)` | Unsafe for runtime transaction flow | Reads rows but first calls `ensureWorkbook()`, so it is not a pure read. | Yes | Yes: indirectly through `ensureWorkbook()`. | No | `accountingRepository.js` via `SheetsAccountingRepository.list()`. | High. A read path can unexpectedly create tabs/rewrite headers. |
| `updateSheetRowByNumber(env, sheetName, rowNumber, row)` | Unsafe for runtime transaction flow | Updates a row but first calls `ensureWorkbook()`. | Yes | Yes: indirectly through `ensureWorkbook()`. | No | `accountingRepository.js` via `SheetsAccountingRepository.updateByKey()`. | High. A row update can unexpectedly create tabs/rewrite headers before updating. |
| `saveToSheets(env, data)` | Legacy-only | Legacy routed persistence to `PersonalExpenses`, `BusinessExpenses`, `Income`, `Debts`, `Receivables`, `Reminders`, plus `AuditTrail`; calls `ensureWorkbook()`. | Yes | Yes: indirectly through `ensureWorkbook()`. | No, except as controlled fallback outside shadow-clean paths. | `telegram.js`, `aiQueue.js`. | Critical. Moving/removing too early can break fallback behavior; leaving it callable can revive legacy accounting writes and schema writes. |
| `saveAccountingEntry(env, data, context)` | Runtime-safe | Clean shadow accounting writer to `AccountingEntries`; uses `appendSheetRowNoEnsure()`. | No | No | Yes, in shadow mode with pre-created `AccountingEntries`. | `accountingTelegram.js`. | Medium. Moving before row-builder tests exist can create column mapping regressions. |
| `saveReminderEntry(env, data)` | Runtime-safe | Dedicated reminder writer to `Reminders`; uses `appendSheetRowNoEnsure()`. | No | No | Yes for reminder runtime, not accounting transaction runtime. | Dynamic import in `providers/reminderProvider.js`. | Medium. Moving before provider imports are updated can break reminder persistence. |
| `logToSheets(env, rawText, parserUsed, result, error, confidence)` | Diagnostics-only | Appends diagnostics/error/parser rows to `Logs`; does not ensure schema. | No | No | Yes only for diagnostics side effects; not an accounting write. | `telegram.js`, `aiQueue.js`. | Low-to-medium. Moving incorrectly can remove observability or mix diagnostics with accounting writes. |
| `getReport(env, period, scope, reportType, businessProject)` | Report/Search-only | Reads legacy financial sheets and formats Persian report text. It uses private `readSheet()`, not exported `readSheetRows()`. | No | No | Not part of transaction writes; safe as report runtime. | `telegram.js`, `aiQueue.js`. | Medium. Depends on legacy sheet shapes and column indexes. |
| `searchTransactions(env, query)` | Report/Search-only | Reads legacy financial sheets and formats Persian search results. It uses private `readSheet()`. | No | No | Not part of transaction writes; safe as search runtime. | `telegram.js`. | Medium. Depends on legacy sheet shapes and column indexes. |

## Runtime-Safe Exports

These can be used in normal runtime only within their specific purpose and only if required tabs already exist.

- `getSheetHeaders(sheetName)`
  - Pure in-memory lookup.
  - Does not call Google APIs.

- `appendSheetRowNoEnsure(env, sheetName, row)`
  - Runtime-safe low-level append.
  - Does not create tabs or rewrite headers.
  - Fails if the target sheet is missing, which is the desired runtime behavior.

- `saveAccountingEntry(env, data, context)`
  - Runtime-safe accounting shadow writer.
  - Target: `AccountingEntries`.
  - Uses `appendSheetRowNoEnsure()`.

- `saveReminderEntry(env, data)`
  - Runtime-safe reminder writer.
  - Target: `Reminders`.
  - Uses `appendSheetRowNoEnsure()`.

## Setup-Only Exports

These must stay out of normal Telegram accounting/reminder/report/search runtime.

- `getAccountingCoreSheetNames()`
- `ensureAllSheets(env)`
- `listSheetTitles(env)`
- `formatSheetPresentation(env, sheetName, headers)`

Setup-only means admin verification, deployment verification, or a future explicit setup command. It does not mean first-user-message auto setup.

## Legacy-Only Exports

- `saveToSheets(env, data)`

This is the remaining legacy persistence path. It writes to old routed sheets and `AuditTrail`, and it calls `ensureWorkbook()`.

Current callers:

- `telegram.js`
  - Imported directly.
  - Used by `persistFinancialItem()` only when accounting-core mode does not skip legacy writes.

- `aiQueue.js`
  - Imported directly.
  - Used by `persistQueuedFinancialItem()` only if accounting-core mode does not skip legacy writes.

Boundary rule:

- Do not use `saveToSheets()` for cleaned shadow-mode accounting.
- Do not use it for reminders.
- Do not use it for new accounting-core flows.
- Keep it only as a compatibility fallback until all callers are intentionally retired.

## Unsafe Runtime Paths

These paths can accidentally reach schema/header setup during normal runtime if used incorrectly:

### Path 1: `appendSheetRow()`

Caller chain:

```text
SheetsAccountingRepository.append()
-> appendSheetRow()
-> ensureWorkbook()
-> writeHeaders()
```

Risk:

- A generic repository append can create tabs and rewrite headers before appending.

### Path 2: `readSheetRows()`

Caller chain:

```text
SheetsAccountingRepository.list()
-> readSheetRows()
-> ensureWorkbook()
-> writeHeaders()
```

Risk:

- A read operation can mutate workbook schema.

### Path 3: `updateSheetRowByNumber()`

Caller chain:

```text
SheetsAccountingRepository.updateByKey()
-> updateSheetRowByNumber()
-> ensureWorkbook()
-> writeHeaders()
```

Risk:

- A row update can mutate workbook schema before updating.

### Path 4: `saveToSheets()`

Caller chains:

```text
telegram.js persistFinancialItem()
-> saveToSheets()
-> ensureWorkbook()
-> writeHeaders()
```

```text
aiQueue.js persistQueuedFinancialItem()
-> saveToSheets()
-> ensureWorkbook()
-> writeHeaders()
```

Risk:

- If accounting-core mode is not configured to skip legacy writes, a normal financial message or queue retry can write legacy sheets and run broad schema setup.

### Path 5: `ensureAllSheets()`

Caller chain:

```text
ensureAllSheets()
-> ensureWorkbook()
-> writeHeaders()
```

Risk:

- No current direct caller found, but it is exported and broad. It must remain admin/setup-only.

### Path 6: `formatSheetPresentation()`

Caller chain:

```text
formatSheetPresentation()
-> Google Sheets batchUpdate()
```

Risk:

- Does not call `ensureWorkbook()`, but it writes presentation formatting. Must not run during normal user message processing.

## Current Callers / Importers

Known imports from `sheets.js`:

| Importer | Imported functions | Runtime area |
|---|---|---|
| `telegram.js` | `getReport`, `logToSheets`, `saveToSheets`, `searchTransactions` | Telegram text/media processing, reports/search, diagnostics, legacy fallback |
| `aiQueue.js` | `getReport`, `logToSheets`, `saveToSheets` | Queued Gemini retry, diagnostics, legacy fallback |
| `accountingTelegram.js` | `saveAccountingEntry` | Shadow accounting persistence bridge |
| `accountingRepository.js` | `appendSheetRow`, `getSheetHeaders`, `readSheetRows`, `updateSheetRowByNumber` | Generic repository adapter; currently unsafe because append/read/update helpers ensure workbook |
| `providers/reminderProvider.js` | dynamic import of `saveReminderEntry` | Reminder persistence |
| `work/sheet-presentation-formatter-tests.mjs` | `formatSheetPresentation` | Setup formatting test |

No direct current caller was found for:

- `ensureAllSheets(env)`
- `listSheetTitles(env)`
- `getAccountingCoreSheetNames()`

## Boundary Rules

1. Normal Telegram accounting runtime may use only:
   - `saveAccountingEntry()`
   - internal use of `appendSheetRowNoEnsure()`

2. Normal reminder runtime may use only:
   - `saveReminderEntry()`
   - internal use of `appendSheetRowNoEnsure()`

3. Diagnostics may use only:
   - `logToSheets()`

4. Report/search runtime may use only:
   - `getReport()`
   - `searchTransactions()`
   - private read-only helpers that do not call `ensureWorkbook()`

5. Setup/admin flows may use:
   - `ensureAllSheets()`
   - `listSheetTitles()`
   - `formatSheetPresentation()`
   - future dedicated setup commands

6. Runtime transaction flow must not call:
   - `ensureWorkbook()`
   - `ensureAllSheets()`
   - `writeHeaders()`
   - `formatSheetPresentation()`
   - `appendSheetRow()`
   - `readSheetRows()`
   - `updateSheetRowByNumber()`
   - `saveToSheets()` except controlled legacy fallback while compatibility remains

7. Any helper whose name sounds generic but calls `ensureWorkbook()` must be treated as unsafe for runtime transaction flow.

## Do-Not-Move-Yet List

Do not move these before tests and replacement boundaries are in place:

1. `saveToSheets()`
   - It is risky, but still imported by `telegram.js` and `aiQueue.js`.
   - Moving/removing it before callers are retired can break fallback behavior.

2. `appendSheetRow()`, `readSheetRows()`, `updateSheetRowByNumber()`
   - They are used by `accountingRepository.js`.
   - First decide whether repository behavior should be setup-aware or runtime-safe.

3. `getReport()` and `searchTransactions()`
   - They are read-only at runtime, but depend on legacy sheet names and column indexes.
   - Moving them before report/search coverage is expanded risks output regressions.

4. `saveAccountingEntry()` and `saveReminderEntry()`
   - They are clean runtime routes.
   - Move only after row builder mapping tests exist and current callers are updated.

5. `ensureAllSheets()` and `formatSheetPresentation()`
   - Keep in place until an explicit setup/admin command boundary exists.

## Recommended First Safe Code Change

Do not start by moving `telegram.js`, report/search, or legacy persistence.

The first safe code change should be small and mechanical:

1. Add tests that assert runtime paths do not call schema/setup writers:
   - accounting message route
   - reminder route
   - queued financial item route
   - report route
   - search route

2. Then extract pure row builders from `sheets.js` into a non-network module:
   - `normalizeRecord`
   - `accountingEntryRow`
   - `reminderRow`
   - legacy row builders only if needed by tests

Why this is safest:

- Pure row builders have no network calls.
- They can be tested without Google credentials.
- They reduce `sheets.js` responsibility without changing runtime behavior.
- They support future mapping audits before any adapter split.

## Test Requirements Before Refactor

Before moving any Sheets code, tests must prove:

1. Accounting runtime writes only to `AccountingEntries`.
2. Accounting runtime does not call:
   - `ensureWorkbook`
   - `ensureAllSheets`
   - `writeHeaders`
   - `formatSheetPresentation`
   - `appendSheetRow`

3. Reminder runtime writes only to `Reminders`.
4. Reminder runtime does not call schema/header/setup code.
5. Queue financial persistence uses the same accounting path as normal Telegram accounting.
6. Report/search paths perform zero appends, zero header writes, and zero `batchUpdate` calls.
7. Missing report/search sheets return Persian user-facing errors.
8. `saveAccountingEntry()` row mapping matches the approved `AccountingEntries` headers.
9. `saveReminderEntry()` row mapping matches the approved `Reminders` headers.
10. `saveToSheets()` remains covered as legacy-only until fully retired.

## Next Safest Step

Keep this as a documentation checkpoint.

Next, before any refactor, add or confirm tests that classify exported `sheets.js` functions by allowed runtime use:

- Runtime-safe exports are allowed in normal flow.
- Setup-only exports are forbidden in normal flow.
- Legacy-only exports are forbidden in shadow accounting flow.
- Diagnostics-only exports cannot be counted as accounting writes.
- Report/Search-only exports cannot perform schema writes.

After those tests exist, the next smallest implementation step is extracting pure row builders from `sheets.js` without changing any imports used by `telegram.js`.
