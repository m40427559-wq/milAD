**Business Domain Model (proposed)**

Context & constraints
- Purpose: propose a future business-facing data model (documentation-only) based on current architecture and schema docs; no code or sheet changes are made.
- Storage assumption: single central Google Sheets workbook used as authoritative storage. Do not create separate sheets per customer.
- Preferred canonical fields on scope records: `scope_type`, `scope_name`, `status` (use these across scopes where applicable).

Common record fields (recommended for all scope master rows)
- `id` (string): stable internal identifier (e.g., `txn_...`, `proj_...`, `cust_...`).
- `scope_type` (string): one of `personal|customer|project|vpn_sales|accounting` (or finer-grained where needed).
- `scope_name` (string): human-friendly name.
- `status` (string): e.g., `active|inactive|archived|pending`.
- `created_at`, `created_by`, `updated_at`, `updated_by`.
- `archived_at`, `archived_by`, `archive_reason` (used when moving records to archive set).

Storage conventions (single-sheet recommendations)
- Master sheets per entity type (not per customer): e.g., `Transactions`, `Projects`, `Customers`, `Products`, `Subscriptions`, `Reminders`, `Accounts`, `Units`, `Currencies`, `AuditTrail`.
- Each sheet has a header row defined in `ACCOUNTING_CORE_HEADERS` or equivalent; new columns follow the required fields below.
- Use canonical `id` values and `idempotency_key` for safe re-inserts during restore.

Scope List

- personal
  - purpose: track personal expenses, budgets, and recurring personal transactions for the owner.
  - owner field: `created_by`.
  - archive strategy: copy older personal transactions to an archive sheet or mark them as archived; preserve `id` and `idempotency_key`.
  - restore strategy: restore archived rows by copying back with original `id`, validate referential integrity, and set `restored_at`/`restored_by`.

- customer
  - purpose: canonical customer records and billing/shipping metadata for sales and invoicing.
  - owner field: `primary_contact_id`.
  - archive strategy: mark `status=archived` and copy the customer record to `CustomersArchive` while preserving `id` for historical transactions.
  - restore strategy: reactivate the record by setting `status=active` and note `restored_at`/`restored_by`; if removed, copy back from archive.

- project
  - purpose: represent deliverables, budgets, and work breakdowns that group transactions and related activities.
  - owner field: `project_manager_id`.
  - archive strategy: mark completed projects as `archived` and optionally move finished project rows to `ProjectsArchive` or related archive sheets.
  - restore strategy: restore by toggling `status` back and copying archived project-related rows back if required.

- vpn_sales
  - purpose: model recurring VPN subscriptions, license activations, and billing for the VPN product line.
  - owner field: `customer_id`.
  - archive strategy: mark ended VPN sales records as `archived` and copy them to `SubscriptionsArchive` or similar.
  - restore strategy: reactivate archived subscriptions by setting `status=active` and recording `restored_at`.

- accounting
  - purpose: manage canonical accounting entities and transactional ledger records.
  - owner field: `created_by`.
  - archive strategy: keep historical transactions in the live sheet for audit, or copy older transactions to `TransactionsArchive` with archival metadata.
  - restore strategy: restore archived rows only after verification, copy back from archive, and append an `AuditTrail` entry.

- inventory
  - purpose: support units, products, and stock-related references for accounting and transaction records.
  - owner field: `created_by`.
  - archive strategy: mark inventory rows with `status=archived` or move them to `InventoryArchive` when retired.
  - restore strategy: restore by clearing the archive marker and validating referenced accounts, products, or units.

- notes
  - purpose: store supplemental notes and comments for business records.
  - owner field: `created_by`.
  - archive strategy: mark note rows as archived or copy them to `NotesArchive` when no longer active.
  - restore strategy: restore archived notes by reactivating the row and setting `restored_at`.

- reminders
  - purpose: store scheduled reminder records and notifications.
  - owner field: `created_by`.
  - archive strategy: use `status` to filter completed reminders and optionally move them to `RemindersArchive`.
  - restore strategy: restore by setting `status=active` and copying the archived reminder back if needed.

