# Runtime Dependencies Inventory

This document lists every runtime-critical dependency on Google Sheets sheet names, header/column names, and column-index usage found in the repository (read-only analysis). For each dependency it includes: exact file, exact function, exact string, and why it is runtime-critical. At the end each dependency is classified as SAFE FOR ADAPTER, REQUIRES REFACTOR, or RUNTIME BLOCKER.

---

## Summary of scope
Analyzed files (focused): `sheets.js`, `accountingConfig.js`, `accountingRepository.js`, `accountingCore.js`, `telegram.js`, `accountingTelegram.js` and tests referencing the core repo. The app expects exact English sheet/tab names and exact English header strings in the first row of each sheet. Many code paths also rely on numeric column indexes derived from header order.

---

## Notation
- File: repository-relative path
- Function: exact JS function name or module location (top-level) where the string is used
- String: exact literal string or indexed column usage
- Runtime Critical: "yes" means changing this string/or index will break the running system

---

## 1) Sheet name dependencies (exact)

Note: All entries here are runtime-critical (the code references these names in API calls / sheet lookups / creation).

- File: `sheets.js`
  - Function: module top-level (`SHEETS` const)
  - String(s): `PersonalExpenses`, `BusinessExpenses`, `Income`, `Debts`, `Receivables`, `Reminders`, `Logs`, `AuditTrail`
  - Runtime Critical: yes
  - Why: `sheets.js` uses these names to read/write via the Google Sheets API and to write header rows (ensureWorkbook/ensureAllSheets).

- File: `accountingConfig.js`
  - Function: module top-level (`ACCOUNTING_CORE_SHEETS` const)
  - String(s): (complete list)
    - `Users`, `WorkflowState`, `IdempotencyKeys`, `AuditEvents`, `AccountingPeriods`, `Currencies`, `ExchangeRates`, `Accounts`, `EntityTypes`, `Entities`, `EntityAliases`, `Products`, `Units`, `Transactions`, `TransactionLines`, `LedgerBatches`, `Ledger`, `InventoryLots`, `InventoryMovements`, `PurchaseSaleMatches`, `AdvancePayments`, `AdvanceAllocations`, `PaymentAllocations`, `Projects`, `Shipments`, `ShipmentItems`, `ShipmentCostAllocations`, `Documents`, `Receipts`, `OCRAudit`, `TransactionLocks`, `Reversals`, `Invoices`, `InvoiceItems`, `Statements`, `PdfExports`, `ContextState`, `TransactionsArchive`, `LedgerArchive`, `ReceiptsArchive`, `ShipmentsArchive`, `AuditEventsArchive`
  - Runtime Critical: yes
  - Why: `accountingCore.js` and repository code use these constants as the canonical sheet/tab names for all accounting core persistence operations and seeding.

- File: `telegram.js`
  - Function: `targetSheetForItem` (function)
  - String(s): returned sheet names: `'Transactions'`, `'BusinessExpenses'`, `'PersonalExpenses'`, `'Receivables'`, `'Income'`, `'Debts'`, `'Reminders'`
  - Runtime Critical: yes
  - Why: This function determines which sheet the runtime writes to; the returned literal is passed into `saveToSheets`/`saveCleanAccountingEntry`/repository code.

- File: `accountingRepository.js`
  - Function: `append(sheetName, record)`, `list(sheetName)`, `findOne(sheetName, ...)`, `updateByKey(sheetName, ...)`
  - String(s): `sheetName` parameter values (practically always one of the `ACCOUNTING_CORE_SHEETS` values or `SHEETS` values above)
  - Runtime Critical: yes
  - Why: All persistence uses exact sheet names when calling `appendSheetRow`/`readSheetRows`/`updateSheetRowByNumber` in `sheets.js`.

- File: `accountingCore.js`
  - Function: many (e.g., `initializeReferenceData`, `createPendingFromParsedItem`, `append*`, etc.)
  - String(s): uses `S.<KEY>` (where `S` is `ACCOUNTING_CORE_SHEETS`) to address sheets like `S.CURRENCIES`, `S.UNITS`, `S.ACCOUNTS`, `S.WORKFLOW_STATE`, `S.TRANSACTIONS`, `S.TRANSACTION_LINES`, etc.
  - Runtime Critical: yes
  - Why: Business workflows append/find/update rows by those sheet names.

---

## 2) Header / column name dependencies (exact)

The code defines header arrays and relies on those exact strings to build rows and to map object keys to columns. These header strings appear in either `sheets.js` (legacy HEADERS) or `accountingConfig.js` (`ACCOUNTING_CORE_HEADERS`). All are runtime-critical.

