export const BASE_CURRENCY_ID = 'IRR';

export const ACCOUNTING_CORE_SHEETS = {
  USERS: 'Users',
  WORKFLOW_STATE: 'WorkflowState',
  IDEMPOTENCY_KEYS: 'IdempotencyKeys',
  AUDIT_EVENTS: 'AuditEvents',
  ACCOUNTING_PERIODS: 'AccountingPeriods',
  CURRENCIES: 'Currencies',
  EXCHANGE_RATES: 'ExchangeRates',
  ACCOUNTS: 'Accounts',
  ENTITY_TYPES: 'EntityTypes',
  ENTITIES: 'Entities',
  ENTITY_ALIASES: 'EntityAliases',
  PRODUCTS: 'Products',
  UNITS: 'Units',
  TRANSACTIONS: 'Transactions',
  TRANSACTION_LINES: 'TransactionLines',
  LEDGER_BATCHES: 'LedgerBatches',
  LEDGER: 'Ledger',
  INVENTORY_LOTS: 'InventoryLots',
  INVENTORY_MOVEMENTS: 'InventoryMovements',
  PURCHASE_SALE_MATCHES: 'PurchaseSaleMatches',
  ADVANCE_PAYMENTS: 'AdvancePayments',
  ADVANCE_ALLOCATIONS: 'AdvanceAllocations',
  PAYMENT_ALLOCATIONS: 'PaymentAllocations',
  PROJECTS: 'Projects',
  SHIPMENTS: 'Shipments',
  SHIPMENT_ITEMS: 'ShipmentItems',
  SHIPMENT_COST_ALLOCATIONS: 'ShipmentCostAllocations',
  DOCUMENTS: 'Documents',
  RECEIPTS: 'Receipts',
  OCR_AUDIT: 'OCRAudit',
  TRANSACTION_LOCKS: 'TransactionLocks',
  REVERSALS: 'Reversals',
  INVOICES: 'Invoices',
  INVOICE_ITEMS: 'InvoiceItems',
  STATEMENTS: 'Statements',
  PDF_EXPORTS: 'PdfExports',
  CONTEXT_STATE: 'ContextState',
  TRANSACTIONS_ARCHIVE: 'TransactionsArchive',
  LEDGER_ARCHIVE: 'LedgerArchive',
  RECEIPTS_ARCHIVE: 'ReceiptsArchive',
  SHIPMENTS_ARCHIVE: 'ShipmentsArchive',
  AUDIT_EVENTS_ARCHIVE: 'AuditEventsArchive'
};