Entity List

- Customer
  - primary key: `id`
  - required fields: `id`, `scope_type=customer`, `scope_name`, `status`, `primary_contact_id`, `billing_address`, `shipping_address`, `tax_id`, `payment_terms`, `preferred_currency_id`, `pricing_tier`, `created_at`.
  - relationships: referenced by `Transactions.entity_id`, `Projects.customer_id`, `Invoices.customer_id`, `VPNOrder.customer_id`, `VPNSubscription.customer_id`.
  - lifecycle status: `prospect`, `active`, `inactive`, `archived`.
  - archive/restore notes: archive by setting `status=archived` and copying to `CustomersArchive`; restore by reactivating or copying back.

- Project
  - primary key: `id`
  - required fields: `id`, `scope_type=project`, `scope_name`, `status`, `customer_id`, `start_date`, `end_date`, `budget_amount`, `currency_id`, `project_manager_id`, `description`, `created_at`.
  - relationships: referenced by `Transactions.project_id`, `TimeEntries.project_id`, `Shipments.project_id`, `Invoices.project_id`.
  - lifecycle status: `planned`, `active`, `completed`, `cancelled`, `archived`.
  - archive/restore notes: archive by marking `status=archived` and optionally moving rows to `ProjectsArchive`; restore by setting status back and restoring related rows.

- Transaction
  - primary key: `transaction_id`
  - required fields: `transaction_id`, `scope_type=accounting`, `scope_name`, `idempotency_key`, `transaction_type`, `status`, `transaction_date`, `account_id`, `entity_id`, `project_id`, `amount`, `currency_id`, `exchange_rate_id`, `base_currency_amount`, `category`, `description`, `raw_text`, `parser_used`, `confidence`, `is_locked`, `created_at`, `posted_at`.
  - relationships: references `Accounts`, `Entities`/`Customers`, `Projects`, `Invoices`, `ExchangeRates`, `Currencies`.
  - lifecycle status: `pending`, `posted`, `voided`, `reversed`.
  - archive/restore notes: archive by copying to `TransactionsArchive` or marking `archived=true`; restore only with audit and validation.

- Account
  - primary key: `account_id`
  - required fields: `account_id`, `name`, `scope_type=account`, `scope_name`, `status`, `account_type`, `currency_id`, `created_at`, `created_by`.
  - relationships: referenced by `Transactions.account_id`, `Invoice.account_id`, `VPNOrder.account_id`, `VPNSubscription.account_id`.
  - lifecycle status: `active`, `inactive`, `closed`, `archived`.
  - archive/restore notes: archive by setting `status=inactive`/`archived`; restore by reactivating the account.

- VPN Order
  - primary key: `vpn_order_id`
  - required fields: `vpn_order_id`, `customer_id`, `project_id`, `scope_type=vpn_sales`, `scope_name`, `status`, `order_date`, `order_amount`, `currency_id`, `account_id`, `invoice_id`, `created_at`.
  - relationships: references `Customer`, `Project`, `Account`, `Invoice`, and may be linked from `Transaction.vpn_order_id`.
  - lifecycle status: `draft`, `confirmed`, `fulfilled`, `cancelled`, `archived`.
  - archive/restore notes: archive ended orders by status and optionally move to `VPNOrdersArchive`; restore by reactivating the order.

- VPN Subscription
  - primary key: `vpn_subscription_id`
  - required fields: `vpn_subscription_id`, `customer_id`, `scope_type=vpn_subscription`, `scope_name`, `status`, `start_date`, `end_date`, `billing_cycle`, `subscription_amount`, `currency_id`, `account_id`, `created_at`.
  - relationships: references `Customer`, `Account`, `Invoice`, and may be linked from `Transaction.vpn_subscription_id`.
  - lifecycle status: `active`, `paused`, `expired`, `cancelled`, `archived`.
  - archive/restore notes: archive by status and optionally move to `VPNSubscriptionsArchive`; restore by reactivating the subscription.