### Legacy headers (`sheets.js` - `LEGACY_HEADERS`)
- File: `sheets.js`
  - Function: module top-level (LEGACY_HEADERS / HEADERS)
  - Strings / sheets:
    - `PersonalExpenses` / `BusinessExpenses` headers (exact order):
      - `date`, `account_scope`, `type`, `amount_rial`, `currency_original`, `amount_original`, `category`, `description`, `person`, `business_project`, `raw_text`, `confidence`, `created_at`, `status`
    - `Income` headers (exact order):
      - `date`, `account_scope`, `amount_rial`, `currency_original`, `amount_original`, `category`, `description`, `person`, `customer_name`, `business_project`, `raw_text`, `confidence`, `created_at`
    - `Debts` / `Receivables` headers (exact order):
      - `date`, `person`, `amount_rial`, `description`, `due_date`, `status`, `paid_amount_rial`, `remaining_amount_rial`, `raw_text`, `created_at`
    - `Reminders` headers: `title`, `description`, `reminder_datetime`, `status`, `raw_text`, `created_at`
    - `Logs` headers: `timestamp`, `raw_text`, `parser_used`, `result_json`, `error`, `confidence`
    - `AuditTrail` headers: `timestamp`, `action`, `record_type`, `record_id`, `old_value`, `new_value`, `raw_user_command`
  - Runtime Critical: yes
  - Why: `ensureAllSheets` writes these headers; `recordToRow` creates an ordered row based on these exact header strings; report routines read rows assuming these header orders.

### Accounting core headers (`accountingConfig.js` - `ACCOUNTING_CORE_HEADERS`)
- File: `accountingConfig.js`
  - Function: module top-level (`ACCOUNTING_CORE_HEADERS` mapping)
  - Strings: large list of snake_case header keys per core sheet; examples (Transactions):
    - `transaction_id`, `correlation_id`, `idempotency_key`, `transaction_type`, `status`, `transaction_date`, `account_id`, `entity_id`, `entity_type_id`, `project_id`, `shipment_id`, `invoice_id`, `receipt_id`, `amount`, `currency_id`, `exchange_rate_id`, `exchange_rate`, `base_currency_amount`, `base_currency_id`, `category`, `subcategory`, `description`, `raw_text`, `source`, `parser_used`, `confidence`, `is_locked`, `created_at`, `created_by`, `posted_at`, `posted_by`, `voided_at`, `voided_by`, `reversed_at`, `reversed_by`, `version`, `posting_blockers`
  - Runtime Critical: yes
  - Why: `AccountingRepository.headers()` uses `getSheetHeaders` to validate header sets; `recordToRow` and `rowToRecord` depend on these strings for mapping values into correct column positions when appending/updating/reading.

---

## 3) Column-index dependencies (explicit numeric indexing in code)

These are implicit dependencies on header order: changing header order or adding rows above the header will break interpretation. Listed are the explicit numeric indices used in code and where.

- File: `sheets.js`
  - Function: `readExpenses` / `readIncomes` / `getReport` / `getBalanceListReport`
  - Usage & indices (relative to header row, data row arrays returned by API):
    - `row[0]` — date column (used in `matchPeriod`) — sheet(s): PersonalExpenses, BusinessExpenses, Income, Debts, Receivables — Runtime Critical: yes
    - `row[3]` — amount (PersonalExpenses/BusinessExpenses) — Runtime Critical: yes
    - `row[2]` — amount (Income, Debts/Receivables where used) — Runtime Critical: yes
    - `row[6]` — category (PersonalExpenses / BusinessExpenses) — Runtime Critical: yes
    - `row[7]` — description (PersonalExpenses / BusinessExpenses) and also `remaining_amount_rial` in Debts/Receivables depending on sheet — Runtime Critical: yes
    - `row[9]` — business_project (BusinessExpenses / Income) — Runtime Critical: yes
    - `row[11]` / `row[12]` / `row[13]` — `confidence`, `created_at`, `status` (used to filter active rows in `readExpenses`) — Runtime Critical: yes
  - Exact code references:
    - `readExpenses`: filters `matchPeriod(row[0], ...) && isActive(row[13])` and `filter(row => matchCategory(row[6], filters.category))` — so indices 0, 6, 13 are critical for `PersonalExpenses` and `BusinessExpenses`.
    - Business filter: `.filter(row => scope === 'all' || isBusinessScope(row[1]))` — index 1 is `account_scope`.

