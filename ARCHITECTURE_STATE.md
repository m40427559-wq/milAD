# Architecture State

This document summarizes the current runtime architecture, layer boundaries, runtime-critical files, adapter points, domain responsibilities, known technical debt, and a suggested future architecture target. It is based on the runtime graph, dependency map, and runtime dependency inventory (read-only analysis).

**Generated:** 2026-06-09

**Scope:** focused on the live worker code: `index.js`, `telegram.js`, `sheets.js`, `accountingTelegram.js`, `accountingCore.js`, `accountingRepository.js`, `accountingConfig.js` and related modules (reminders, aiQueue, diagnostics, messageCache, accountTracking).

---

**1. Current runtime flow**

- Entry: `index.js` (Cloudflare Worker) exposes `fetch` and `scheduled` handlers.
- Incoming webhook → `index.js` → `telegram.js` `handleTelegramUpdate(update, env)`.
- `telegram.js` parses and classifies messages (rules or Gemini AI), validates items and decides persistence path:
  - Legacy path: `sheets.js` (`saveToSheets`, `appendSheetRow`) — writes to legacy English-named tabs (PersonalExpenses, BusinessExpenses, Income, Debts, Receivables, Reminders, Logs, AuditTrail).
  - Accounting core path: `accountingTelegram.js` → `accountingCore.js` (business workflows) → `accountingRepository.js` (Sheets-backed repo) → `sheets.js` (Google Sheets API calls to core tabs from `ACCOUNTING_CORE_SHEETS`).
- `telegram.js` also uses `sheets.js` for reporting (`getReport`, `searchTransactions`) and `diagnostics.js` for traces and errors.
- Scheduled tasks (from `index.js.scheduled`) call `reminders.js` and `aiQueue.js`.

---

**2. Current layer boundaries**

- Ingress / Orchestration
  - `index.js`, `telegram.js` — request handling, parsing, intent classification, formatters, reply helpers.
- Domain / Business Logic
  - `accountingCore.js` — core accounting workflows, transactions, inventory, posting logic.
  - `accountTracking.js` — small domain helpers for account effects/balances.
- Persistence Abstraction
  - `accountingRepository.js` — repository interface/implementations (Sheets-backed, Memory for tests); maps domain records ↔ sheet rows.
- Transport / Platform Integration
  - `sheets.js` — Google Sheets API integration, header definitions, low-level append/read/update, reporting helpers.
  - `gemini.js`, `messageCache.js`, `diagnostics.js`, `aiQueue.js`, `reminders.js` — external services, caching, telemetry.

Boundaries are mostly respected but are thin: `telegram.js` directly calls `sheets.js` for reporting/logging (mixes orchestration with persistence). `accountingCore` uses `accountingRepository` abstraction, which then depends on `sheets.js` for the concrete persistence.

---

**3. Runtime-critical files**

(Changing any of these without coordinated updates is a runtime blocker.)

- `index.js` — worker entry, schedules, and webhook routing.
- `telegram.js` — main orchestrator: parsing, validation, routing to persistence, reply formatting (`sendMessage`), business decision logic (`persistFinancialItem`, `processItems`).
- `sheets.js` — low-level Google Sheets API calls, `SHEETS` and `HEADERS` definitions, `ensureAllSheets`, `appendSheetRow`, `readSheetRows`, `updateSheetRowByNumber`, `getReport`, `searchTransactions`.
- `accountingConfig.js` — canonical `ACCOUNTING_CORE_SHEETS`, `ACCOUNTING_CORE_HEADERS`, seeded constants (currency/unit/account ids) used across logic.
- `accountingRepository.js` — maps objects to sheet rows and back; used by `accountingCore` for persistence.
- `accountingCore.js` — domain core workflow; seeds reference data and executes transaction workflows.

---

**4. Adapter files (current or natural adapter points)**

