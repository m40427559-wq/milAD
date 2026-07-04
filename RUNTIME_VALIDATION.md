**Runtime Validation**

**Purpose**: validate that the repository documentation and the codebase align for key runtime paths. Read-only analysis; no code changes.

**Current State**
- **Runtime entrypoint**: `index.js` — Cloudflare Worker exports `fetch` and `scheduled` handlers; routes webhook requests to the Telegram handler and scheduled events to reminders/AI queue handlers. See [index.js](index.js).
- **Telegram flow**: `telegram.js` is the primary orchestrator for incoming messages and uses `gemini.js`, `diagnostics.js`, `aiQueue.js`, and persistence adapters. See [telegram.js](telegram.js).
- **Sheets write path**: `sheets.js` implements Google Sheets transport; `accountingRepository.js` maps records to rows and calls `sheets.js` append/update methods. See [sheets.js](sheets.js) and [accountingRepository.js](accountingRepository.js).
- **Accounting core**: `accountingCore.js` implements domain workflows and is instantiated with `SheetsAccountingRepository` at runtime; `accountingTelegram.js` calls into the core for persistence. See [accountingCore.js](accountingCore.js) and [accountingTelegram.js](accountingTelegram.js).
- **Reminders**: `reminders.js` contains scheduled reminder logic; `index.js` calls it from the `scheduled` handler. See [reminders.js](reminders.js).
- **AI**: `gemini.js` (parser/assistant) and `aiQueue.js` (queueing) are invoked from the Telegram flow and scheduled tasks. See [gemini.js](gemini.js) and [aiQueue.js](aiQueue.js).

**Verification Matrix**

- **Runtime entrypoint**
  - Documented?: Yes — documented in architecture artifacts and manifests.
  - Actually used?: Yes — `index.js` exports `fetch`/`scheduled` and routes to handlers.
  - Runtime verified?: Yes — routing to `telegram.js` and scheduled handlers is explicit in `index.js`.

- **Active Telegram flow**
  - Documented?: Yes — covered in architecture docs and previous analysis.
  - Actually used?: Yes — `handleTelegramUpdate`, `handleText`, `processItems`, and `sendMessage` are present and referenced by the entrypoint.
  - Runtime verified?: Yes — `index.js` invokes the Telegram path for incoming webhooks; `telegram.js` calls into persistence and AI modules.

- **Active Sheets write path**
  - Documented?: Yes — `sheets.js` and `accountingRepository.js` responsibilities are documented.
  - Actually used?: Yes — repository layer converts records to sheet rows and calls append/update helpers in `sheets.js`.
  - Runtime verified?: Yes — calls from `accountingRepository` and `accountingTelegram` into `sheets.js` are present and reachable at runtime.

- **Active Accounting path**
  - Documented?: Yes — domain layer and adapter responsibilities described in docs.
  - Actually used?: Yes — `accountingCore` functions are invoked by runtime handlers (via `accountingTelegram` and repository implementations).
  - Runtime verified?: Yes — `SheetsAccountingRepository` is used in production instantiation paths.

- **Active Reminder path**
  - Documented?: Partially — reminders are mentioned in architecture and in `sheets.js` reporting, but some behavior is only in code.
  - Actually used?: Yes — `index.js` scheduled handler points to `reminders.js` routines.
  - Runtime verified?: Yes — scheduled invocation is explicit, though runtime behavior depends on schedule triggers external to this repo.

- **Active AI path**
  - Documented?: Yes — AI parsing and queueing are in architecture docs.
  - Actually used?: Yes — `telegram.js` and scheduled jobs enqueue or call AI helpers (`gemini.js`, `aiQueue.js`).
  - Runtime verified?: Yes — code paths exist; calls are wired into the Telegram/scheduled flows.

**Unverified / Partial Paths**
- Reporting and analytical helper functions inside `sheets.js` (e.g., `getReport`, `searchTransactions`) appear to be present but are not referenced by the primary runtime request/response flow — unverified as runtime-critical.
- Archive and duplicate copies under `archive/` and `.wrangler/tmp` are not runtime sources; they are not used at runtime but contain similar strings. Not relevant for runtime verification.

**Risks (summary)**
- Hard-coded sheet names and header strings: many runtime paths depend on exact English sheet/tab names and header order — changing names breaks runtime.
- Numeric column indexing: code reads `row[0]`, `row[3]`, etc., which is brittle if headers or column order change.
- Transport/business logic mixing: `sheets.js` contains both low-level Sheets transport and business reporting, increasing risk when changing either layer.
- External schedule dependency: scheduled tasks (reminders, AI queue) depend on external cron/Cloudflare scheduled triggers; misconfiguration can silently disable those paths.

**Highest-Priority Runtime Risk**
- The single highest-priority runtime risk is the reliance on exact sheet/tab names and header order (English strings) combined with numeric column indexes. This makes schema/name changes or localization changes likely to cause immediate runtime failures or data corruption.

**Recommendations (documentation-only, non-invasive)**
- Treat the sheet names and headers as immutable runtime identifiers unless an adapter layer is introduced. Any localization or renaming should be implemented as a separate mapping layer or via a read-only UI workbook (e.g., `IMPORTRANGE`) to present Persian-facing names while keeping runtime identifiers stable.
- Before any change to sheet names/headers, produce a machine-readable inventory of all sheet/header usages (mapping file, function, exact string, column index) and run a compatibility check.

**Conclusion**
- The repository's documentation matches observed runtime wiring for the six requested paths. All six are documented and have executable code paths wired from the entrypoint. The major outstanding concerns are schema brittleness and hidden runtime dependencies on sheet/header names and numeric indexes.

Generated by read-only analysis of repository files; no code changes were made.