export const ACCOUNTING_CORE_HEADERS = {
  [ACCOUNTING_CORE_SHEETS.USERS]: [
    'user_id', 'telegram_chat_id', 'display_name', 'role', 'is_active',
    'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.WORKFLOW_STATE]: [
    'workflow_id', 'correlation_id', 'workflow_type', 'idempotency_key',
    'status', 'current_stage', 'transaction_id', 'ledger_batch_id',
    'error', 'retry_count', 'created_at', 'updated_at'
  ],
  [ACCOUNTING_CORE_SHEETS.IDEMPOTENCY_KEYS]: [
    'idempotency_key', 'source_type', 'source_id', 'correlation_id',
    'workflow_id', 'transaction_id', 'receipt_id', 'status',
    'payload_hash', 'created_at', 'updated_at'
  ],
  [ACCOUNTING_CORE_SHEETS.AUDIT_EVENTS]: [
    'audit_id', 'correlation_id', 'timestamp', 'actor_chat_id', 'action',
    'object_type', 'object_id', 'old_value_json', 'new_value_json',
    'source', 'parser_used', 'confidence', 'raw_text', 'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.ACCOUNTING_PERIODS]: [
    'period_id', 'period_start', 'period_end', 'status', 'closed_at',
    'closed_by', 'lock_reason', 'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.CURRENCIES]: [
    'currency_id', 'currency_code', 'currency_name', 'is_base_currency',
    'decimal_places', 'is_active', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.EXCHANGE_RATES]: [
    'exchange_rate_id', 'from_currency_id', 'to_currency_id', 'rate_to_irr',
    'rate_date', 'source', 'source_reference', 'status', 'is_locked',
    'approved_by', 'approved_at', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.ACCOUNTS]: [
    'account_id', 'account_name', 'account_type', 'owner_entity_id',
    'bank_name', 'account_number', 'card_number', 'iban', 'currency_id',
    'opening_balance', 'opening_balance_irr', 'is_active', 'created_at',
    'created_by', 'closed_at', 'closed_by'
  ],
  [ACCOUNTING_CORE_SHEETS.ENTITY_TYPES]: [
    'entity_type_id', 'entity_type_code', 'fa_label', 'is_active',
    'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.ENTITIES]: [
    'entity_id', 'display_name', 'entity_type_id', 'roles', 'phone',
    'location', 'status', 'created_at', 'created_by', 'updated_at'
  ],
  [ACCOUNTING_CORE_SHEETS.ENTITY_ALIASES]: [
    'alias_id', 'entity_id', 'alias', 'normalized_alias', 'source',
    'confidence', 'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.PRODUCTS]: [
    'product_id', 'product_name', 'product_type', 'default_unit',
    'status', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.UNITS]: [
    'unit_id', 'unit_code', 'fa_label', 'base_unit_code',
    'conversion_factor_to_base', 'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.TRANSACTIONS]: [
    'transaction_id', 'correlation_id', 'idempotency_key',
    'transaction_type', 'status', 'transaction_date', 'account_id',
    'entity_id', 'entity_type_id', 'project_id', 'shipment_id',
    'invoice_id', 'receipt_id', 'amount', 'currency_id',
    'exchange_rate_id', 'exchange_rate', 'base_currency_amount',
    'base_currency_id', 'category', 'subcategory', 'description',
    'raw_text', 'source', 'parser_used', 'confidence', 'is_locked',
    'created_at', 'created_by', 'posted_at', 'posted_by',
    'voided_at', 'voided_by', 'reversed_at', 'reversed_by',
    'version', 'posting_blockers'
  ],
  [ACCOUNTING_CORE_SHEETS.TRANSACTION_LINES]: [
    'transaction_line_id', 'transaction_id', 'line_type', 'product_id',
    'inventory_lot_id', 'entity_id', 'project_id', 'shipment_id',
    'quantity', 'unit', 'quantity_base', 'base_unit', 'unit_price',
    'currency_id', 'exchange_rate_id', 'line_total_original',
    'line_total_irr', 'description', 'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.LEDGER_BATCHES]: [
    'ledger_batch_id', 'transaction_id', 'correlation_id',
    'debit_total_irr', 'credit_total_irr', 'is_balanced', 'status',
    'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.LEDGER]: [
    'ledger_id', 'ledger_batch_id', 'transaction_id', 'account_id',
    'entity_id', 'project_id', 'shipment_id', 'ledger_account', 'side',
    'debit_irr', 'credit_irr', 'balance_irr', 'description', 'created_at',
    'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.INVENTORY_LOTS]: [
    'inventory_lot_id', 'product_id', 'supplier_entity_id',
    'purchase_transaction_id', 'purchase_line_id', 'project_id',
    'shipment_id', 'purchased_quantity', 'sold_quantity',
    'remaining_quantity', 'spoilage_quantity', 'damaged_quantity',
    'returned_quantity', 'unit', 'unit_cost_irr', 'total_cost_irr',
    'status', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.INVENTORY_MOVEMENTS]: [
    'movement_id', 'inventory_lot_id', 'product_id', 'movement_type',
    'source_transaction_id', 'source_transaction_line_id', 'quantity_in',
    'quantity_out', 'quantity_spoilage', 'quantity_damaged',
    'quantity_returned', 'remaining_after', 'unit', 'reason',
    'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.PURCHASE_SALE_MATCHES]: [
    'match_id', 'purchase_lot_id', 'sale_transaction_id', 'sale_line_id',
    'product_id', 'supplier_entity_id', 'customer_entity_id',
    'matched_quantity', 'unit', 'cost_irr', 'sale_amount_irr',
    'gross_profit_irr', 'match_method', 'match_type', 'status',
    'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.ADVANCE_PAYMENTS]: [
    'advance_id', 'transaction_id', 'paid_to_entity_id',
    'counterparty_role', 'original_amount', 'currency_id',
    'exchange_rate_id', 'base_currency_amount', 'product_or_cargo_type',
    'project_id', 'shipment_id', 'purpose', 'payment_date', 'account_id',
    'receipt_id', 'status', 'allocated_amount', 'remaining_amount',
    'fully_allocated_at', 'allocation_status', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.ADVANCE_ALLOCATIONS]: [
    'allocation_id', 'advance_id', 'purchase_id',
    'advance_transaction_id', 'purchase_transaction_id',
    'paid_to_entity_id', 'target_entity_id', 'project_id', 'shipment_id',
    'allocated_amount', 'currency_id', 'exchange_rate_id',
    'base_currency_amount', 'allocation_method', 'manual_reason',
    'allocated_at', 'allocated_by', 'status', 'correlation_id',
    'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.PAYMENT_ALLOCATIONS]: [
    'allocation_id', 'payment_transaction_id', 'target_type', 'target_id',
    'entity_id', 'project_id', 'shipment_id', 'allocated_original_amount',
    'allocated_currency_id', 'allocated_base_amount', 'exchange_rate_id',
    'status', 'created_at', 'created_by', 'reversed_by_allocation_id'
  ],
  [ACCOUNTING_CORE_SHEETS.PROJECTS]: [
    'project_id', 'project_name', 'project_type', 'description',
    'country', 'status', 'start_date', 'end_date', 'created_at',
    'created_by', 'updated_at'
  ],
  [ACCOUNTING_CORE_SHEETS.SHIPMENTS]: [
    'shipment_id', 'shipment_number', 'project_id', 'customer_entity_id',
    'country', 'border', 'cargo_type', 'cargo_weight',
    'cargo_weight_unit', 'truck_plate', 'driver_entity_id',
    'container_number', 'customs_reference', 'loading_date',
    'delivery_date', 'status', 'created_at', 'created_by', 'closed_at',
    'closed_by'
  ],
  [ACCOUNTING_CORE_SHEETS.SHIPMENT_ITEMS]: [
    'shipment_item_id', 'shipment_id', 'product_id',
    'supplier_entity_id', 'inventory_lot_id', 'quantity', 'unit',
    'weight', 'purchase_unit_price', 'purchase_currency_id',
    'sale_unit_price', 'sale_currency_id', 'purchase_transaction_line_id',
    'sale_transaction_line_id', 'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.SHIPMENT_COST_ALLOCATIONS]: [
    'allocation_id', 'source_cost_transaction_id', 'shipment_id',
    'product_id', 'inventory_lot_id', 'allocation_method',
    'allocated_amount_irr', 'allocation_basis_value',
    'allocation_group_id', 'manual_reason', 'approved_by',
    'approved_at', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.DOCUMENTS]: [
    'document_id', 'document_type', 'file_name', 'file_url',
    'telegram_file_id', 'file_hash', 'attached_entity_id',
    'attached_project_id', 'attached_shipment_id',
    'attached_transaction_id', 'attached_invoice_id', 'ocr_audit_id',
    'status', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.RECEIPTS]: [
    'receipt_id', 'document_id', 'lifecycle_status', 'receipt_hash',
    'image_file_id', 'storage_provider', 'storage_key',
    'original_file_name', 'mime_type', 'file_size', 'image_sha256',
    'stored_at', 'ocr_text', 'parsed_fields_json', 'bank_name',
    'tracking_number', 'reference_number', 'amount', 'currency_id',
    'receipt_date', 'receipt_time', 'sender_card', 'receiver_card',
    'sender_account', 'receiver_account', 'receipt_type',
    'ocr_audit_id', 'linked_transaction_id', 'duplicate_status',
    'duplicate_of_receipt_id', 'verification_status',
    'classification_type', 'classification_confidence',
    'classification_source', 'classification_status',
    'classification_answer_raw', 'classification_answer_parsed_json',
    'requires_classification', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.OCR_AUDIT]: [
    'ocr_audit_id', 'receipt_id', 'document_id', 'original_image_file_id',
    'image_fingerprint', 'raw_ocr_text', 'parsed_fields_json',
    'field_confidence_json', 'overall_confidence',
    'manual_verification_required', 'manual_verified', 'ocr_engine',
    'verified_by', 'verified_at', 'verification_notes', 'created_at'
  ],
  [ACCOUNTING_CORE_SHEETS.TRANSACTION_LOCKS]: [
    'lock_id', 'transaction_id', 'locked_by_type', 'locked_by_id',
    'lock_reason', 'status', 'locked_at', 'locked_by', 'released_at',
    'released_by', 'release_reason'
  ],
  [ACCOUNTING_CORE_SHEETS.REVERSALS]: [
    'reversal_id', 'original_transaction_id', 'reversal_transaction_id',
    'correction_transaction_id', 'reason', 'approved_by', 'approved_at',
    'notes', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.INVOICES]: [
    'invoice_id', 'invoice_number', 'entity_id', 'project_id',
    'shipment_id', 'issue_date', 'period_start', 'period_end',
    'subtotal_irr', 'extra_costs_irr', 'discount_irr', 'paid_irr',
    'total_irr', 'remaining_irr', 'status', 'pdf_url', 'created_at',
    'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.INVOICE_ITEMS]: [
    'invoice_item_id', 'invoice_id', 'source_transaction_id',
    'source_transaction_line_id', 'item_name', 'quantity', 'unit',
    'unit_price_irr', 'total_irr', 'description'
  ],
  [ACCOUNTING_CORE_SHEETS.STATEMENTS]: [
    'statement_id', 'entity_id', 'project_id', 'period_start',
    'period_end', 'opening_balance_irr', 'debit_total_irr',
    'credit_total_irr', 'closing_balance_irr', 'pdf_url', 'created_at',
    'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.PDF_EXPORTS]: [
    'pdf_id', 'document_type', 'source_id', 'file_name', 'pdf_url',
    'preview_url', 'telegram_file_id', 'created_at', 'created_by'
  ],
  [ACCOUNTING_CORE_SHEETS.CONTEXT_STATE]: [
    'chat_id', 'active_entity_id', 'active_project_id',
    'active_shipment_id', 'active_invoice_id', 'active_account_id',
    'expires_at', 'updated_at'
  ],
  [ACCOUNTING_CORE_SHEETS.TRANSACTIONS_ARCHIVE]: [
    'transaction_id', 'archive_payload_json', 'archived_at',
    'archived_by', 'archive_reason', 'backup_document_id'
  ],
  [ACCOUNTING_CORE_SHEETS.LEDGER_ARCHIVE]: [
    'ledger_id', 'archive_payload_json', 'archived_at', 'archived_by',
    'archive_reason', 'backup_document_id'
  ],
  [ACCOUNTING_CORE_SHEETS.RECEIPTS_ARCHIVE]: [
    'receipt_id', 'archive_payload_json', 'archived_at', 'archived_by',
    'archive_reason', 'backup_document_id'
  ],
  [ACCOUNTING_CORE_SHEETS.SHIPMENTS_ARCHIVE]: [
    'shipment_id', 'archive_payload_json', 'archived_at', 'archived_by',
    'archive_reason', 'backup_document_id'
  ],
  [ACCOUNTING_CORE_SHEETS.AUDIT_EVENTS_ARCHIVE]: [
    'audit_id', 'archive_payload_json', 'archived_at', 'archived_by',
    'archive_reason', 'backup_document_id'
  ]
};

