# Layer Classification Audit

Scope: `work/telegram-assistant/telegram.js` and `work/telegram-assistant/sheets.js`.

This audit is documentation only. It does not propose immediate code movement, schema changes, or runtime behavior changes.

## Current State

The current runtime is functional but still has broad modules:

- `telegram.js` is the Telegram webhook entrypoint, but it also coordinates parsing, Gemini fallback, pending clarifications, KV cache, persistence, message formatting, voice/photo/document handling, and Telegram API calls.
- `sheets.js` is the Google Sheets integration, but it also owns workbook setup, header definitions, row builders, legacy financial persistence, shadow accounting persistence, reminder persistence, logs, report reads, search reads, Persian labels, date/time formatting, and money formatting.
- Recent extraction work has already moved intent classification into `intentRouter.js` and text normalization into `normalizer.js`, but `telegram.js` and `sheets.js` still hold several layers at once.

Layer names used below are restricted to the approved list:

- Telegram Input
- Message Normalizer
- Intent Router
- Parser Layer
- Application Core
- Use Case
- Domain Module
- Port
- Adapter
- Infrastructure

## telegram.js Function Classification

| Function | Current responsibility | Actual runtime role | Layer classification |
|---|---|---|---|
| `handleTelegramUpdate(update, env)` | Receives Telegram webhook updates, authorizes chat id, dispatches by message type. | Main webhook boundary for text, voice, photo, and document messages. | Telegram Input |
| `sendMessage(env, chatId, text)` | Sends a Telegram `sendMessage` request. | Outbound Telegram HTTP adapter used by many flows. | Adapter |

Notes:

- Only these two functions are exported from `telegram.js`.
- Many non-exported functions inside `telegram.js` currently perform use-case orchestration and formatting, but they are not part of this exported-function classification table.

## sheets.js Function Classification

| Function | Current responsibility | Actual runtime role | Layer classification |
|---|---|---|---|
| `getSheetHeaders(sheetName)` | Returns configured headers for a sheet name. | Header lookup used by repository/setup/formatting paths. | Domain Module |
| `getAccountingCoreSheetNames()` | Returns accounting-core sheet names from config. | Setup/introspection helper for accounting-core sheets. | Domain Module |
| `ensureAllSheets(env)` | Gets Google token and runs broad workbook creation/header writing through `ensureWorkbook`. | Setup/admin-style schema initializer; unsafe for normal runtime if called in transaction flow. | Infrastructure |
| `listSheetTitles(env)` | Reads spreadsheet metadata and returns tab titles. | Read-only Google Sheets metadata adapter. | Adapter |
| `formatSheetPresentation(env, sheetName, headers)` | Applies Google Sheets presentation formatting for a specific tab. | Setup-only formatting adapter using `batchUpdate`. | Adapter |
| `appendSheetRow(env, sheetName, row)` | Gets Google token, calls `ensureWorkbook`, then appends row. | Legacy append helper that can trigger schema writes before append. | Infrastructure |
| `appendSheetRowNoEnsure(env, sheetName, row)` | Gets Google token and appends row without schema setup. | Runtime append adapter for cleaned routing paths. | Adapter |
| `readSheetRows(env, sheetName)` | Gets Google token and reads all rows from one sheet. | Read-only Sheets adapter. | Adapter |
| `updateSheetRowByNumber(env, sheetName, rowNumber, row)` | Gets Google token and updates a row by row number. | Row update adapter. | Adapter |
| `saveToSheets(env, data)` | Normalizes a parsed record, writes to legacy financial/reminder sheets, writes audit trail. | Legacy persistence use case plus adapter orchestration; still broad and schema-writing because it calls `ensureWorkbook`. | Use Case |
| `saveAccountingEntry(env, data, context)` | Normalizes data and appends one shadow accounting row to `AccountingEntries`. | Runtime shadow accounting writer for Telegram and queue accounting paths. | Use Case |
| `saveReminderEntry(env, data)` | Normalizes reminder data and appends one row to `Reminders`. | Dedicated reminder sheet persistence use case. | Use Case |
| `logToSheets(env, rawText, parserUsed, result, error, confidence)` | Appends parser/error diagnostics to `Logs`. | Diagnostics/logging writer. | Infrastructure |
| `getReport(env, period, scope, reportType, businessProject)` | Reads legacy financial sheets and formats Persian text reports. | Runtime report query plus presentation formatting. | Use Case |
| `searchTransactions(env, query)` | Reads legacy financial sheets, searches rows, formats Persian text. | Runtime search query plus presentation formatting. | Use Case |

## Mixed Responsibilities

### `telegram.js`

- Telegram inbound adapter and use-case orchestration are mixed in one file.
- Telegram outbound adapter (`sendMessage`, `sendTyping`, `getFile`) is mixed with business flow orchestration.
- Text command handling, pending clarification handling, Gemini fallback, cache handling, and persistence routing are all inside the same module.
- User-facing message formatting is mixed with the runtime message-processing flow.
- Voice/photo/document file download and Gemini/OCR-like parsing flow live beside normal text handling.

### `sheets.js`

- Google auth, low-level HTTP adapter functions, schema setup, row builders, reports, search, logging, and Persian presentation formatting all live in one module.
- `appendSheetRow()` is a low-level append helper but also calls broad workbook/schema setup.
- `saveToSheets()` combines legacy business routing, row building, audit logging, and schema setup.
- `getReport()` and `searchTransactions()` combine read queries with user-facing Persian text formatting.
- Header config for legacy sheets is mixed with infrastructure helpers.