- Invoice
  - primary key: `invoice_id`
  - required fields: `invoice_id`, `customer_id`, `scope_type=invoice`, `scope_name`, `status`, `invoice_date`, `due_date`, `amount_due`, `currency_id`, `account_id`, `created_at`, `created_by`.
  - relationships: references `Customer`, `Project`, `Account`, `VPNOrder`, `VPNSubscription`, and can be linked from `Transaction.invoice_id`.
  - lifecycle status: `draft`, `issued`, `paid`, `overdue`, `cancelled`, `archived`.
  - archive/restore notes: archive closed invoices by status and optionally move to `InvoicesArchive`; restore by reactivating the invoice.

- Product
  - primary key: `product_id`
  - required fields: `product_id`, `name`, `scope_type=product`, `scope_name`, `status`, `unit_id`, `currency_id`, `price_amount`, `created_at`.
  - relationships: referenced by `Transactions`, `Project` cost lines, and potentially by `Inventory` records.
  - lifecycle status: `active`, `inactive`, `discontinued`, `archived`.
  - archive/restore notes: archive retired products with status and optionally move them to `ProductsArchive`; restore by reactivating.

- Subscription
  - primary key: `subscription_id`
  - required fields: `subscription_id`, `customer_id`, `scope_type=subscription`, `scope_name`, `status`, `start_date`, `end_date`, `billing_cycle`, `amount_due`, `currency_id`, `created_at`.
  - relationships: references `Customer`, `Account`, `Invoice`, and may link to `Transactions`.
  - lifecycle status: `active`, `paused`, `expired`, `cancelled`, `archived`.
  - archive/restore notes: archive by status and optionally move rows to `SubscriptionsArchive`; restore by updating status and validating membership.

- Reminder
  - primary key: `id`
  - required fields: `id`, `scope_type=reminder`, `scope_name`, `status`, `title`, `description`, `reminder_datetime`, `created_at`.
  - relationships: may reference `Transaction` or `Customer`/`Entity` based on reminder context.
  - lifecycle status: `pending`, `sent`, `completed`, `cancelled`, `archived`.
  - archive/restore notes: archive completed reminders by status and optionally move them to `RemindersArchive`; restore by setting status active.

- Contact
  - primary key: `contact_id`
  - required fields: `contact_id`, `scope_type=contact`, `scope_name`, `status`, `name`, `email`, `phone`, `customer_id`, `created_at`.
  - relationships: referenced by `Customer.primary_contact_id` and optionally by `Invoice` or `Project` as a point of contact.
  - lifecycle status: `active`, `inactive`, `archived`.
  - archive/restore notes: archive by status and optionally move rows to `ContactsArchive`; restore by reactivating the contact.

- TimeEntry
  - primary key: `time_entry_id`
  - required fields: `time_entry_id`, `scope_type=time_entry`, `scope_name`, `status`, `project_id`, `date`, `hours`, `description`, `created_at`.
  - relationships: references `Project.project_id` and may influence `Transactions` or project costing.
  - lifecycle status: `draft`, `approved`, `billed`, `archived`.
  - archive/restore notes: archive by status and optionally move to `ProjectTimeArchive`; restore by reactivating the row.

- Shipment
  - primary key: `shipment_id`
  - required fields: `shipment_id`, `scope_type=shipment`, `scope_name`, `status`, `project_id`, `ship_date`, `carrier`, `created_at`.
  - relationships: references `Project`, may link to `Invoice` or `Transaction` for shipping costs.
  - lifecycle status: `planned`, `shipped`, `delivered`, `cancelled`, `archived`.
  - archive/restore notes: archive by status and optionally move rows to `ShipmentsArchive`; restore by reactivating the shipment.

- Currency
  - primary key: `currency_id`
  - required fields: `currency_id`, `name`, `symbol`, `scope_type=currency`, `scope_name`, `status`, `created_at`.
  - relationships: referenced by `Transactions.currency_id`, `Accounts.currency_id`, `Invoices.currency_id`, `Subscription.currency_id`, `Product.currency_id`.
  - lifecycle status: `active`, `inactive`, `archived`.
  - archive/restore notes: archive unused currencies by status; restoring requires validation that no active records depend on the currency.

