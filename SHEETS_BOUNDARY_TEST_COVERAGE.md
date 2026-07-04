# Sheets Boundary Test Coverage

Scope: existing tests related to `work/telegram-assistant/sheets.js` runtime boundaries.

Source context:

- `docs/LAYER_CLASSIFICATION.md`
- `docs/SHEETS_BOUNDARY_PLAN.md`

This is a read-only audit. No runtime code, tests, imports, schema, or files were moved or refactored.

## Current State

The project already has useful mocked runtime tests for the main cleaned flows:

- Telegram accounting runtime.
- Reminder runtime.
- Queued Gemini financial retry runtime.
- Report/search read-only runtime.
- Sheet presentation setup formatting.

These tests mostly verify forbidden setup behavior by observing HTTP side effects:

- metadata reads
- header writes
- `batchUpdate` calls
- appended target sheets

However, coverage is not complete. The highest gaps are:

- `AccountingEntries` row mapping is not asserted column-by-column.
- `Reminders` row mapping is not asserted column-by-column.
- `SheetsAccountingRepository` still uses exported helpers that call `ensureWorkbook()`, but there is no dedicated boundary test proving or quarantining that behavior.
- Some forbidden calls are protected indirectly through mocked request counters, not through direct function-call spies.

## Existing Test Files Found

| Test file | Main area covered | Relevant boundary coverage |
|---|---|---|
| `work/routing-e2e-tests.mjs` | Telegram text accounting and reminder routing | Verifies accounting appends to `AccountingEntries`; reminder appends to `Reminders`; no `Logs` append in those cases. Does not assert metadata/header/batch counters. |
| `work/reminder-routing-e2e-tests.mjs` | Reminder runtime | Verifies `Reminders` append, no `AccountingEntries`, no `Logs`, no `AuditTrail`, zero metadata reads, zero header writes, zero `batchUpdate`. |
| `work/queue-routing-e2e-tests.mjs` | Queued Gemini financial runtime | Verifies queued financial item appends to `AccountingEntries`, no legacy sheets, no `Logs`, zero metadata reads, zero header writes, zero `batchUpdate`. |
| `work/report-search-readonly-tests.mjs` | Report and search runtime | Verifies report/search perform reads only, zero appends, zero metadata reads, zero header writes, zero `batchUpdate`; verifies missing sheet returns Persian error. |
| `work/sheet-presentation-formatter-tests.mjs` | Setup-only presentation formatting | Verifies formatting uses metadata read and one `batchUpdate`, touches only intended sheet id, and does not append or write headers. |
| `work/provider-interface-tests.mjs` | Reminder/notes provider abstraction | Uses `MockReminderProvider` and `MockNotesProvider`; does not test `saveReminderEntry()` or Google Sheets writes. |
| `work/accounting-core-tests.mjs` | In-memory accounting core | Uses `MemoryAccountingRepository`; does not test Sheets adapter/runtime boundaries. |
| `work/account-registry-tests.mjs` | Account registry | Not relevant to Sheets boundary. |

## Covered Runtime Boundaries

### 1. Accounting Telegram Runtime

1. Existing test: yes.
2. Test file: `work/routing-e2e-tests.mjs`.
3. Covered behavior:
   - A simple accounting message appends one row to `AccountingEntries`.
   - It does not append to `Reminders`.
   - It does not append to `Logs`.
   - Final Telegram reply includes a trace id.
4. Boundary risk not covered:
   - Does not assert zero metadata reads.
   - Does not assert zero header writes.
   - Does not assert zero `batchUpdate`.
   - Does not inspect exact appended row values or column mapping.
   - Does not explicitly prove `saveToSheets()` was not called; it only proves no legacy target sheet was appended in this scenario.
5. Missing test to add later:
   - Add accounting runtime boundary test that asserts:
     - appended sheets exactly `['AccountingEntries']`
     - metadata reads = 0
     - header writes = 0
     - batch updates = 0
     - legacy sheets = 0
     - row array matches approved `AccountingEntries` headers.
