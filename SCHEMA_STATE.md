**Schema State**

Source references: [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md), [docs/RUNTIME_VALIDATION.md](docs/RUNTIME_VALIDATION.md), [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md)

Overview: this document synthesizes the repository's current data model (entities, sheets, relationships) and classifies items as CURRENT, PLANNED, or MISSING for the following business areas: Accounting, CRM, Projects, Customers, VPN Sales, Inventory, Personal Finance.

1) Current entities
- `Transaction` — CURRENT. Central accounting record stored in Transactions sheet; used by `accountingCore.js` and `accountingRepository.js`.
- `Currency` — CURRENT. Seeded data (`CORE_CURRENCIES`) and `Currencies` sheet; used for monetary fields.
- `Unit` — CURRENT. Seeded (`CORE_UNITS`) and `Units` sheet; used for item quantities and basic inventory unit semantics.
- `Account` — CURRENT. Seeded default accounts (`CORE_DEFAULT_ACCOUNTS`) and `Accounts` sheet; used for debit/credit routing.
- `EntityType` / `Entity` — CURRENT (basic). `CORE_ENTITY_TYPES` exist; entities used for classification (customers, vendors, stores).
- `Reminder` — CURRENT (operational). Present in `Reminders` / scheduled flows; used by `reminders.js`.
- `Log` / `Audit` — CURRENT. `Logs`/`AuditTrail` sheets and reporting helpers in `sheets.js`.

2) Current sheets (high-level)
- `Transactions` — CURRENT (primary runtime write/read).
- `Currencies`, `Units`, `Accounts`, `Entities` — CURRENT (reference data tables).
- Legacy reporting/sets: `PersonalExpenses`, `BusinessExpenses`, `Income`, `Debts`, `Receivables`, `Reminders`, `Logs`, `AuditTrail` — CURRENT (legacy runtime or reporting use).

3) Current relationships
- `Transaction` -> `Account` (many-to-one): transactions reference account ids for debit/credit flows.
- `Transaction` -> `Currency` (many-to-one): transactions have currency id.
- `Transaction` -> `Unit` (optional): quantity unit reference for inventory-like entries.
- `Transaction` -> `Entity` (counterparty): links to a customer/vendor/entity id.
- `Reminders` reference `Transaction` or `Entity` by id for scheduled notifications.

4) Missing / Planned entities and sheets by business scope

- Accounting
  - CURRENT: `Transaction`, `Account`, `Currency`, `Unit`, `Entity`.
  - PLANNED: richer `Ledger` / `Journal` projections, consolidated reports, typed `Tax` entities (not explicit in current model).
  - MISSING: formal `FiscalPeriod` and `ChartOfAccounts` hierarchy (multi-level COA) for advanced accounting.

- CRM
  - CURRENT: minimal `Entity` records used as counterparties — LIMITED (not full CRM).
  - PLANNED: `Contact` details, interaction history, lead/opportunity objects — PARTIAL/PLANNED.
  - MISSING: a dedicated `Contacts` sheet, `Companies`/`Accounts` with addresses and sales pipeline entities.

- Projects
  - CURRENT: none explicit — MISSING.
  - PLANNED: project/task entities, time-logs, project budgets — MISSING/PLANNED.

- Customers
  - CURRENT: basic `Entity` records can represent customers — PARTIAL.
  - PLANNED: explicit `Customers` sheet with billing/shipping details, customer-specific pricing — PLANNED.
  - MISSING: customer lifecycle fields, segmentation, onboarding metadata.

- VPN Sales (business line)
  - CURRENT: no dedicated entities or sheets — MISSING.
  - PLANNED: `VPN_Sales`, `Subscriptions`, `Licenses`, `Activation` rows — MISSING/PLANNED.

- Inventory
  - CURRENT: `Unit` exists; some transactional rows may encode item quantities — PARTIAL.
  - PLANNED: item master (`Products`/`SKUs`), stock location, stock movement (`StockMovements`) — PLANNED.
  - MISSING: per-location stock ledger and safety-stock rules.

- Personal Finance
  - CURRENT: `PersonalExpenses` sheet present (legacy) — CURRENT for ad-hoc personal tracking.
  - PLANNED: richer budgeting entities, recurring personal transactions — PLANNED.

5) Cross-cutting observations and gaps
- Canonical IDs vs display names: repository uses English sheet names / header keys and numeric column indexes as runtime identifiers — this reduces flexibility for introducing new entities/sheets.
- Adapter boundary: `accountingRepository.js` and `sheets.js` are the runtime adapter pair; adding new entities/sheets requires explicit repository mapping functions (`recordToRow` / `rowToRecord`).
- Testing coverage: memory-backed repository and tests (`accounting-core-tests.mjs`) support domain testing but do not imply full schema completeness for CRM/Projects/VPN/Inventory.

Classification summary (by scope)
- Accounting: CURRENT (core entities present). Recommended next steps: add `ChartOfAccounts` hierarchy and `FiscalPeriod` entities.
- CRM: PARTIAL (entities exist but CRM shape missing). Recommended: design `Contacts` / `Companies` sheets.
- Projects: MISSING (no project model). Recommended: add `Projects`, `Tasks`, and `TimeEntries`.
- Customers: PARTIAL → PLANNED (promote `Entity` into `Customers` with address/contacts).
- VPN Sales: MISSING. Recommended: create `VPN_Sales`, `Subscriptions`, `Payments` sheets and map to `Transactions`.
- Inventory: PARTIAL. Recommended: create `Products`/`StockMovements` and adopt explicit stock ledger.
- Personal Finance: CURRENT (legacy sheet exists) — consider migrating personal flows into a unified `Transactions` view or keep as separate workbook for user-facing separation.

Notes: this synthesis is based on code and documentation analysis in [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md), [docs/RUNTIME_VALIDATION.md](docs/RUNTIME_VALIDATION.md), and [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md). No code was modified.
