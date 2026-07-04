# Dependency Map (selected runtime files)

This document maps imports/exports and classifies each file (no code changes performed).

Files analyzed
- index.js — Startup path
- telegram.js — Runtime path
- accountingTelegram.js — Runtime path
- accountingCore.js — Runtime path
- accountingRepository.js — Runtime path
- sheets.js — Runtime path

Overview
- Entrypoint: `index.js` (Cloudflare Worker) receives requests and scheduled events and delegates to handlers.
- Message handling: `telegram.js` is the primary message processing runtime module.
- Accounting integration: `telegram.js` calls `accountingTelegram.js`, which delegates to `accountingCore.js` (business logic) and `sheets.js` (legacy persistence).
- Persistence: `accountingCore.js` uses `accountingRepository.js` which uses `sheets.js` to talk to Google Sheets.

Per-file details

- index.js (Startup path)
  - Depends on: ./telegram.js, ./aiQueue.js, ./diagnostics.js, ./reminders.js
  - Imported by: Cloudflare Worker runtime (entry)
  - Notes: Exposes the `fetch`/`scheduled` entry points and calls `handleTelegramUpdate` on webhook POST.

- telegram.js (Runtime path)
  - Depends on: ./gemini.js, ./sheets.js, ./reminders.js, ./ruleParser.js, ./messageCache.js, ./aiQueue.js, ./accountingTelegram.js, ./accountTracking.js, ./diagnostics.js
  - Imported by: ./index.js
  - Exports: `handleTelegramUpdate`, `sendMessage`
  - Notes: Central orchestrator for parsing, validation, AI integration, formatting, replies, and persistence decisions.

- accountingTelegram.js (Runtime path)
  - Depends on: ./accountingCore.js, ./sheets.js
  - Imported by: ./telegram.js
  - Exports: `accountingCoreMode`, `shouldUseAccountingCore`, `shouldSkipLegacyWrite`, `saveParsedItemToAccountingCore`
  - Notes: Thin adapter deciding between accounting core and legacy sheet writes; contains `shadow`/`enabled` mode behavior.

- accountingCore.js (Runtime path)
  - Depends on: ./accountingConfig.js, ./accountingRepository.js
  - Imported by: ./accountingTelegram.js, tests (accounting-core-tests.mjs)
  - Exports: `createSheetsAccountingCore`, `createMemoryAccountingCore`, `AccountingCore` class
  - Notes: Core accounting business logic; interacts with repository abstraction for persistence.

- accountingRepository.js (Runtime path)
  - Depends on: ./sheets.js
  - Imported by: ./accountingCore.js
  - Exports: `SheetsAccountingRepository`, `MemoryAccountingRepository`, plus helpers `recordToRow`, `rowToRecord`
  - Notes: Repository implementations (Sheets-backed and in-memory for tests).

- sheets.js (Runtime path)
  - Depends on: ./accountingConfig.js, ./diagnostics.js
  - Imported by: ./telegram.js, ./accountingRepository.js, ./accountingTelegram.js, various helpers/tests
  - Exports: `getSheetHeaders`, `getAccountingCoreSheetNames`, `ensureAllSheets`, `listSheetTitles`, `appendSheetRow`, `readSheetRows`, `updateSheetRowByNumber`, `saveToSheets`, `saveCleanAccountingEntry`, `logToSheets`, `getReport`, `searchTransactions`
  - Notes: Contains low-level Google Sheets API integration, header definitions, row-formatting helpers, and reporting logic.

Findings (summary)
- No file moves/refactors performed — read-only analysis only.
- Primary flow is: `index.js` → `telegram.js` → (`accountingTelegram.js` → `accountingCore.js` → `accountingRepository.js` → `sheets.js`) and `telegram.js` directly uses `sheets.js` for reports/logging.
- There are no direct circular imports among these six files.
- Exports checked: no exported symbol among these six appears unused across the workspace (tests and other modules reference several exports).

Recommendations (non-breaking observations)
- `sheets.js` mixes low-level API calls and higher-level reporting/formatting. Consider (in future) a clearer separation between storage API and report/business-formatting to improve boundary clarity.