- File: `sheets.js`
  - Function: `getBalanceListReport`
  - Usage: `filter(row => isActive(row[5]) && (parseFloat(row[7]) || parseFloat(row[2]) || 0) > 0)` — indices 5 = `status`, 7 = `remaining_amount_rial`, 2 = `amount_rial` — Runtime Critical: yes (Debts/Receivables)

- File: `sheets.js`
  - Function: `searchTransactions`
  - Usage: uses a `sources` array with explicit `amountIndex`, `descIndex`, `dateIndex` values:
    - `PersonalExpenses`/`BusinessExpenses`: `amountIndex: 3`, `descIndex: 7`, `dateIndex: 0`
    - `Income`: `amountIndex: 2`, `descIndex: 6`, `dateIndex: 0`
    - `Debts`/`Receivables`: `amountIndex: 2`, `descIndex: 3`, `dateIndex: 0`
  - Runtime Critical: yes
  - Why: search output formatting depends on these numeric indices mapping to the expected columns.

- File: `accountingRepository.js`
  - Function: `list(sheetName)` — uses `readSheetRows` and then `.slice(1).filter(...).map((row, index) => ({ ...rowToRecord(row, headers), __rowNumber: index + 2 }))`
  - Implicit index dependency: `rowToRecord` maps values into object fields using `headers` order from `getSheetHeaders(sheetName)`. If header strings or order change, mapping breaks. Runtime Critical: yes

- File: `accountingRepository.js`
  - Function: `updateByKey(sheetName, key, value, patch)` — finds current record via `findOne` which depends on `list` mapping. Runtime Critical: yes

---

## 4) Constants / ID dependencies (exact strings)

These are treated as canonical identifiers in logic and data; changing them will break lookups and business logic.

- File: `accountingConfig.js` (module-level constants)
  - `CORE_CURRENCIES` entries: `currency_id` values: `IRR`, `TOMAN`, `USD`, `RUB` — used in logic for exchange rates and currency normalization — Runtime Critical: yes
  - `CORE_EXCHANGE_RATES` example ids: `rate_IRR_IRR_1`, `rate_TOMAN_IRR_10` — used in `getApprovedExchangeRate` and lookups — Runtime Critical: yes
  - `CORE_UNITS` entries: `unit_id`/`unit_code` `kg`, `ton`, `box` — used by accounting core workflows — Runtime Critical: yes
  - `CORE_ENTITY_TYPES` `entity_type_id` values: e.g. `farmer`, `supplier`, `broker`, `driver`, ... — used by `ensureEntity` logic and classification — Runtime Critical: yes
  - `CORE_DEFAULT_ACCOUNTS` `account_id` values: `acc_mellat_toman`, `acc_saderat_toman`, `acc_cash_toman`, `acc_business_cash_toman`, `acc_business_bank_irr`, `acc_personal_bank_toman` — used by default account selection in `accountingTelegram.js` and `accountingCore.js` — Runtime Critical: yes
  - Enumerations: `TRANSACTION_STATUS` values `['pending','posted','void','reversed']` and `INVENTORY_MOVEMENT_TYPES` — used across core logic — Runtime Critical: yes

- Why: These constants are seeded into the sheets, used as keys for find/update operations, and used in code logic. They are not display labels; they are identifiers.

---

## 5) Runtime call path (high-level)

1. `index.js` (Cloudflare Worker entry) receives webhook POST → calls `handleTelegramUpdate` in `telegram.js`.
2. `telegram.js` parses message, validates, may call `saveToSheets` (legacy write path) or `persistFinancialItem`.
3. `persistFinancialItem` (in `telegram.js`) decides:
   - If using accounting core: calls `saveParsedItemToAccountingCore` in `accountingTelegram.js`.
   - Else: calls `saveToSheets` in `sheets.js` directly.
4. `accountingTelegram.saveParsedItemToAccountingCore` calls `createSheetsAccountingCore(env, options)` (from `accountingCore.js`) and invokes `core.createPendingFromParsedItem()` or other core methods.
5. `accountingCore` uses a `SheetsAccountingRepository` which calls into `accountingRepository.js` methods (`append`, `list`, `findOne`, `updateByKey`) passing sheet names defined in `ACCOUNTING_CORE_SHEETS`.
6. `accountingRepository` calls `sheets.appendSheetRow`, `sheets.readSheetRows`, and `sheets.updateSheetRowByNumber` in `sheets.js`, which issue Google Sheets API calls using the sheet/tab names and expect the header row to match the header arrays defined in code.