- ExchangeRate
  - primary key: `exchange_rate_id`
  - required fields: `exchange_rate_id`, `scope_type=exchange_rate`, `scope_name`, `status`, `from_currency_id`, `to_currency_id`, `rate`, `effective_date`, `created_at`.
  - relationships: referenced by `Transactions.exchange_rate_id` and `Invoices` or other conversion records.
  - lifecycle status: `active`, `expired`, `archived`.
  - archive/restore notes: archive old rates by status and keep them for historical conversions; restore only if rate data is corrected.

- AuditTrail
  - primary key: `audit_id`
  - required fields: `audit_id`, `scope_type=audit_trail`, `scope_name`, `status`, `timestamp`, `action`, `record_type`, `record_id`, `performed_by`, `notes`.
  - relationships: references any entity via `record_type` and `record_id`.
  - lifecycle status: `recorded`, `archived`.
  - archive/restore notes: retain audit rows indefinitely; archive only for operational performance and restore with audit provenance.

Scope definitions

1) Personal scope
- Purpose: track personal expenses, budgets, and recurring personal transactions for the individual owner/user.
- Required fields:
  - `id`, `scope_type`=`personal`, `scope_name` (e.g., "Personal Wallet"), `status`
  - `date`, `account_id`, `transaction_type` (`expense|income|transfer`), `amount`, `currency_id`, `category`, `description`, `raw_text`, `confidence`, `created_at`
  - Optional: `project_id` (if personal expense tied to a project), `tags`
- Relationships:
  - `account_id` → `Accounts` sheet
  - optional `project_id` → `Projects` sheet
  - `entity_id` (counterparty) → `Entities` / `Customers`
- Archive strategy:
  - Periodic archival: copy rows older than retention window (e.g., 2 years) to `TransactionsArchive` or `PersonalTransactionsArchive` sheet with `archived_at`/`archive_reason` metadata.
  - Keep canonical `id` and `idempotency_key` in archive to allow safe restore.
- Restore strategy:
  - Verify `id` is not present in live sheet; if missing, copy back from archive with original `id`, set `restored_at` and `restored_by`, and validate referential integrity (`account_id`, `currency_id` exist).
  - Use `idempotency_key` to avoid duplicates when re-appending.

2) Customer scope
- Purpose: canonical customer records and billing/shipping metadata used by sales, invoicing, and CRM workflows.
- Required fields:
  - `id`, `scope_type`=`customer`, `scope_name` (company/individual name), `status`
  - `primary_contact_id` (reference), `billing_address`, `shipping_address`, `tax_id`, `payment_terms`, `preferred_currency_id`, `pricing_tier`
  - `created_at`, `notes`
- Relationships:
  - `primary_contact_id` → `Contacts` (Contacts sheet)
  - `Transactions` → references `entity_id` = customer `id`
  - `Projects` may reference `customer_id`
- Archive strategy:
  - When a customer is inactive for long period, mark `status=archived` and copy full record to `CustomersArchive` with `archived_at` and `archive_reason`.
  - Do not delete; preserve `id` for historical transactions.
- Restore strategy:
  - Flip `status` back to `active` and note `restored_at`/`restored_by` in-place, or copy row from archive to live sheet if accidentally removed; ensure all dependent transactions retain references.

3) Project scope
- Purpose: represent deliverables, budgets, and work breakdowns that group transactions, time entries, and shipments.
- Required fields:
  - `id`, `scope_type`=`project`, `scope_name`, `status`
  - `customer_id` (optional), `start_date`, `end_date`, `budget_amount`, `currency_id`, `project_manager_id`, `description`
  - `created_at`, `tags`
- Relationships:
  - `Transactions` may include `project_id` to allocate financial activity to a project
  - `TimeEntries` or `Task` rows reference `project_id`
  - `Shipments` and `Invoices` may reference `project_id`
- Archive strategy:
  - On project completion, mark `status=archived` and move finished tasks/time entries to `ProjectsArchive` / `ProjectTimeArchive` as needed; retain `project_id` for transaction history.