## Architecture Violations

1. `telegram.js` imports and coordinates too many layers directly: Gemini, Sheets, Reminders, parser, cache, queue, intent router, and accounting Telegram bridge.
2. `telegram.js` contains Application Core behavior even though its exported boundary should ideally remain Telegram Input plus Telegram Adapter.
3. `sheets.js` contains both Port-like concepts and concrete Google Sheets Adapter behavior, so business code can still depend directly on storage implementation details.
4. `saveToSheets()` remains a legacy path that can create/rewrite schema through `ensureWorkbook`; this is not appropriate for normal runtime transaction persistence.
5. Reports and search are implemented inside `sheets.js`; they should later be separated from the Sheets adapter because they are use cases, not infrastructure.
6. Row builders for accounting, reminders, expenses, debts, and income are private to `sheets.js`, blocking clean testability and reuse.
7. Persian label/date/money formatting is duplicated conceptually between Telegram reply formatting and Sheets/report formatting.

## Safe Future Moves

These are safe candidates for later incremental moves, but not part of this audit task:

1. Move Telegram outbound functions together:
   - `sendMessage`
   - `sendTyping`
   - `getFile`
   - likely target: `telegramAdapter.js`

2. Move Telegram reply formatting together:
   - `formatSaved`
   - `formatBatchResult`
   - `summaryLine`
   - `formatClarificationPreview`
   - `formatPreview`
   - `getWelcome`
   - `getHelp`
   - `sendUnknownMessage` after separating the pure text from the send call
   - `categoryLabel`
   - `scopeLabel`

3. Move pending/KV helpers together:
   - `setPending`
   - `getPending`
   - `clearPending`
   - possibly voice transcript cache helpers

4. Move Sheets low-level adapter functions together:
   - `getAccessToken`
   - `appendRow`
   - `readSheet`
   - `updateRow`
   - `listSheetTitles`
   - `appendSheetRowNoEnsure`
   - `readSheetRows`
   - `updateSheetRowByNumber`

5. Move setup-only Sheets functions together:
   - `ensureAllSheets`
   - `ensureWorkbook`
   - `writeHeaders`
   - `formatSheetPresentation`
   - `getSheetMetadataByTitle`

6. Move row builders together:
   - `expenseRow`
   - `incomeRow`
   - `debtRow`
   - `reminderRow`
   - `accountingEntryRow`
   - `normalizeRecord`

7. Move reports/search together:
   - `getReport`
   - `searchTransactions`
   - `readExpenses`
   - `readIncomes`
   - `getBalanceListReport`
   - `debtSummary`
   - `formatExpenseReport`

## Do-Not-Move-Yet List

These should not move until their dependencies are clarified or covered by tests:

1. `processItems()` and `processMultipleItems()` in `telegram.js`
   - They are central orchestration points for validation, clarification, reminders, reports, and persistence.
   - Moving them before a use-case boundary exists would create a risky half-refactor.

2. `persistFinancialItem()` in `telegram.js`
   - It bridges shadow accounting, legacy persistence, and mode behavior.
   - It should wait until the persistence port/use-case boundary is explicit.

3. `saveToSheets()` in `sheets.js`
   - Legacy fallback paths may still depend on it.
   - Removing or moving it before all callers are replaced risks reviving legacy writes or schema writes.

4. `getReport()` and `searchTransactions()` in `sheets.js`
   - They are already cleaned to be read-only at runtime, but still depend on legacy sheet shapes.
   - Move only after report/search tests cover missing sheets, no schema writes, and expected Persian replies.

5. Voice/photo/document handlers in `telegram.js`
   - They depend on Telegram file download, Gemini media handling, caching, queue behavior, and parser processing.
   - They should wait until text flow is separated first.

## Dependencies Blocking Movement

- `telegram.js` still directly imports concrete implementations from `gemini.js`, `sheets.js`, `reminders.js`, `ruleParser.js`, `messageCache.js`, `aiQueue.js`, and `accountingTelegram.js`.
- `sheets.js` owns both sheet constants and row builders, so other modules cannot easily depend on a storage-independent row mapping layer.
- `saveAccountingEntry()` and `saveReminderEntry()` use private row builders, which blocks testing those mappings without hitting module internals.
- `appendSheetRow()` still includes `ensureWorkbook()`, making it unsafe as a generic runtime append helper.
- Report/search functions depend on legacy sheet column indexes, making movement risky without a dedicated report repository/query layer.
- User-facing formatting lacks a single localization/presentation module.

## Highest-Priority Unresolved Issue

The highest-priority architecture issue is still `sheets.js` mixing runtime storage adapter behavior with schema setup, row mapping, legacy persistence, diagnostics, reports, and presentation formatting.

This matters because a normal runtime flow can remain clean only if setup/schema-writing functions are kept away from transaction, reminder, report, and search paths. The current cleanup has reduced that risk, but the module boundary still makes accidental misuse easy.

## Next Safest Step

Do not move business orchestration yet.

The next safest small step is to extract a documentation-backed Sheets boundary plan before code changes:

1. Define which `sheets.js` exports are runtime-safe.
2. Define which exports are setup-only.
3. Define which exports are legacy-only.
4. Add or update tests that fail if runtime accounting, reminder, report, or search paths call schema setup.

After that, the safest code move would be a tiny extraction of pure row builders from `sheets.js`, because it can be tested without network calls and without changing runtime behavior.