6. Requires mocks/stubs:
   - Yes. Mock Google OAuth, Sheets append, metadata, header writes, `batchUpdate`, and Telegram `sendMessage`.

### 2. Reminder Runtime

1. Existing test: yes.
2. Test files:
   - `work/reminder-routing-e2e-tests.mjs`
   - partial broader coverage in `work/routing-e2e-tests.mjs`
3. Covered behavior:
   - Reminder message appends one row to `Reminders`.
   - Does not append to `AccountingEntries`.
   - Does not append to `Logs`.
   - Does not append to `AuditTrail`.
   - Does not perform metadata reads.
   - Does not perform header writes.
   - Does not perform `batchUpdate`.
   - Creates reminder KV key.
   - Telegram reply includes trace id.
4. Boundary risk not covered:
   - Does not assert exact `Reminders` row array values against headers.
   - Does not directly prove `saveToSheets()` is not called; it proves by absence of `AuditTrail` and legacy append side effects.
5. Missing test to add later:
   - Add `saveReminderEntry()` row mapping test for:
     - `title`
     - `description`
     - `reminder_datetime`
     - `status`
     - `raw_text`
     - `created_at`
6. Requires mocks/stubs:
   - Yes for routing runtime. A pure row-mapping test would require either exported row builders or an isolated mocked append capture.

### 3. Queued Financial Item Runtime

1. Existing test: yes.
2. Test file: `work/queue-routing-e2e-tests.mjs`.
3. Covered behavior:
   - Queue retry calls Gemini once.
   - Parsed financial item appends to `AccountingEntries`.
   - Does not append to `Logs`.
   - Does not append to legacy sheets: `PersonalExpenses`, `BusinessExpenses`, `Income`, `Debts`, `Receivables`, `Reminders`, `AuditTrail`.
   - Does not perform metadata reads.
   - Does not perform header writes.
   - Does not perform `batchUpdate`.
   - Queue key is deleted after success.
4. Boundary risk not covered:
   - Does not assert exact `AccountingEntries` row mapping.
   - Does not directly spy that `saveToSheets()` was skipped; it proves this by absence of legacy append side effects.
   - Does not cover queue failure path where `logToSheets()` writes diagnostics.
5. Missing test to add later:
   - Add queue boundary test for failure path:
     - `logToSheets()` may append only to `Logs`.
     - No accounting or legacy write occurs on failed Gemini parse.
     - No schema writes occur on failure.
6. Requires mocks/stubs:
   - Yes. Needs mocked Gemini, KV, Telegram, OAuth, and Sheets endpoints.

### 4. Report Runtime

1. Existing test: yes.
2. Test file: `work/report-search-readonly-tests.mjs`.
3. Covered behavior:
   - `/report_daily` reads expected legacy sheets.
   - Performs zero appends.
   - Performs zero metadata reads.
   - Performs zero header writes.
   - Performs zero `batchUpdate`.
   - Missing sheet produces Persian user-facing error.
4. Boundary risk not covered:
   - Does not cover every report command variant.
   - Does not explicitly spy on private `ensureWorkbook()` or `writeHeaders()`, but zero metadata/header/batch side effects strongly protects this path.
5. Missing test to add later:
   - Add report variants:
     - `/report_monthly`
     - `/report_personal`
     - `/report_business`
     - `/report_export`
     - `/debts`
     - `/receivables`
6. Requires mocks/stubs:
   - Yes. Mock Sheets reads and Telegram send.

### 5. Search Runtime

1. Existing test: yes.
2. Test file: `work/report-search-readonly-tests.mjs`.
3. Covered behavior:
   - `/search ...` reads legacy sheets.
   - Performs zero appends.
   - Performs zero metadata reads.
   - Performs zero header writes.
   - Performs zero `batchUpdate`.
4. Boundary risk not covered:
   - Does not cover missing sheet during search specifically; missing sheet scenario is covered for report.
   - Does not cover no-result search response.