export const TRANSACTION_STATUS = ['pending', 'posted', 'void', 'reversed'];
export const LOCKED_TRANSACTION_STATUSES = ['posted', 'void', 'reversed'];

export const CORE_CURRENCIES = [
  {
    currency_id: 'IRR',
    currency_code: 'IRR',
    currency_name: 'Iranian Rial',
    is_base_currency: 'TRUE',
    decimal_places: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system'
  },
  {
    currency_id: 'TOMAN',
    currency_code: 'Toman',
    currency_name: 'Iranian Toman',
    is_base_currency: 'FALSE',
    decimal_places: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system'
  },
  {
    currency_id: 'USD',
    currency_code: 'USD',
    currency_name: 'US Dollar',
    is_base_currency: 'FALSE',
    decimal_places: '2',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system'
  },
  {
    currency_id: 'RUB',
    currency_code: 'RUB',
    currency_name: 'Russian Ruble',
    is_base_currency: 'FALSE',
    decimal_places: '2',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system'
  }
];

export const CORE_EXCHANGE_RATES = [
  {
    exchange_rate_id: 'rate_IRR_IRR_1',
    from_currency_id: 'IRR',
    to_currency_id: 'IRR',
    rate_to_irr: '1',
    rate_date: '1970-01-01 00:00:00',
    source: 'system',
    source_reference: 'base currency',
    status: 'approved',
    is_locked: 'TRUE',
    approved_by: 'system',
    approved_at: '1970-01-01 00:00:00',
    created_at: '',
    created_by: 'system'
  },
  {
    exchange_rate_id: 'rate_TOMAN_IRR_10',
    from_currency_id: 'TOMAN',
    to_currency_id: 'IRR',
    rate_to_irr: '10',
    rate_date: '1970-01-01 00:00:00',
    source: 'system',
    source_reference: '1 Toman = 10 IRR',
    status: 'approved',
    is_locked: 'TRUE',
    approved_by: 'system',
    approved_at: '1970-01-01 00:00:00',
    created_at: '',
    created_by: 'system'
  }
];

