**Foundation Gaps (verified findings only)**

Source documents referenced: [docs/DEPENDENCY_MAP.md](docs/DEPENDENCY_MAP.md), [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md), [docs/RUNTIME_VALIDATION.md](docs/RUNTIME_VALIDATION.md), [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md), [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md), [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md)

All findings below are directly stated in the source documents; no assumptions were made.

1) Missing entities (explicitly documented)
- `ChartOfAccounts` (multi-level COA) — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md) / [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md). Rank: HIGH
- `FiscalPeriod` — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md) / [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md). Rank: HIGH
- `Projects` / `Tasks` / `TimeEntries` (project model) — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md). Rank: MEDIUM
- `VPN_Sales`, `Subscriptions`, `Licenses`, `Activation` (VPN sales entities) — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md). Rank: LOW
- `Products` / `StockMovements` / per-location stock ledger — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md) / [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md). Rank: HIGH
- Dedicated `Contacts` / `Companies` CRM sheets and contact lifecycle fields — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md) / [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md). Rank: MEDIUM

2) Missing schemas (explicitly documented)
- Formal schema for `ChartOfAccounts` (hierarchical COA) — MISSING schema. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md). Rank: HIGH
- Schema for `FiscalPeriod` (period boundaries, fiscal metadata) — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md). Rank: HIGH
- Product master / SKU schema and stock-location schema — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md). Rank: HIGH
- CRM `Contacts` / `Companies` schema (addresses, billing/shipping) — MISSING. Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md). Rank: MEDIUM

3) Missing runtime validations (explicitly documented)
- Integration tests that exercise Google Sheets persistence (end-to-end validation) are missing — lack of integration tests is a blocker. Source: [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md) / [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md). Rank: CRITICAL
- Reporting helpers in `sheets.js` (`getReport`, `searchTransactions`) are unverified as runtime-critical — unverified runtime paths. Source: [docs/RUNTIME_VALIDATION.md](docs/RUNTIME_VALIDATION.md) / [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md). Rank: MEDIUM

4) Missing storage contracts (explicitly documented)
- No sheet-name resolver / metadata-driven mapping is implemented (no centralized sheet-name/column mapping contract). Source: [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md) / [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md) (recommendation to add `SheetMetadata`). Rank: HIGH
- No formal contract or migration plan for evolving header rows/column order (implicit in multiple documents noting brittle headers and numeric-index use). Source: [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md) / [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md). Rank: CRITICAL

5) Missing domain boundaries (explicitly documented)
- Clear separation between orchestration/handler (`telegram.js`) and persistence/reporting is incomplete — `telegram.js` directly calls `sheets.js` for reporting/logging. Source: [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md). Rank: HIGH
- Domain boundaries for CRM/Projects/Inventory are absent (no dedicated domain models implemented). Source: [docs/SCHEMA_STATE.md](docs/SCHEMA_STATE.md). Rank: MEDIUM

6) Missing adapter boundaries (explicitly documented)
- `sheets.js` mixes transport API and business reporting; separation into transport vs reporting adapter is recommended but not implemented. Source: [docs/DEPENDENCY_MAP.md](docs/DEPENDENCY_MAP.md) / [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md). Rank: HIGH
- No centralized `sheetNameResolver` or `sheet metadata` adapter to map internal keys → runtime tab titles; recommended but missing. Source: [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md) / [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md). Rank: HIGH

7) Missing documentation (explicitly documented / recommended)
- No machine-readable `SheetMetadata` template exists yet (recommended). Source: [docs/RUNTIME_DEPENDENCIES.md](docs/RUNTIME_DEPENDENCIES.md) / [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md). Rank: MEDIUM
- No documented migration plan for header/order changes or localization-safe strategy beyond recommendations in architecture docs. Source: [docs/PROJECT_AUDIT_SUMMARY.md](docs/PROJECT_AUDIT_SUMMARY.md) / [docs/ARCHITECTURE_STATE.md](docs/ARCHITECTURE_STATE.md). Rank: HIGH

Notes:
- All items above are taken verbatim or synthesized only from statements present in the referenced docs. Where a gap was described as "missing" or "not present" in those docs, it is listed here and ranked by severity based on how the source documents described its impact (e.g., "blocker", "highest-priority risk", or "recommended").

Generated by read-only review of the project's generated documentation; no code or files were modified.