5. Missing test to add later:
   - Add search missing-sheet and no-result cases with the same no-schema-write assertions.
6. Requires mocks/stubs:
   - Yes. Mock Sheets reads and Telegram send.

### 6. Accounting Repository Runtime

1. Existing test: partial, but not for Sheets boundary.
2. Test file:
   - `work/accounting-core-tests.mjs` uses `MemoryAccountingRepository`.
   - No test was found for `SheetsAccountingRepository`.
3. Covered behavior:
   - In-memory accounting core workflows work.
   - `MemoryAccountingRepository` supports append/list/update behavior.
4. Boundary risk not covered:
   - `SheetsAccountingRepository.append()` calls `appendSheetRow()`, which calls `ensureWorkbook()`.
   - `SheetsAccountingRepository.list()` calls `readSheetRows()`, which calls `ensureWorkbook()`.
   - `SheetsAccountingRepository.updateByKey()` calls `updateSheetRowByNumber()`, which calls `ensureWorkbook()`.
   - There is no test documenting or protecting this setup-coupled behavior.
5. Missing test to add later:
   - Add a repository boundary test that proves the current Sheets repository is setup-coupled and must not be used in normal Telegram transaction runtime until cleaned.
   - Later, after cleanup, add tests proving repository append/list/update do not call schema setup.
6. Requires mocks/stubs:
   - Yes. Mock OAuth, metadata reads, header writes, appends, reads, and updates.

### 7. `saveAccountingEntry` Row Mapping

1. Existing test: partial.
2. Test files:
   - `work/routing-e2e-tests.mjs`
   - `work/queue-routing-e2e-tests.mjs`
3. Covered behavior:
   - Rows are appended to `AccountingEntries`.
   - No legacy target sheets are appended in tested shadow paths.
4. Boundary risk not covered:
   - No test asserts the exact row array.
   - No test maps each value to the approved Persian header:
     - `تاریخ`
     - `ساعت`
     - `نوع تراکنش`
     - `دسته‌بندی`
     - `شرح`
     - `مبلغ`
     - `واحد پول`
     - `حساب`
     - `حوزه`
     - `طرف حساب`
     - `پروژه`
     - `وضعیت`
     - `کد پیگیری`
   - The current tests would not catch column-order drift if the append still targets `AccountingEntries`.
5. Missing test to add later:
   - Add a row mapping test that captures appended body values and compares every column to the approved header order.
6. Requires mocks/stubs:
   - Yes, unless row builders are extracted as pure functions later.

### 8. `saveReminderEntry` Row Mapping

1. Existing test: partial.
2. Test files:
   - `work/reminder-routing-e2e-tests.mjs`
   - broader coverage in `work/routing-e2e-tests.mjs`
3. Covered behavior:
   - Rows are appended to `Reminders`.
   - No accounting/log/audit rows are appended in tested reminder path.
4. Boundary risk not covered:
   - No test asserts the exact row array:
     - `title`
     - `description`
     - `reminder_datetime`
     - `status`
     - `raw_text`
     - `created_at`
   - It does not verify status normalization or timestamp placement.
5. Missing test to add later:
   - Add a row mapping test that captures `saveReminderEntry()` append body and checks exact column order.
6. Requires mocks/stubs:
   - Yes, unless row builders are extracted as pure functions later.

## Missing Runtime Boundary Tests

The following tests are still missing:

1. Accounting runtime no-schema-write test with explicit counters.
2. `saveAccountingEntry()` exact row mapping test.
3. `saveReminderEntry()` exact row mapping test.
4. Queue failure-path diagnostics-only test.
5. Search missing-sheet test.
6. Search no-result test.
7. Report command variants no-schema-write tests.
8. `SheetsAccountingRepository` boundary test.
9. Direct guard test proving `appendSheetRow()`, `readSheetRows()`, and `updateSheetRowByNumber()` are unsafe/setup-coupled until replaced.
10. Legacy fallback test for `saveToSheets()` clearly marked as legacy-only, showing it calls schema setup and writes legacy targets.