- `accountingRepository.js` — abstraction that separates `accountingCore` from concrete persistence. This is the primary adapter: swapping repository implementations (Sheets → DB) is possible here.
- `sheets.js` — platform adapter for Google Sheets API; it is both an adapter and a heavy utility module (also contains reporting and formatting logic).
- `accountingTelegram.js` — small adapter that decides mode (legacy vs core) and encapsulates `createSheetsAccountingCore` usage.
- `messageCache.js`, `aiQueue.js`, `diagnostics.js` — adapter-like modules exposing well-scoped APIs for caching, queueing, and telemetry.

---

**5. Domain files**

- `accountingCore.js` — domain model, transaction lifecycles, inventory and ledger logic.
- `accountTracking.js` — domain helpers for applying balance effects.
- `ruleParser.js` — parsing rules for interpreting free-text into domain items.
- `reminders.js` — domain for reminder objects and scheduled processing.

Domain code is mostly isolated from transport, but persistence is coupled via the repository adapter which currently targets Google Sheets.

---

**6. Technical debt (observed, prioritized)**

- Tight coupling of UI/handler to persistence: `telegram.js` calls `sheets.js` directly for reports/logging; reporting logic in `sheets.js` assumes fixed numeric column indexes. Risk: header renames or order changes break behavior.
- Mixed responsibilities in `sheets.js`: low-level API, header metadata, and business reporting are co-located. This increases surface area for changes and raises risk for localization (sheet name/header changes).
- Headers & sheet names are hard-coded English identifiers in code (`SHEETS`, `ACCOUNTING_CORE_SHEETS`, `HEADERS`). Any internationalization or renaming requires adapters or refactors.
- Numeric index-based column access in `sheets.js` reporting functions (`row[3]`, `row[6]`, `row[13]`, etc.) — brittle and obscures intent.
- Partial duplication of responsibilities: `accountingTelegram.js` duplicates logic for choosing core vs legacy flows rather than centralizing routing logic.
- Generated/bundled files in `.wrangler/tmp` contain duplicates of strings; build artifacts are present in repo and can confuse searches.

---

**7. Future architecture target (recommended high-level plan)**

Goal: make domain logic independent of sheet title/text, allow presentation-layer localization, and provide a clean persistence adapter so storage can be swapped or localized without runtime breakage.

- Short-term (minimal, no runtime change):
  - Add a metadata sheet (e.g., `SheetMetadata`) documenting internal sheet names and the desired Persian display names and per-column display labels. Keep canonical headers and sheet names unchanged for the runtime.
  - Create a separate read-only UI workbook (Persian tabs/headers) that mirrors the canonical workbook via `IMPORTRANGE` for business users.

- Mid-term (requires code changes, plan/refactor):
  - Refactor `sheets.js` to separate concerns: low-level API client (transport), header metadata loader, and reporting utilities. Introduce a sheet-name lookup API that maps internal sheet keys to actual workbook tab titles (initially identity mapping to preserve behavior).
  - Replace numeric index access in reporting with header-key-based mapping using `getSheetHeaders(sheetName)` so code can address columns by key rather than index.
  - Make `accountingRepository` accept a `sheetNameResolver` so sheet name translation is centralized.

- Long-term (stability & extensibility):
  - Replace Google Sheets as a persistence backend via repository implementations (SQL/NoSQL or a dedicated accounting DB) while keeping the `accountingRepository` interface stable; migrate data via an ETL plan.
  - Provide a clear presentation layer (UI service or Google Sheets UI workbook) localized to Persian, driven by metadata rather than by changing runtime headers.

---

**References**
- See `docs/RUNTIME_DEPENDENCIES.md` for the exact, per-file list of runtime-critical sheet/header/index dependencies.
- See `docs/DEPENDENCY_MAP.md` and `docs/ACTIVE_RUNTIME_GRAPH.md` for dependency map and mermaid runtime graph.

---

If you want, I can add a `docs/SheetMetadata-template.csv` (machine-readable) listing internal sheet names and canonical header keys to start the localization mapping (documentation only).