export const CORE_UNITS = [
  {
    unit_id: 'kg',
    unit_code: 'kg',
    fa_label: 'کیلوگرم',
    base_unit_code: 'kg',
    conversion_factor_to_base: '1',
    created_at: ''
  },
  {
    unit_id: 'ton',
    unit_code: 'ton',
    fa_label: 'تن',
    base_unit_code: 'kg',
    conversion_factor_to_base: '1000',
    created_at: ''
  },
  {
    unit_id: 'box',
    unit_code: 'box',
    fa_label: 'جعبه',
    base_unit_code: 'box',
    conversion_factor_to_base: '1',
    created_at: ''
  }
];

export const CORE_ENTITY_TYPES = [
  ['farmer', 'کشاورز'],
  ['supplier', 'تامین کننده'],
  ['broker', 'واسطه'],
  ['driver', 'راننده'],
  ['cold_storage', 'سردخانه'],
  ['customs_agent', 'حق العمل کار گمرک'],
  ['freight_company', 'شرکت حمل و نقل'],
  ['currency_exchange', 'صرافی'],
  ['customer', 'مشتری'],
  ['employee', 'کارمند'],
  ['partner', 'شریک'],
  ['personal', 'شخصی'],
  ['other', 'سایر']
].map(([code, label]) => ({
  entity_type_id: code,
  entity_type_code: code,
  fa_label: label,
  is_active: 'TRUE',
  created_at: ''
}));