## Forbidden Calls Not Yet Protected By Tests

| Forbidden call | Current protection level | Gap |
|---|---|---|
| `ensureWorkbook` | Partially protected by zero metadata/header assertions in reminder, queue, report/search tests. | Accounting Telegram runtime test does not assert metadata/header/batch counters. Repository paths are not protected. |
| `ensureAllSheets` | No direct runtime caller found. | No test explicitly proves it is absent from runtime paths. |
| `writeHeaders` | Partially protected by zero header write assertions. | Accounting Telegram runtime test lacks header write assertion. |
| `formatSheetPresentation` | Covered as setup-only by `sheet-presentation-formatter-tests.mjs`; runtime tests assert zero `batchUpdate` in some flows. | Accounting Telegram runtime test lacks zero `batchUpdate` assertion. |
| `appendSheetRow` | Not directly protected. | `accountingRepository.js` still imports it; no repository boundary test exists. |
| `readSheetRows` | Not directly protected. | `accountingRepository.js` still imports it; no repository boundary test exists. |
| `updateSheetRowByNumber` | Not directly protected. | `accountingRepository.js` still imports it; no repository boundary test exists. |
| `saveToSheets` in shadow accounting flow | Indirectly protected by target-sheet assertions in accounting/queue tests. | No direct spy; accounting route test lacks explicit no-schema-write counters. |

## Highest-Risk Untested Path

The highest-risk untested path is `SheetsAccountingRepository`.

Reason:

```text
SheetsAccountingRepository.append()
-> appendSheetRow()
-> ensureWorkbook()
-> writeHeaders()
```

```text
SheetsAccountingRepository.list()
-> readSheetRows()
-> ensureWorkbook()
-> writeHeaders()
```

```text
SheetsAccountingRepository.updateByKey()
-> updateSheetRowByNumber()
-> ensureWorkbook()
-> writeHeaders()
```

The in-memory accounting core is tested, but the Sheets-backed repository boundary is not. If future code switches from `MemoryAccountingRepository` or shadow row writers to `SheetsAccountingRepository` in runtime, schema/header writes could return.

## Recommended First Test To Add

Add a focused accounting Telegram runtime boundary test or extend `work/routing-e2e-tests.mjs`.

Minimum assertions:

- accounting message appends exactly one row
- target sheet is exactly `AccountingEntries`
- legacy sheets receive zero rows
- `Logs` receives zero rows for successful parse
- metadata reads = 0
- header writes = 0
- `batchUpdate` calls = 0
- appended row body matches the approved `AccountingEntries` header order

Why first:

- It protects the most important user path.
- It closes the current gap in `routing-e2e-tests.mjs`.
- It gives confidence before extracting row builders from `sheets.js`.

## Do-Not-Refactor-Yet List

Do not refactor these until the missing tests above exist:

1. `saveAccountingEntry()`
   - Needs exact row mapping coverage first.

2. `saveReminderEntry()`
   - Needs exact row mapping coverage first.

3. `appendSheetRowNoEnsure()`
   - Used by clean runtime writers.

4. `saveToSheets()`
   - Still imported by `telegram.js` and `aiQueue.js` for fallback behavior.

5. `SheetsAccountingRepository`
   - Needs a boundary decision and tests before cleanup.

6. `getReport()` and `searchTransactions()`
   - They have useful read-only coverage but still depend on legacy sheet shapes.

## Next Safest Step

Keep this as a documentation checkpoint.

Next safest implementation step, after approval, is test-only:

1. Extend accounting runtime E2E coverage to count:
   - metadata reads
   - header writes
   - `batchUpdate`

2. Add exact row mapping assertions for:
   - `AccountingEntries`
   - `Reminders`

3. Add a dedicated `SheetsAccountingRepository` boundary test showing current setup-coupled behavior.

Only after those tests exist should pure row builders be extracted from `sheets.js`.