All of the above assume exact sheet names and header strings defined in `sheets.js` and `accountingConfig.js`.

---

## 6) Classification (per dependency group)

- RUNTIME BLOCKER (changing these will break the running system immediately):
  - Any sheet/tab name listed in `SHEETS` (legacy) or `ACCOUNTING_CORE_SHEETS` (core). Examples: `PersonalExpenses`, `Transactions`, `Currencies`, `Units`, `Accounts`, etc.
  - All header strings in `LEGACY_HEADERS` and `ACCOUNTING_CORE_HEADERS` — code uses these strings to create rows and map object keys to columns.
  - All numeric column indices used in `sheets.js` reporting (`row[0]`, `row[2]`, `row[3]`, `row[6]`, `row[7]`, `row[9]`, `row[11]`, `row[12]`, `row[13]`) — these implicitly rely on header order and presence.
  - Core constants/IDs: currency ids (`IRR`, `TOMAN`), account ids (`acc_*`), unit ids (`kg`, `ton`) and other enumerations.

- REQUIRES REFACTOR (possible to change but needs code changes/adapters to remain compatible):
  - Presenting business-facing Persian sheet tab names and Persian column headers while keeping runtime identifiers intact — requires either an adapter layer in code or a separate UI workbook and/or a metadata mapping. Any change to code to resolve name mapping would be a refactor.
  - Introducing a runtime lookup (metadata) that maps internal sheet keys to runtime sheet titles (requires code changes in `sheets.js`/`accountingRepository.js`).

- SAFE FOR ADAPTER (non-runtime breaking, safe to localize without changing runtime):
  - Documentation (`SETUP.md`, README) references of English sheet names.
  - Creating a separate read-only UI spreadsheet with Persian tab names and Persian header row that uses `IMPORTRANGE` from the canonical English workbook.
  - Adding a `SheetMetadata` tab to the same workbook with mapping rows (internal_name ⇄ display_name_fa) — purely metadata and does not change the header row or sheet title used by the runtime.

---

## 7) Complete listing (per-file extract of the runtime-critical items)

(Condensed — the prior sections contain the full exact strings. This section maps file → functions → critical strings for quick scanning.)

- `sheets.js` (module top-level): `SHEETS` (PersonalExpenses, BusinessExpenses, Income, Debts, Receivables, Reminders, Logs, AuditTrail); `LEGACY_HEADERS` arrays with exact header strings as listed above; code uses numeric indices in `readExpenses`, `readIncomes`, `getBalanceListReport`, `searchTransactions`.

- `accountingConfig.js` (module top-level): `ACCOUNTING_CORE_SHEETS` (full list above); `ACCOUNTING_CORE_HEADERS` (header arrays for each core sheet; `Transactions` header array shown above); constants `CORE_CURRENCIES`, `CORE_UNITS`, `CORE_DEFAULT_ACCOUNTS`, `CORE_ENTITY_TYPES` with exact `*_id` values.

- `accountingRepository.js`:
  - `headers(sheetName)` → calls `getSheetHeaders(sheetName)` which relies on the exact header arrays defined in `sheets.js`/`accountingConfig.js`.
  - `append` uses `appendSheetRow(this.env, sheetName, row)` — sheetName must match runtime tab title.
  - `list` uses `readSheetRows(this.env, sheetName)` and constructs records via `rowToRecord(row, headers)`.

- `accountingCore.js`:
  - `initializeReferenceData` uses `S.CURRENCIES`, `S.EXCHANGE_RATES`, `S.UNITS`, `S.ENTITY_TYPES`, `S.ACCOUNTS` and `appendIfMissing` which calls repository append/find functions. Sheet names and header keys are critical.
  - Many other core functions append/read from `S.TRANSACTIONS`, `S.TRANSACTION_LINES`, etc.

- `telegram.js`:
  - `targetSheetForItem` returns sheet names (strings) used elsewhere to route legacy writes.
  - Reporting commands call `getReport` which uses `sheets.js` read code (which relies on header order and names).

---

## 8) Final notes / next steps (documentation only)

- This is a read-only inventory; no code changed.
- If you would like, I can convert this inventory into a CSV with one dependency per row (columns: DependencyType, File, Function, ExactString, ColumnIndex, RuntimeCritical, Classification) for import into planning tools.
- Alternatively I can produce a `docs/SheetMetadata-template.csv` listing all internal sheet names and headers (empty display_name_fa column) to start a localization mapping — this would be purely documentation and not modify runtime behavior.

---

Generated on 2026-06-09.