export const CORE_ACCOUNT_TYPES = [
  'personal_bank',
  'business_bank',
  'cash',
  'petty_cash',
  'customer_account',
  'supplier_account',
  'currency_exchange_account'
];

export const CORE_DEFAULT_ACCOUNTS = [
  {
    account_id: 'acc_bluebank_toman',
    account_name: 'بلو بانک',
    account_type: 'business_bank',
    owner_entity_id: '',
    bank_name: 'بلو بانک',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '0',
    opening_balance_irr: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system',
    closed_at: '',
    closed_by: ''
  },
  {
    account_id: 'acc_mellat_toman',
    account_name: 'ملت',
    account_type: 'business_bank',
    owner_entity_id: '',
    bank_name: 'ملت',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '0',
    opening_balance_irr: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system',
    closed_at: '',
    closed_by: ''
  },
  {
    account_id: 'acc_saderat_toman',
    account_name: 'صادرات',
    account_type: 'business_bank',
    owner_entity_id: '',
    bank_name: 'صادرات',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '0',
    opening_balance_irr: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system',
    closed_at: '',
    closed_by: ''
  },
  {
    account_id: 'acc_cash_toman',
    account_name: 'نقد',
    account_type: 'cash',
    owner_entity_id: '',
    bank_name: '',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '0',
    opening_balance_irr: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system',
    closed_at: '',
    closed_by: ''
  },
  {
    account_id: 'acc_business_cash_toman',
    account_name: 'Business Cash Toman',
    account_type: 'cash',
    owner_entity_id: '',
    bank_name: '',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '0',
    opening_balance_irr: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system',
    closed_at: '',
    closed_by: ''
  },
  {
    account_id: 'acc_business_bank_irr',
    account_name: 'Business Bank IRR',
    account_type: 'business_bank',
    owner_entity_id: '',
    bank_name: '',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'IRR',
    opening_balance: '0',
    opening_balance_irr: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system',
    closed_at: '',
    closed_by: ''
  },
  {
    account_id: 'acc_personal_bank_toman',
    account_name: 'Personal Bank Toman',
    account_type: 'personal_bank',
    owner_entity_id: '',
    bank_name: '',
    account_number: '',
    card_number: '',
    iban: '',
    currency_id: 'TOMAN',
    opening_balance: '0',
    opening_balance_irr: '0',
    is_active: 'TRUE',
    created_at: '',
    created_by: 'system',
    closed_at: '',
    closed_by: ''
  }
];

export const INVENTORY_MOVEMENT_TYPES = [
  'purchase',
  'sale',
  'spoilage',
  'damage',
  'return_in',
  'return_out',
  'adjustment',
  'void'
];