- Restore strategy:
  - Restore by toggling `status` and copying back archived tasks/time entries if necessary; validate that `Transactions` referencing the `project_id` remain intact.

4) VPN Sales scope
- Purpose: model recurring VPN subscriptions, license activations, and billing related to the VPN product line.
- Required fields:
  - `id`, `scope_type`=`vpn_sales`, `scope_name` (subscription label), `status`
  - `customer_id`, `subscription_id`, `start_date`, `end_date`, `recurrence` (`monthly|yearly`), `price_amount`, `currency_id`, `license_key`, `activation_status`
  - `created_at`, `notes`
- Relationships:
  - `Transactions` for payments reference `subscription_id` or `customer_id`
  - `Invoices` map to `subscription_id`
- Archive strategy:
  - Ended subscriptions: mark `status=archived` and copy rows to `SubscriptionsArchive` with `archived_at` and `archive_reason`.
  - Preserve `subscription_id` and related invoice/payment history for audit.
- Restore strategy:
  - Re-activate subscription by setting `status=active` and adding a `restored_at` note; re-link invoices/payments as needed using stored `subscription_id`.

5) Accounting scope
- Purpose: canonical accounting entities and transactional ledger (`Transactions`, `TransactionLines`, `Accounts`, `Currencies`, `Units`, `Ledger`, `ExchangeRates`).
- Required fields (Transactions sheet example):
  - `transaction_id` (id), `scope_type`=`accounting`, `scope_name` (optional), `idempotency_key`, `transaction_type`, `status`, `transaction_date`, `account_id`, `entity_id`, `project_id`, `amount`, `currency_id`, `exchange_rate_id`, `base_currency_amount`, `category`, `description`, `raw_text`, `parser_used`, `confidence`, `is_locked`, `created_at`, `posted_at`
  - TransactionLines sheet: `line_id`, `transaction_id`, `account_id`, `debit`, `credit`, `amount`, `currency_id`, `description`
  - Accounts sheet: `account_id`, `account_code`, `account_name`, `account_type`, `parent_account_id` (for ChartOfAccounts hierarchical support), `status`
- Relationships:
  - `TransactionLines.account_id` → `Accounts.account_id`
  - `Transactions.account_id` → `Accounts.account_id`
  - `Transactions.entity_id` → `Entities`/`Customers`
  - `Transactions.project_id` → `Projects` (optional)
  - `ExchangeRates`, `Currencies` referenced by `currency_id`/`exchange_rate_id`
- Archive strategy:
  - Financial audit requirement: do not delete or change historical transactions. For operational trimming, copy older transactions to `TransactionsArchive` and mark original rows with an `archived=true` flag or keep originals and use archive as a read-optimized store.
  - Keep `TransactionsArchive` immutable except for adding `restoration` metadata.
- Restore strategy:
  - Restoration must be an audited operation: copy the archived row back to `Transactions` only after verification, append an audit entry in `AuditTrail` with `restored_by` and `restored_at`, and use `idempotency_key` to prevent duplicates.

Cross-scope rules and notes
- Referential integrity: use canonical `id` fields and validate existence before restoring. When a referenced record is missing (e.g., `account_id`), restoration should fail and produce an audit entry.
- Archival retention policy: define retention windows per scope (e.g., Accounting: retain full history indefinitely but archive older rows for operational performance; Personal: 2 years; Projects: after completion + N years).
- Use `AuditTrail` sheet for every archive/restore operation to preserve provenance: fields `action`, `record_type`, `record_id`, `performed_by`, `performed_at`, `notes`.
- Backups: periodically export full workbook snapshots (CSV or Google-native backups) and store with timestamped filenames external to the runtime workbook.

Implementation considerations (documentation-only)
- Keep runtime sheet names and header orders unchanged for backwards compatibility; implement metadata mapping externally if UI-localization is needed.
- Favor adding `idempotency_key` on write operations to enable safe replays and restores.
- When adding `parent_account_id` (COA), prefer nullable references and avoid modifying historical rows; new hierarchical fields affect future writes only.

This proposed model is documentation-only and meant to guide future schema design, adapter development, and migration planning. No code or sheet changes are included in this document.
