import {
  ACCOUNTING_CORE_SHEETS as S,
  BASE_CURRENCY_ID,
  CORE_CURRENCIES,
  CORE_DEFAULT_ACCOUNTS,
  CORE_ENTITY_TYPES,
  CORE_EXCHANGE_RATES,
  CORE_UNITS,
  INVENTORY_MOVEMENT_TYPES,
  TRANSACTION_STATUS
} from './accountingConfig.js';
import { MemoryAccountingRepository, SheetsAccountingRepository } from './accountingRepository.js';

const DEFAULT_ACTOR = 'admin';
const DEFAULT_ACCOUNT_ID = 'acc_business_cash_toman';

export function createSheetsAccountingCore(env, options = {}) {
  return new AccountingCore(new SheetsAccountingRepository(env, options.requestContext || null), options);
}

export function createMemoryAccountingCore(seed = {}, options = {}) {
  return new AccountingCore(new MemoryAccountingRepository(seed), options);
}

export class AccountingCore {
  constructor(repo, options = {}) {
    this.repo = repo;
    this.options = {
      actor: DEFAULT_ACTOR,
      defaultAccountId: DEFAULT_ACCOUNT_ID,
      ...options
    };
  }

  async initializeReferenceData(actor = 'system') {
    const now = isoNow();
    for (const row of CORE_CURRENCIES) {
      await this.appendIfMissing(S.CURRENCIES, 'currency_id', row.currency_id, { ...row, created_at: row.created_at || now });
    }
    for (const row of CORE_EXCHANGE_RATES) {
      await this.appendIfMissing(S.EXCHANGE_RATES, 'exchange_rate_id', row.exchange_rate_id, { ...row, created_at: row.created_at || now });
    }
    for (const row of CORE_UNITS) {
      await this.appendIfMissing(S.UNITS, 'unit_id', row.unit_id, { ...row, created_at: row.created_at || now });
    }
    for (const row of CORE_ENTITY_TYPES) {
      await this.appendIfMissing(S.ENTITY_TYPES, 'entity_type_id', row.entity_type_id, { ...row, created_at: row.created_at || now });
    }
    for (const row of CORE_DEFAULT_ACCOUNTS) {
      await this.appendIfMissing(S.ACCOUNTS, 'account_id', row.account_id, { ...row, created_at: row.created_at || now, created_by: actor });
    }
  }

  async createPendingFromParsedItem(item, source = {}) {
    const actor = source.actor || this.options.actor;
    const correlationId = source.correlation_id || newId('corr');
    const baseCurrencyAmount = Number(item.amount_rial || 0);
    const currencyId = normalizeCurrencyId(item.currency_id || 'TOMAN');
    const amount = Number(item.amount_original_toman || item.amount_toman || (baseCurrencyAmount ? Math.round(baseCurrencyAmount / 10) : item.amount_original || 0));
    const rate = await this.getApprovedExchangeRate(currencyId);
    const transactionType = parsedTypeToTransactionType(item.type);
    const requestIdentity = source.request_identity || source.requestIdentity || null;
    const operationStep = source.operation_step || source.operationStep || item.type || 'parsed_item';
    const idempotencyKey = source.idempotency_key || (source.source === 'telegram'
      ? await telegramEventKey(requestIdentity, operationStep)
      : await sourceKey('parsed', source.chat_id || 'chat', item.raw_text || source.raw_text || ''));
    const workflow = await this.startWorkflow({
      workflowType: 'parsed_transaction',
      idempotencyKey,
      correlationId,
      actor,
      sourceId: requestIdentity?.source_event_id || ''
    });
    if (workflow.duplicate) return { ...workflow.existing, __idempotent_replay: true };

    const blockers = [];
    if (!item.account_id) blockers.push('missing_account');
    if (!amount) blockers.push('missing_amount');
    if (!transactionType) blockers.push('unsupported_type');
    const status = blockers.length ? 'pending' : 'posted';

    const transaction = await this.appendTransaction({
      transaction_id: newId('txn'),
      correlation_id: correlationId,
      idempotency_key: idempotencyKey,
      transaction_type: transactionType || 'pending_classification',
      status,
      transaction_date: source.transaction_date || isoNow(),
      account_id: item.account_id || 'account_unassigned',
      entity_id: item.entity_id || '',
      entity_type_id: item.entity_type_id || '',
      project_id: item.project_id || '',
      shipment_id: item.shipment_id || '',
      invoice_id: item.invoice_id || '',
      receipt_id: item.receipt_id || '',
      amount,
      currency_id: currencyId,
      exchange_rate_id: rate.exchange_rate_id,
      exchange_rate: rate.rate_to_irr,
      base_currency_amount: baseCurrencyAmount || toBaseAmount(amount, rate.rate_to_irr),
      base_currency_id: BASE_CURRENCY_ID,
      category: item.category || '',
      subcategory: item.subcategory || '',
      description: item.description || item.raw_text || '',
      raw_text: item.raw_text || source.raw_text || '',
      source: source.source || 'text',
      parser_used: item.parser_used || source.parser_used || 'rules',
      confidence: item.confidence || '',
      is_locked: 'FALSE',
      created_at: isoNow(),
      created_by: actor,
      posted_at: status === 'posted' ? isoNow() : '',
      posted_by: status === 'posted' ? actor : '',
      voided_at: '',
      voided_by: '',
      reversed_at: '',
      reversed_by: '',
      version: '1',
      posting_blockers: blockers.join(',')
    });

    await this.repo.updateByKey(S.WORKFLOW_STATE, 'workflow_id', workflow.workflow_id, {
      status: 'completed',
      current_stage: 'pending_transaction_created',
      transaction_id: transaction.transaction_id,
      updated_at: isoNow()
    });
    await this.repo.updateByKey(S.IDEMPOTENCY_KEYS, 'idempotency_key', idempotencyKey, {
      status: 'completed',
      transaction_id: transaction.transaction_id,
      updated_at: isoNow()
    });
    await this.audit({
      correlationId,
      action: 'pending_transaction_created',
      objectType: 'transaction',
      objectId: transaction.transaction_id,
      newValue: transaction,
      source: source.source || 'text',
      rawText: transaction.raw_text,
      actor
    });
    return transaction;
  }

  async findParsedItemReplay(source = {}) {
    const idempotencyKey = await telegramEventKey(
      source.request_identity || source.requestIdentity,
      source.operation_step || source.operationStep || 'parsed_item'
    );
    const existingKey = await this.repo.findOne(S.IDEMPOTENCY_KEYS, 'idempotency_key', idempotencyKey);
    if (existingKey?.status !== 'completed' || !existingKey.transaction_id) return null;
    const transaction = await this.repo.findOne(S.TRANSACTIONS, 'transaction_id', existingKey.transaction_id);
    return transaction ? { ...withTransactionRowEvidence(transaction), __idempotent_replay: true } : null;
  }

  async createInternalTransfer(input = {}) {
    const actor = input.createdBy || input.actor || this.options.actor;
    const correlationId = input.correlationId || input.correlation_id || newId('corr');
    const currencyId = normalizeCurrencyId(input.currencyId || input.currency_id || 'TOMAN');
    const amount = Number(input.amount || input.amount_original || 0);
    const baseCurrencyAmount = Number(input.baseCurrencyAmount || input.base_currency_amount || input.amount_rial || 0);
    if (!input.fromAccountId) throw new Error('source account is required');
    if (!input.toAccountId) throw new Error('destination account is required');
    if (input.fromAccountId === input.toAccountId) throw new Error('source and destination accounts must differ');
    if (!amount || !baseCurrencyAmount) throw new Error('transfer amount is required');

    const rate = await this.getApprovedExchangeRate(currencyId);
    const transferKey = input.idempotencyKey || (input.source === 'telegram'
      ? await telegramEventKey(input.requestIdentity || input.request_identity, input.operationStep || input.operation_step || 'internal_transfer')
      : await sourceKey('internal_transfer', input.chatId || input.chat_id || 'chat', input.rawText || input.raw_text || `${input.fromAccountId}:${input.toAccountId}:${baseCurrencyAmount}`));
    const outKey = `${transferKey}:transfer_out`;
    const inKey = `${transferKey}:transfer_in`;

    let transferOut = await this.repo.findOne(S.TRANSACTIONS, 'idempotency_key', outKey);
    let transferIn = await this.repo.findOne(S.TRANSACTIONS, 'idempotency_key', inKey);
    if (transferOut?.status === 'posted' && transferIn?.status === 'posted') {
      return {
        transaction: withTransactionRowEvidence(transferOut),
        transactions: [withTransactionRowEvidence(transferOut), withTransactionRowEvidence(transferIn)],
        duplicate: true
      };
    }
    if (transferOut?.status === 'posted' && !transferIn) {
      throw new Error('Incomplete posted internal transfer pair');
    }
    if (transferIn?.status === 'posted' && !transferOut) {
      throw new Error('Incomplete posted internal transfer pair');
    }

    const now = isoNow();
    if (!transferOut) {
      transferOut = await this.appendTransaction({
        transaction_id: newId('txn'),
        correlation_id: correlationId,
        idempotency_key: outKey,
        transaction_type: 'transfer_out',
        status: 'pending',
        transaction_date: input.transactionDate || input.transaction_date || now,
        account_id: input.fromAccountId,
        entity_id: '',
        entity_type_id: '',
        project_id: '',
        shipment_id: '',
        invoice_id: '',
        receipt_id: '',
        amount,
        currency_id: currencyId,
        exchange_rate_id: rate.exchange_rate_id,
        exchange_rate: rate.rate_to_irr,
        base_currency_amount: baseCurrencyAmount,
        base_currency_id: BASE_CURRENCY_ID,
        category: 'internal_transfer',
        subcategory: '',
        description: input.descriptionOut || 'Internal transfer out',
        raw_text: input.rawText || input.raw_text || '',
        source: input.source || 'text',
        parser_used: input.parserUsed || input.parser_used || 'rules',
        confidence: input.confidence || '',
        is_locked: 'FALSE',
        created_at: now,
        created_by: actor,
        posted_at: '',
        posted_by: '',
        voided_at: '',
        voided_by: '',
        reversed_at: '',
        reversed_by: '',
        version: '1',
        posting_blockers: 'awaiting_transfer_pair'
      });
    }

    if (!transferIn) {
      transferIn = await this.appendTransaction({
        transaction_id: newId('txn'),
        correlation_id: transferOut.correlation_id || correlationId,
        idempotency_key: inKey,
        transaction_type: 'transfer_in',
        status: 'pending',
        transaction_date: input.transactionDate || input.transaction_date || now,
        account_id: input.toAccountId,
        entity_id: '',
        entity_type_id: '',
        project_id: '',
        shipment_id: '',
        invoice_id: '',
        receipt_id: '',
        amount,
        currency_id: currencyId,
        exchange_rate_id: rate.exchange_rate_id,
        exchange_rate: rate.rate_to_irr,
        base_currency_amount: baseCurrencyAmount,
        base_currency_id: BASE_CURRENCY_ID,
        category: 'internal_transfer',
        subcategory: '',
        description: input.descriptionIn || 'Internal transfer in',
        raw_text: input.rawText || input.raw_text || '',
        source: input.source || 'text',
        parser_used: input.parserUsed || input.parser_used || 'rules',
        confidence: input.confidence || '',
        is_locked: 'FALSE',
        created_at: now,
        created_by: actor,
        posted_at: '',
        posted_by: '',
        voided_at: '',
        voided_by: '',
        reversed_at: '',
        reversed_by: '',
        version: '1',
        posting_blockers: 'awaiting_transfer_pair'
      });
    }

    try {
      await this.repo.updateByKey(S.TRANSACTIONS, 'transaction_id', transferOut.transaction_id, {
        status: 'posted',
        posted_at: now,
        posted_by: actor,
        posting_blockers: ''
      });
      await this.repo.updateByKey(S.TRANSACTIONS, 'transaction_id', transferIn.transaction_id, {
        status: 'posted',
        posted_at: now,
        posted_by: actor,
        posting_blockers: ''
      });
    } catch (err) {
      await this.revertInternalTransferPairToPending(transferOut.transaction_id, transferIn.transaction_id, actor);
      throw err;
    }
    transferOut = await this.repo.findOne(S.TRANSACTIONS, 'transaction_id', transferOut.transaction_id);
    transferIn = await this.repo.findOne(S.TRANSACTIONS, 'transaction_id', transferIn.transaction_id);

    return {
      transaction: withTransactionRowEvidence(transferOut),
      transactions: [withTransactionRowEvidence(transferOut), withTransactionRowEvidence(transferIn)]
    };
  }

  async revertInternalTransferPairToPending(outTransactionId, inTransactionId, actor) {
    for (const transactionId of [outTransactionId, inTransactionId]) {
      try {
        await this.repo.updateByKey(S.TRANSACTIONS, 'transaction_id', transactionId, {
          status: 'pending',
          posted_at: '',
          posted_by: '',
          posting_blockers: 'awaiting_transfer_pair',
          created_by: actor
        });
      } catch {
        // Best-effort rollback; original promotion failure remains the surfaced error.
      }
    }
  }

  async recordPurchase(input) {
    await this.initializeReferenceData(input.createdBy || this.options.actor);
    const actor = input.createdBy || this.options.actor;
    const correlationId = input.correlationId || newId('corr');
    const accountId = input.accountId || this.options.defaultAccountId;
    const currencyId = normalizeCurrencyId(input.currencyId || 'TOMAN');
    const rate = await this.getApprovedExchangeRate(currencyId);
    const entity = await this.ensureEntity(input.supplierName, input.entityType || 'supplier', actor);
    const product = await this.ensureProduct(input.productName, input.unit || 'kg', actor);
    const unitInfo = await this.getUnit(input.unit || product.default_unit || 'kg');
    const quantityBase = Number(input.quantity) * Number(unitInfo.conversion_factor_to_base || 1);
    const unitPrice = Number(input.unitPrice);
    const lineTotalOriginal = quantityBase * unitPrice;
    const lineTotalIrr = toBaseAmount(lineTotalOriginal, rate.rate_to_irr);
    const idempotencyKey = input.idempotencyKey || await sourceKey('purchase', entity.entity_id, `${product.product_id}:${quantityBase}:${unitPrice}`);
    const workflow = await this.startWorkflow({ workflowType: 'purchase', idempotencyKey, correlationId, actor });
    if (workflow.duplicate) return workflow.existing;

    const transaction = await this.appendTransaction({
      transaction_id: newId('txn'),
      correlation_id: correlationId,
      idempotency_key: idempotencyKey,
      transaction_type: 'purchase',
      status: 'posted',
      transaction_date: input.transactionDate || isoNow(),
      account_id: accountId,
      entity_id: entity.entity_id,
      entity_type_id: entity.entity_type_id,
      project_id: input.projectId || '',
      shipment_id: input.shipmentId || '',
      invoice_id: '',
      receipt_id: input.receiptId || '',
      amount: lineTotalOriginal,
      currency_id: currencyId,
      exchange_rate_id: rate.exchange_rate_id,
      exchange_rate: rate.rate_to_irr,
      base_currency_amount: lineTotalIrr,
      base_currency_id: BASE_CURRENCY_ID,
      category: 'purchase',
      subcategory: input.productName || '',
      description: input.description || `Purchase ${input.productName}`,
      raw_text: input.rawText || '',
      source: input.source || 'manual',
      parser_used: input.parserUsed || 'manual',
      confidence: input.confidence || '1',
      is_locked: 'FALSE',
      created_at: isoNow(),
      created_by: actor,
      posted_at: isoNow(),
      posted_by: actor,
      voided_at: '',
      voided_by: '',
      reversed_at: '',
      reversed_by: '',
      version: '1',
      posting_blockers: ''
    });

    const line = await this.repo.append(S.TRANSACTION_LINES, {
      transaction_line_id: newId('line'),
      transaction_id: transaction.transaction_id,
      line_type: 'purchase',
      product_id: product.product_id,
      inventory_lot_id: '',
      entity_id: entity.entity_id,
      project_id: transaction.project_id,
      shipment_id: transaction.shipment_id,
      quantity: input.quantity,
      unit: input.unit || 'kg',
      quantity_base: quantityBase,
      base_unit: unitInfo.base_unit_code,
      unit_price: unitPrice,
      currency_id: currencyId,
      exchange_rate_id: rate.exchange_rate_id,
      line_total_original: lineTotalOriginal,
      line_total_irr: lineTotalIrr,
      description: input.description || '',
      created_at: isoNow()
    });

    const lot = await this.repo.append(S.INVENTORY_LOTS, {
      inventory_lot_id: newId('lot'),
      product_id: product.product_id,
      supplier_entity_id: entity.entity_id,
      purchase_transaction_id: transaction.transaction_id,
      purchase_line_id: line.transaction_line_id,
      project_id: transaction.project_id,
      shipment_id: transaction.shipment_id,
      purchased_quantity: quantityBase,
      sold_quantity: 0,
      remaining_quantity: quantityBase,
      spoilage_quantity: 0,
      damaged_quantity: 0,
      returned_quantity: 0,
      unit: unitInfo.base_unit_code,
      unit_cost_irr: quantityBase ? lineTotalIrr / quantityBase : 0,
      total_cost_irr: lineTotalIrr,
      status: 'open',
      created_at: isoNow(),
      created_by: actor
    });

    await this.repo.updateByKey(S.TRANSACTION_LINES, 'transaction_line_id', line.transaction_line_id, {
      inventory_lot_id: lot.inventory_lot_id
    });
    await this.appendInventoryMovement({
      lot,
      productId: product.product_id,
      movementType: 'purchase',
      sourceTransactionId: transaction.transaction_id,
      sourceTransactionLineId: line.transaction_line_id,
      quantityIn: quantityBase,
      remainingAfter: quantityBase,
      unit: unitInfo.base_unit_code,
      actor
    });
    await this.postLedger(transaction, [
      debit('inventory', lineTotalIrr, 'Purchased inventory'),
      credit('cash_or_bank', lineTotalIrr, 'Purchase payment')
    ], actor);
    await this.completeWorkflow(workflow.workflow_id, transaction.transaction_id, idempotencyKey);
    await this.audit({ correlationId, action: 'purchase_posted', objectType: 'transaction', objectId: transaction.transaction_id, newValue: transaction, actor });
    return { transaction, line, lot };
  }

  async recordSale(input) {
    await this.initializeReferenceData(input.createdBy || this.options.actor);
    const actor = input.createdBy || this.options.actor;
    const correlationId = input.correlationId || newId('corr');
    const accountId = input.accountId || this.options.defaultAccountId;
    const currencyId = normalizeCurrencyId(input.currencyId || 'TOMAN');
    const rate = await this.getApprovedExchangeRate(currencyId);
    const entity = await this.ensureEntity(input.customerName, 'customer', actor);
    const product = await this.ensureProduct(input.productName, input.unit || 'kg', actor);
    const unitInfo = await this.getUnit(input.unit || product.default_unit || 'kg');
    const quantityBase = Number(input.quantity) * Number(unitInfo.conversion_factor_to_base || 1);
    const unitPrice = Number(input.unitPrice);
    const lineTotalOriginal = quantityBase * unitPrice;
    const lineTotalIrr = toBaseAmount(lineTotalOriginal, rate.rate_to_irr);
    const idempotencyKey = input.idempotencyKey || await sourceKey('sale', entity.entity_id, `${product.product_id}:${quantityBase}:${unitPrice}`);
    const workflow = await this.startWorkflow({ workflowType: 'sale', idempotencyKey, correlationId, actor });
    if (workflow.duplicate) return workflow.existing;

    const lotMatches = await this.allocateInventory(product.product_id, quantityBase, 'FIFO');
    const transaction = await this.appendTransaction({
      transaction_id: newId('txn'),
      correlation_id: correlationId,
      idempotency_key: idempotencyKey,
      transaction_type: 'sale',
      status: 'posted',
      transaction_date: input.transactionDate || isoNow(),
      account_id: accountId,
      entity_id: entity.entity_id,
      entity_type_id: entity.entity_type_id,
      project_id: input.projectId || '',
      shipment_id: input.shipmentId || '',
      invoice_id: '',
      receipt_id: input.receiptId || '',
      amount: lineTotalOriginal,
      currency_id: currencyId,
      exchange_rate_id: rate.exchange_rate_id,
      exchange_rate: rate.rate_to_irr,
      base_currency_amount: lineTotalIrr,
      base_currency_id: BASE_CURRENCY_ID,
      category: 'sale',
      subcategory: input.productName || '',
      description: input.description || `Sale ${input.productName}`,
      raw_text: input.rawText || '',
      source: input.source || 'manual',
      parser_used: input.parserUsed || 'manual',
      confidence: input.confidence || '1',
      is_locked: 'FALSE',
      created_at: isoNow(),
      created_by: actor,
      posted_at: isoNow(),
      posted_by: actor,
      voided_at: '',
      voided_by: '',
      reversed_at: '',
      reversed_by: '',
      version: '1',
      posting_blockers: ''
    });

    const line = await this.repo.append(S.TRANSACTION_LINES, {
      transaction_line_id: newId('line'),
      transaction_id: transaction.transaction_id,
      line_type: 'sale',
      product_id: product.product_id,
      inventory_lot_id: lotMatches.map(match => match.lot.inventory_lot_id).join(','),
      entity_id: entity.entity_id,
      project_id: transaction.project_id,
      shipment_id: transaction.shipment_id,
      quantity: input.quantity,
      unit: input.unit || 'kg',
      quantity_base: quantityBase,
      base_unit: unitInfo.base_unit_code,
      unit_price: unitPrice,
      currency_id: currencyId,
      exchange_rate_id: rate.exchange_rate_id,
      line_total_original: lineTotalOriginal,
      line_total_irr: lineTotalIrr,
      description: input.description || '',
      created_at: isoNow()
    });

    for (const match of lotMatches) {
      const portion = match.quantity / quantityBase;
      const saleAmount = lineTotalIrr * portion;
      const cost = Number(match.lot.unit_cost_irr || 0) * match.quantity;
      await this.createPurchaseSaleMatch({
        lot: match.lot,
        saleTransaction: transaction,
        saleLine: line,
        customerEntity: entity,
        quantity: match.quantity,
        costIrr: cost,
        saleAmountIrr: saleAmount,
        matchType: 'sale',
        actor
      });
      await this.updateLot(match.lot.inventory_lot_id, {
        soldDelta: match.quantity,
        remainingDelta: -match.quantity
      });
      await this.appendInventoryMovement({
        lot: match.lot,
        productId: product.product_id,
        movementType: 'sale',
        sourceTransactionId: transaction.transaction_id,
        sourceTransactionLineId: line.transaction_line_id,
        quantityOut: match.quantity,
        remainingAfter: Number(match.lot.remaining_quantity) - match.quantity,
        unit: match.lot.unit,
        actor
      });
    }

    await this.postLedger(transaction, [
      debit('cash_or_receivable', lineTotalIrr, 'Sale revenue received or receivable'),
      credit('revenue', lineTotalIrr, 'Sale revenue')
    ], actor);
    await this.completeWorkflow(workflow.workflow_id, transaction.transaction_id, idempotencyKey);
    await this.audit({ correlationId, action: 'sale_posted', objectType: 'transaction', objectId: transaction.transaction_id, newValue: transaction, actor });
    return { transaction, line, matches: lotMatches };
  }

  async recordInventoryLoss(input) {
    const movementType = input.movementType === 'damage' ? 'damage' : 'spoilage';
    if (!['spoilage', 'damage'].includes(movementType)) throw new Error('Unsupported inventory loss type');
    return this.consumeInventoryWithoutSale({
      ...input,
      movementType,
      transactionType: movementType,
      ledgerAccount: movementType === 'damage' ? 'damaged_product_loss' : 'spoilage_loss'
    });
  }

  async recordCustomerReturn(input) {
    await this.initializeReferenceData(input.createdBy || this.options.actor);
    const actor = input.createdBy || this.options.actor;
    const correlationId = input.correlationId || newId('corr');
    const product = await this.ensureProduct(input.productName, input.unit || 'kg', actor);
    const returnCustomer = input.customerName ? await this.ensureEntity(input.customerName, 'customer', actor) : null;
    const unitInfo = await this.getUnit(input.unit || product.default_unit || 'kg');
    const idempotencyKey = input.idempotencyKey || await sourceKey('return', product.product_id, `${input.quantity}:${input.customerName || ''}:${input.reason || ''}`);
    const workflow = await this.startWorkflow({ workflowType: 'customer_return', idempotencyKey, correlationId, actor });
    if (workflow.duplicate) return workflow.existing;

    let remainingReturn = Number(input.quantity) * Number(unitInfo.conversion_factor_to_base || 1);
    const matches = (await this.repo.list(S.PURCHASE_SALE_MATCHES))
      .filter(match =>
        match.product_id === product.product_id &&
        match.status === 'active' &&
        match.match_type === 'sale' &&
        (!returnCustomer || match.customer_entity_id === returnCustomer.entity_id)
      )
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const planned = [];
    for (const match of matches) {
      if (remainingReturn <= 0) break;
      const alreadyReturned = await this.returnedQuantityForMatch(match);
      const available = Number(match.matched_quantity || 0) - alreadyReturned;
      if (available <= 0) continue;
      const quantity = Math.min(available, remainingReturn);
      const saleBase = Number(match.sale_amount_irr || 0) * (quantity / Number(match.matched_quantity || quantity));
      const costBase = Number(match.cost_irr || 0) * (quantity / Number(match.matched_quantity || quantity));
      planned.push({ match, quantity, saleBase, costBase });
      remainingReturn -= quantity;
    }
    if (remainingReturn > 0) throw new Error('Return quantity exceeds sold quantity for product');

    const returnSaleIrr = planned.reduce((sum, item) => sum + item.saleBase, 0);
    const rate = await this.getApprovedExchangeRate('IRR');
    const transaction = await this.appendTransaction({
      transaction_id: newId('txn'),
      correlation_id: correlationId,
      idempotency_key: idempotencyKey,
      transaction_type: 'return_in',
      status: 'posted',
      transaction_date: input.transactionDate || isoNow(),
      account_id: input.accountId || this.options.defaultAccountId,
      entity_id: returnCustomer?.entity_id || '',
      entity_type_id: returnCustomer?.entity_type_id || '',
      project_id: input.projectId || '',
      shipment_id: input.shipmentId || '',
      invoice_id: '',
      receipt_id: '',
      amount: returnSaleIrr,
      currency_id: 'IRR',
      exchange_rate_id: rate.exchange_rate_id,
      exchange_rate: rate.rate_to_irr,
      base_currency_amount: returnSaleIrr,
      base_currency_id: BASE_CURRENCY_ID,
      category: 'return',
      subcategory: product.product_name,
      description: input.reason || 'Customer return',
      raw_text: input.rawText || '',
      source: input.source || 'manual',
      parser_used: input.parserUsed || 'manual',
      confidence: input.confidence || '1',
      is_locked: 'FALSE',
      created_at: isoNow(),
      created_by: actor,
      posted_at: isoNow(),
      posted_by: actor,
      version: '1',
      posting_blockers: ''
    });

    const created = [];
    for (const plan of planned) {
      const match = plan.match;
      const quantity = plan.quantity;
      const lot = await this.repo.findOne(S.INVENTORY_LOTS, 'inventory_lot_id', match.purchase_lot_id);
      const negativeSale = -plan.saleBase;
      const negativeCost = -plan.costBase;
      created.push(await this.createPurchaseSaleMatch({
        lot,
        saleTransaction: { transaction_id: transaction.transaction_id },
        saleLine: { transaction_line_id: match.sale_line_id },
        customerEntity: { entity_id: match.customer_entity_id },
        quantity: -quantity,
        costIrr: negativeCost,
        saleAmountIrr: negativeSale,
        matchType: 'return',
        actor
      }));
      await this.updateLot(lot.inventory_lot_id, {
        soldDelta: -quantity,
        returnedDelta: quantity,
        remainingDelta: quantity
      });
      const nextLot = await this.repo.findOne(S.INVENTORY_LOTS, 'inventory_lot_id', lot.inventory_lot_id);
      await this.appendInventoryMovement({
        lot,
        productId: product.product_id,
        movementType: 'return_in',
        sourceTransactionId: transaction.transaction_id,
        sourceTransactionLineId: match.sale_line_id,
        quantityReturned: quantity,
        remainingAfter: Number(nextLot.remaining_quantity || 0),
        unit: lot.unit,
        reason: input.reason || 'customer return',
        actor
      });
    }
    await this.postLedger(transaction, [
      debit('sales_returns', returnSaleIrr, 'Customer return'),
      credit('cash_or_receivable', returnSaleIrr, 'Customer return offset')
    ], actor);
    await this.completeWorkflow(workflow.workflow_id, transaction.transaction_id, idempotencyKey);
    await this.audit({
      correlationId,
      action: 'inventory_return_recorded',
      objectType: 'transaction',
      objectId: transaction.transaction_id,
      newValue: { quantity: input.quantity, unit: input.unit, matches: created },
      actor
    });
    return { transaction, matches: created };
  }

  async recordAdvancePayment(input) {
    await this.initializeReferenceData(input.createdBy || this.options.actor);
    const actor = input.createdBy || this.options.actor;
    const correlationId = input.correlationId || newId('corr');
    const accountId = input.accountId || this.options.defaultAccountId;
    const currencyId = normalizeCurrencyId(input.currencyId || 'TOMAN');
    const rate = await this.getApprovedExchangeRate(currencyId);
    const entity = await this.ensureEntity(input.entityName, input.entityType || 'supplier', actor);
    const amount = Number(input.amount);
    const baseAmount = toBaseAmount(amount, rate.rate_to_irr);
    const idempotencyKey = input.idempotencyKey || await sourceKey('advance', entity.entity_id, `${amount}:${input.purpose || ''}`);
    const workflow = await this.startWorkflow({ workflowType: 'advance_payment', idempotencyKey, correlationId, actor });
    if (workflow.duplicate) return workflow.existing;

    const transaction = await this.appendTransaction({
      transaction_id: newId('txn'),
      correlation_id: correlationId,
      idempotency_key: idempotencyKey,
      transaction_type: 'advance_payment',
      status: 'posted',
      transaction_date: input.paymentDate || isoNow(),
      account_id: accountId,
      entity_id: entity.entity_id,
      entity_type_id: entity.entity_type_id,
      project_id: input.projectId || '',
      shipment_id: input.shipmentId || '',
      invoice_id: '',
      receipt_id: input.receiptId || '',
      amount,
      currency_id: currencyId,
      exchange_rate_id: rate.exchange_rate_id,
      exchange_rate: rate.rate_to_irr,
      base_currency_amount: baseAmount,
      base_currency_id: BASE_CURRENCY_ID,
      category: 'advance_payment',
      subcategory: input.productOrCargoType || '',
      description: input.purpose || 'Advance payment',
      raw_text: input.rawText || '',
      source: input.source || 'manual',
      parser_used: input.parserUsed || 'manual',
      confidence: input.confidence || '1',
      is_locked: 'FALSE',
      created_at: isoNow(),
      created_by: actor,
      posted_at: isoNow(),
      posted_by: actor,
      version: '1',
      posting_blockers: ''
    });

    const advance = await this.repo.append(S.ADVANCE_PAYMENTS, {
      advance_id: newId('adv'),
      transaction_id: transaction.transaction_id,
      paid_to_entity_id: entity.entity_id,
      counterparty_role: entity.entity_type_id,
      original_amount: amount,
      currency_id: currencyId,
      exchange_rate_id: rate.exchange_rate_id,
      base_currency_amount: baseAmount,
      product_or_cargo_type: input.productOrCargoType || '',
      project_id: input.projectId || '',
      shipment_id: input.shipmentId || '',
      purpose: input.purpose || '',
      payment_date: input.paymentDate || isoNow(),
      account_id: accountId,
      receipt_id: input.receiptId || '',
      status: 'open',
      allocated_amount: 0,
      remaining_amount: amount,
      fully_allocated_at: '',
      allocation_status: 'open',
      created_at: isoNow(),
      created_by: actor
    });

    await this.postLedger(transaction, [
      debit('advances', baseAmount, 'Advance payment open asset'),
      credit('cash_or_bank', baseAmount, 'Advance payment paid')
    ], actor);
    await this.completeWorkflow(workflow.workflow_id, transaction.transaction_id, idempotencyKey);
    await this.audit({ correlationId, action: 'advance_payment_posted', objectType: 'advance', objectId: advance.advance_id, newValue: advance, actor });
    return { transaction, advance };
  }

  async allocateAdvanceFIFO(input) {
    const actor = input.createdBy || this.options.actor;
    const purchase = await this.repo.findOne(S.TRANSACTIONS, 'transaction_id', input.purchaseTransactionId);
    if (!purchase) throw new Error('Purchase transaction not found');
    const targetEntityId = purchase.entity_id;
    const advances = (await this.repo.list(S.ADVANCE_PAYMENTS))
      .filter(advance =>
        advance.paid_to_entity_id === targetEntityId &&
        ['open', 'partial'].includes(advance.allocation_status || advance.status) &&
        Number(advance.remaining_amount || 0) > 0
      )
      .sort((a, b) => String(a.payment_date || a.created_at).localeCompare(String(b.payment_date || b.created_at)));
    let remaining = Number(input.amount || purchase.amount || 0);
    const allocations = [];
    for (const advance of advances) {
      if (remaining <= 0) break;
      if (advance.paid_to_entity_id !== targetEntityId) {
        await this.audit({
          correlationId: input.correlationId || newId('corr'),
          action: 'advance_allocation_blocked_cross_entity',
          objectType: 'advance',
          objectId: advance.advance_id,
          newValue: { target_entity_id: targetEntityId },
          actor
        });
        throw new Error('Advance allocation blocked: cross-entity allocation is not allowed');
      }
      const allocAmount = Math.min(Number(advance.remaining_amount || 0), remaining);
      const allocation = await this.repo.append(S.ADVANCE_ALLOCATIONS, {
        allocation_id: newId('advalloc'),
        advance_id: advance.advance_id,
        purchase_id: purchase.transaction_id,
        advance_transaction_id: advance.transaction_id,
        purchase_transaction_id: purchase.transaction_id,
        paid_to_entity_id: advance.paid_to_entity_id,
        target_entity_id: targetEntityId,
        project_id: purchase.project_id || '',
        shipment_id: purchase.shipment_id || '',
        allocated_amount: allocAmount,
        currency_id: advance.currency_id,
        exchange_rate_id: advance.exchange_rate_id,
        base_currency_amount: toBaseAmount(allocAmount, await this.rateValue(advance.exchange_rate_id)),
        allocation_method: input.method || 'FIFO',
        manual_reason: input.manualReason || '',
        allocated_at: isoNow(),
        allocated_by: actor,
        status: 'active',
        correlation_id: input.correlationId || purchase.correlation_id || newId('corr'),
        created_at: isoNow()
      });
      const newAllocated = Number(advance.allocated_amount || 0) + allocAmount;
      const newRemaining = Number(advance.remaining_amount || 0) - allocAmount;
      await this.repo.updateByKey(S.ADVANCE_PAYMENTS, 'advance_id', advance.advance_id, {
        allocated_amount: newAllocated,
        remaining_amount: newRemaining,
        status: newRemaining === 0 ? 'allocated' : 'open',
        allocation_status: newRemaining === 0 ? 'allocated' : 'partial',
        fully_allocated_at: newRemaining === 0 ? isoNow() : advance.fully_allocated_at
      });
      allocations.push(allocation);
      remaining -= allocAmount;
    }
    if (remaining > 0) throw new Error('Open advances are not enough for requested allocation');
    await this.audit({
      correlationId: input.correlationId || purchase.correlation_id || newId('corr'),
      action: 'advance_allocation_created',
      objectType: 'transaction',
      objectId: purchase.transaction_id,
      newValue: allocations,
      actor
    });
    return allocations;
  }

  async allocateShipmentCost(input) {
    const actor = input.createdBy || this.options.actor;
    const transaction = await this.repo.findOne(S.TRANSACTIONS, 'transaction_id', input.sourceCostTransactionId);
    if (!transaction || transaction.status !== 'posted') throw new Error('Shipment cost source transaction must be posted');
    const allocations = input.allocations || [{ shipmentId: input.shipmentId, amountIrr: transaction.base_currency_amount }];
    const total = allocations.reduce((sum, item) => sum + Number(item.amountIrr || 0), 0);
    if (Math.round(total) !== Math.round(Number(transaction.base_currency_amount || 0))) {
      throw new Error('Shipment cost allocations must equal source transaction amount');
    }
    const rows = [];
    for (const allocation of allocations) {
      rows.push(await this.repo.append(S.SHIPMENT_COST_ALLOCATIONS, {
        allocation_id: newId('shipcost'),
        source_cost_transaction_id: transaction.transaction_id,
        shipment_id: allocation.shipmentId,
        product_id: allocation.productId || '',
        inventory_lot_id: allocation.inventoryLotId || '',
        allocation_method: input.method || 'manual',
        allocated_amount_irr: allocation.amountIrr,
        allocation_basis_value: allocation.basisValue || '',
        allocation_group_id: input.allocationGroupId || newId('shipcostgrp'),
        manual_reason: input.manualReason || '',
        approved_by: actor,
        approved_at: isoNow(),
        created_at: isoNow(),
        created_by: actor
      }));
    }
    await this.audit({
      correlationId: input.correlationId || transaction.correlation_id || newId('corr'),
      action: 'shipment_cost_allocated',
      objectType: 'transaction',
      objectId: transaction.transaction_id,
      newValue: rows,
      actor
    });
    return rows;
  }

  async getInventoryByProductName(productName) {
    const productId = slugId('prod', productName);
    const lots = (await this.repo.list(S.INVENTORY_LOTS)).filter(lot => lot.product_id === productId);
    return lots.reduce((summary, lot) => ({
      product_id: productId,
      purchased_quantity: summary.purchased_quantity + Number(lot.purchased_quantity || 0),
      sold_quantity: summary.sold_quantity + Number(lot.sold_quantity || 0),
      remaining_quantity: summary.remaining_quantity + Number(lot.remaining_quantity || 0),
      spoilage_quantity: summary.spoilage_quantity + Number(lot.spoilage_quantity || 0),
      damaged_quantity: summary.damaged_quantity + Number(lot.damaged_quantity || 0),
      returned_quantity: summary.returned_quantity + Number(lot.returned_quantity || 0)
    }), {
      product_id: productId,
      purchased_quantity: 0,
      sold_quantity: 0,
      remaining_quantity: 0,
      spoilage_quantity: 0,
      damaged_quantity: 0,
      returned_quantity: 0
    });
  }

  async getProductProfit(productName) {
    const productId = slugId('prod', productName);
    const matches = (await this.repo.list(S.PURCHASE_SALE_MATCHES))
      .filter(match => match.product_id === productId && match.status === 'active');
    const saleRevenueIrr = matches.reduce((sum, match) => sum + Number(match.sale_amount_irr || 0), 0);
    const costIrr = matches.reduce((sum, match) => sum + Number(match.cost_irr || 0), 0);
    const grossProfitIrr = matches.reduce((sum, match) => sum + Number(match.gross_profit_irr || 0), 0);
    const soldQuantity = matches.reduce((sum, match) => sum + Number(match.matched_quantity || 0), 0);
    return {
      product_id: productId,
      sale_revenue_irr: saleRevenueIrr,
      cost_irr: costIrr,
      gross_profit_irr: grossProfitIrr,
      actual_sold_quantity: soldQuantity,
      profit_per_kg: soldQuantity ? grossProfitIrr / soldQuantity : 0,
      profit_per_ton: soldQuantity ? (grossProfitIrr / soldQuantity) * 1000 : 0,
      profit_percentage: saleRevenueIrr ? (grossProfitIrr / saleRevenueIrr) * 100 : 0
    };
  }

  async appendIfMissing(sheetName, key, value, row) {
    const existing = await this.repo.findOne(sheetName, key, value);
    if (existing) return existing;
    return this.repo.append(sheetName, row);
  }

  async ensureEntity(displayName, entityTypeId = 'other', actor = DEFAULT_ACTOR) {
    if (!displayName) throw new Error('Entity name is required');
    const entityId = slugId('ent', displayName);
    const existing = await this.repo.findOne(S.ENTITIES, 'entity_id', entityId);
    if (existing) return existing;
    const now = isoNow();
    const entity = await this.repo.append(S.ENTITIES, {
      entity_id: entityId,
      display_name: displayName,
      entity_type_id: entityTypeId,
      roles: entityTypeId,
      phone: '',
      location: '',
      status: 'active',
      created_at: now,
      created_by: actor,
      updated_at: now
    });
    await this.repo.append(S.ENTITY_ALIASES, {
      alias_id: newId('alias'),
      entity_id: entityId,
      alias: displayName,
      normalized_alias: normalizeName(displayName),
      source: 'system',
      confidence: '1',
      created_at: now
    });
    return entity;
  }

  async ensureProduct(productName, defaultUnit = 'kg', actor = DEFAULT_ACTOR) {
    if (!productName) throw new Error('Product name is required');
    const productId = slugId('prod', productName);
    const existing = await this.repo.findOne(S.PRODUCTS, 'product_id', productId);
    if (existing) return existing;
    return this.repo.append(S.PRODUCTS, {
      product_id: productId,
      product_name: productName,
      product_type: productName,
      default_unit: defaultUnit,
      status: 'active',
      created_at: isoNow(),
      created_by: actor
    });
  }

  async getUnit(unitCode) {
    const unit = await this.repo.findOne(S.UNITS, 'unit_code', unitCode) || await this.repo.findOne(S.UNITS, 'unit_id', unitCode);
    if (!unit) throw new Error(`Unsupported unit: ${unitCode}`);
    return unit;
  }

  async getApprovedExchangeRate(currencyId) {
    const normalized = normalizeCurrencyId(currencyId);
    const rows = (await this.repo.list(S.EXCHANGE_RATES))
      .filter(rate => rate.from_currency_id === normalized && rate.to_currency_id === BASE_CURRENCY_ID && rate.status === 'approved')
      .sort((a, b) => String(b.rate_date).localeCompare(String(a.rate_date)));
    if (!rows.length) throw new Error(`Approved exchange rate is required for ${normalized}`);
    return rows[0];
  }

  async rateValue(exchangeRateId) {
    const rate = await this.repo.findOne(S.EXCHANGE_RATES, 'exchange_rate_id', exchangeRateId);
    if (!rate) throw new Error(`Exchange rate not found: ${exchangeRateId}`);
    return Number(rate.rate_to_irr);
  }

  async startWorkflow({ workflowType, idempotencyKey, correlationId, actor, sourceId = '' }) {
    const existingKey = await this.repo.findOne(S.IDEMPOTENCY_KEYS, 'idempotency_key', idempotencyKey);
    if (existingKey?.status === 'completed') {
      const existingTransaction = existingKey.transaction_id
        ? await this.repo.findOne(S.TRANSACTIONS, 'transaction_id', existingKey.transaction_id)
        : null;
      return {
        duplicate: true,
        existing: existingTransaction
          ? withTransactionRowEvidence(existingTransaction)
          : existingKey
      };
    }
    const now = isoNow();
    const workflowId = existingKey?.workflow_id || newId('wf');
    if (!existingKey) {
      await this.repo.append(S.IDEMPOTENCY_KEYS, {
        idempotency_key: idempotencyKey,
        source_type: workflowType,
        source_id: sourceId,
        correlation_id: correlationId,
        workflow_id: workflowId,
        transaction_id: '',
        receipt_id: '',
        status: 'reserved',
        payload_hash: '',
        created_at: now,
        updated_at: now
      });
    }
    const workflow = await this.repo.findOne(S.WORKFLOW_STATE, 'workflow_id', workflowId);
    if (workflow) {
      await this.repo.updateByKey(S.WORKFLOW_STATE, 'workflow_id', workflowId, {
        status: 'in_progress',
        updated_at: now
      });
      return workflow;
    }
    await this.repo.append(S.WORKFLOW_STATE, {
      workflow_id: workflowId,
      correlation_id: correlationId,
      workflow_type: workflowType,
      idempotency_key: idempotencyKey,
      status: 'started',
      current_stage: 'reserved_idempotency',
      transaction_id: '',
      ledger_batch_id: '',
      error: '',
      retry_count: '0',
      created_at: now,
      updated_at: now
    });
    await this.audit({
      correlationId,
      action: 'workflow_started',
      objectType: 'workflow',
      objectId: workflowId,
      newValue: { workflowType, idempotencyKey },
      actor
    });
    return { workflow_id: workflowId, correlation_id: correlationId };
  }

  async completeWorkflow(workflowId, transactionId, idempotencyKey) {
    await this.repo.updateByKey(S.WORKFLOW_STATE, 'workflow_id', workflowId, {
      status: 'completed',
      current_stage: 'completed',
      transaction_id: transactionId,
      updated_at: isoNow()
    });
    await this.repo.updateByKey(S.IDEMPOTENCY_KEYS, 'idempotency_key', idempotencyKey, {
      status: 'completed',
      transaction_id: transactionId,
      updated_at: isoNow()
    });
  }

  async appendTransaction(transaction) {
    this.validateTransaction(transaction);
    return this.repo.append(S.TRANSACTIONS, transaction);
  }

  validateTransaction(transaction) {
    if (!transaction.transaction_id) throw new Error('transaction_id is required');
    if (!transaction.correlation_id) throw new Error('correlation_id is required');
    if (!TRANSACTION_STATUS.includes(transaction.status)) throw new Error(`Invalid transaction status: ${transaction.status}`);
    if (!transaction.currency_id) throw new Error('currency_id is required');
    if (!transaction.account_id) throw new Error('account_id is required');
    if (!transaction.created_at) throw new Error('created_at is required');
    if (!transaction.created_by) throw new Error('created_by is required');
    if (transaction.status === 'posted') {
      if (!transaction.exchange_rate_id) throw new Error('posted transaction requires exchange_rate_id');
      if (!Number.isFinite(Number(transaction.base_currency_amount))) throw new Error('posted transaction requires base_currency_amount');
    }
  }

  async postLedger(transaction, entries, actor) {
    if (transaction.status !== 'posted') throw new Error('Ledger can only be created for posted transactions');
    const debitTotal = entries.reduce((sum, entry) => sum + Number(entry.debit_irr || 0), 0);
    const creditTotal = entries.reduce((sum, entry) => sum + Number(entry.credit_irr || 0), 0);
    if (Math.round(debitTotal) !== Math.round(creditTotal)) {
      throw new Error(`Unbalanced ledger batch: debit ${debitTotal}, credit ${creditTotal}`);
    }
    const existingBatch = await this.repo.findOne(S.LEDGER_BATCHES, 'transaction_id', transaction.transaction_id);
    if (existingBatch) return existingBatch;
    const batch = await this.repo.append(S.LEDGER_BATCHES, {
      ledger_batch_id: newId('ledbatch'),
      transaction_id: transaction.transaction_id,
      correlation_id: transaction.correlation_id,
      debit_total_irr: debitTotal,
      credit_total_irr: creditTotal,
      is_balanced: 'TRUE',
      status: 'posted',
      created_at: isoNow(),
      created_by: actor
    });
    for (const entry of entries) {
      await this.repo.append(S.LEDGER, {
        ledger_id: newId('led'),
        ledger_batch_id: batch.ledger_batch_id,
        transaction_id: transaction.transaction_id,
        account_id: transaction.account_id,
        entity_id: transaction.entity_id || '',
        project_id: transaction.project_id || '',
        shipment_id: transaction.shipment_id || '',
        ledger_account: entry.ledger_account,
        side: entry.side,
        debit_irr: entry.debit_irr || 0,
        credit_irr: entry.credit_irr || 0,
        balance_irr: '',
        description: entry.description || '',
        created_at: isoNow(),
        created_by: actor
      });
    }
    await this.audit({
      correlationId: transaction.correlation_id,
      action: 'ledger_batch_posted',
      objectType: 'ledger_batch',
      objectId: batch.ledger_batch_id,
      newValue: { debitTotal, creditTotal },
      actor
    });
    return batch;
  }

  async allocateInventory(productId, quantityBase, method = 'FIFO') {
    if (method !== 'FIFO') throw new Error('Only FIFO inventory matching is enabled in v1');
    const lots = (await this.repo.list(S.INVENTORY_LOTS))
      .filter(lot => lot.product_id === productId && Number(lot.remaining_quantity || 0) > 0 && lot.status !== 'void')
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    let remaining = Number(quantityBase);
    const matches = [];
    for (const lot of lots) {
      if (remaining <= 0) break;
      const available = Number(lot.remaining_quantity || 0);
      const quantity = Math.min(available, remaining);
      matches.push({ lot, quantity });
      remaining -= quantity;
    }
    if (remaining > 0) throw new Error('Insufficient inventory for sale');
    return matches;
  }

  async consumeInventoryWithoutSale(input) {
    await this.initializeReferenceData(input.createdBy || this.options.actor);
    const actor = input.createdBy || this.options.actor;
    const correlationId = input.correlationId || newId('corr');
    const product = await this.ensureProduct(input.productName, input.unit || 'kg', actor);
    const unitInfo = await this.getUnit(input.unit || product.default_unit || 'kg');
    const quantityBase = Number(input.quantity) * Number(unitInfo.conversion_factor_to_base || 1);
    const lotMatches = await this.allocateInventory(product.product_id, quantityBase, 'FIFO');
    const costIrr = lotMatches.reduce((sum, match) => sum + Number(match.lot.unit_cost_irr || 0) * match.quantity, 0);
    const rate = await this.getApprovedExchangeRate('IRR');
    const idempotencyKey = input.idempotencyKey || await sourceKey(input.movementType, product.product_id, `${quantityBase}:${input.reason || ''}`);
    const workflow = await this.startWorkflow({
      workflowType: input.movementType,
      idempotencyKey,
      correlationId,
      actor
    });
    if (workflow.duplicate) return workflow.existing;
    const transaction = await this.appendTransaction({
      transaction_id: newId('txn'),
      correlation_id: correlationId,
      idempotency_key: idempotencyKey,
      transaction_type: input.transactionType,
      status: 'posted',
      transaction_date: input.transactionDate || isoNow(),
      account_id: input.accountId || this.options.defaultAccountId,
      entity_id: '',
      entity_type_id: '',
      project_id: input.projectId || '',
      shipment_id: input.shipmentId || '',
      invoice_id: '',
      receipt_id: '',
      amount: costIrr,
      currency_id: 'IRR',
      exchange_rate_id: rate.exchange_rate_id,
      exchange_rate: rate.rate_to_irr,
      base_currency_amount: costIrr,
      base_currency_id: BASE_CURRENCY_ID,
      category: input.movementType,
      subcategory: product.product_name,
      description: input.reason || input.movementType,
      raw_text: input.rawText || '',
      source: input.source || 'manual',
      parser_used: input.parserUsed || 'manual',
      confidence: input.confidence || '1',
      is_locked: 'FALSE',
      created_at: isoNow(),
      created_by: actor,
      posted_at: isoNow(),
      posted_by: actor,
      version: '1',
      posting_blockers: ''
    });
    for (const match of lotMatches) {
      const patch = input.movementType === 'damage'
        ? { damagedDelta: match.quantity, remainingDelta: -match.quantity }
        : { spoilageDelta: match.quantity, remainingDelta: -match.quantity };
      await this.updateLot(match.lot.inventory_lot_id, patch);
      const nextLot = await this.repo.findOne(S.INVENTORY_LOTS, 'inventory_lot_id', match.lot.inventory_lot_id);
      await this.appendInventoryMovement({
        lot: match.lot,
        productId: product.product_id,
        movementType: input.movementType,
        sourceTransactionId: transaction.transaction_id,
        sourceTransactionLineId: '',
        quantitySpoilage: input.movementType === 'spoilage' ? match.quantity : 0,
        quantityDamaged: input.movementType === 'damage' ? match.quantity : 0,
        remainingAfter: Number(nextLot.remaining_quantity || 0),
        unit: match.lot.unit,
        reason: input.reason || '',
        actor
      });
    }
    await this.postLedger(transaction, [
      debit(input.ledgerAccount, costIrr, input.reason || input.movementType),
      credit('inventory', costIrr, 'Inventory reduction')
    ], actor);
    await this.completeWorkflow(workflow.workflow_id, transaction.transaction_id, idempotencyKey);
    await this.audit({ correlationId, action: `${input.movementType}_recorded`, objectType: 'transaction', objectId: transaction.transaction_id, newValue: transaction, actor });
    return transaction;
  }

  async appendInventoryMovement({
    lot,
    productId,
    movementType,
    sourceTransactionId,
    sourceTransactionLineId,
    quantityIn = 0,
    quantityOut = 0,
    quantitySpoilage = 0,
    quantityDamaged = 0,
    quantityReturned = 0,
    remainingAfter,
    unit,
    reason = '',
    actor
  }) {
    if (!INVENTORY_MOVEMENT_TYPES.includes(movementType)) throw new Error(`Invalid inventory movement: ${movementType}`);
    return this.repo.append(S.INVENTORY_MOVEMENTS, {
      movement_id: newId('mov'),
      inventory_lot_id: lot.inventory_lot_id,
      product_id: productId,
      movement_type: movementType,
      source_transaction_id: sourceTransactionId || '',
      source_transaction_line_id: sourceTransactionLineId || '',
      quantity_in: quantityIn,
      quantity_out: quantityOut,
      quantity_spoilage: quantitySpoilage,
      quantity_damaged: quantityDamaged,
      quantity_returned: quantityReturned,
      remaining_after: remainingAfter,
      unit,
      reason,
      created_at: isoNow(),
      created_by: actor
    });
  }

  async createPurchaseSaleMatch({ lot, saleTransaction, saleLine, customerEntity, quantity, costIrr, saleAmountIrr, matchType, actor }) {
    return this.repo.append(S.PURCHASE_SALE_MATCHES, {
      match_id: newId('match'),
      purchase_lot_id: lot.inventory_lot_id,
      sale_transaction_id: saleTransaction.transaction_id,
      sale_line_id: saleLine.transaction_line_id,
      product_id: lot.product_id,
      supplier_entity_id: lot.supplier_entity_id,
      customer_entity_id: customerEntity.entity_id,
      matched_quantity: quantity,
      unit: lot.unit,
      cost_irr: costIrr,
      sale_amount_irr: saleAmountIrr,
      gross_profit_irr: saleAmountIrr - costIrr,
      match_method: 'FIFO',
      match_type: matchType,
      status: 'active',
      created_at: isoNow(),
      created_by: actor
    });
  }

  async returnedQuantityForMatch(match) {
    const rows = await this.repo.list(S.PURCHASE_SALE_MATCHES);
    return rows
      .filter(row =>
        row.match_type === 'return' &&
        row.purchase_lot_id === match.purchase_lot_id &&
        row.sale_line_id === match.sale_line_id &&
        row.status === 'active'
      )
      .reduce((sum, row) => sum + Math.abs(Number(row.matched_quantity || 0)), 0);
  }

  async updateLot(lotId, deltas) {
    const lot = await this.repo.findOne(S.INVENTORY_LOTS, 'inventory_lot_id', lotId);
    if (!lot) throw new Error(`Inventory lot not found: ${lotId}`);
    const sold = Number(lot.sold_quantity || 0) + Number(deltas.soldDelta || 0);
    const remaining = Number(lot.remaining_quantity || 0) + Number(deltas.remainingDelta || 0);
    const spoilage = Number(lot.spoilage_quantity || 0) + Number(deltas.spoilageDelta || 0);
    const damaged = Number(lot.damaged_quantity || 0) + Number(deltas.damagedDelta || 0);
    const returned = Number(lot.returned_quantity || 0) + Number(deltas.returnedDelta || 0);
    if (remaining < -0.000001) throw new Error('Inventory lot remaining quantity cannot be negative');
    return this.repo.updateByKey(S.INVENTORY_LOTS, 'inventory_lot_id', lotId, {
      sold_quantity: sold,
      remaining_quantity: remaining,
      spoilage_quantity: spoilage,
      damaged_quantity: damaged,
      returned_quantity: returned,
      status: remaining === 0 ? 'sold' : 'partial'
    });
  }

  async audit({ correlationId, action, objectType, objectId, oldValue = '', newValue = '', source = 'system', parserUsed = 'system', confidence = '', rawText = '', actor = DEFAULT_ACTOR }) {
    return this.repo.append(S.AUDIT_EVENTS, {
      audit_id: newId('audit'),
      correlation_id: correlationId || newId('corr'),
      timestamp: isoNow(),
      actor_chat_id: actor,
      action,
      object_type: objectType,
      object_id: objectId,
      old_value_json: oldValue ? JSON.stringify(oldValue) : '',
      new_value_json: newValue ? JSON.stringify(newValue) : '',
      source,
      parser_used: parserUsed,
      confidence,
      raw_text: rawText,
      created_at: isoNow()
    });
  }
}

function debit(ledgerAccount, amount, description = '') {
  return { ledger_account: ledgerAccount, side: 'debit', debit_irr: amount, credit_irr: 0, description };
}

function credit(ledgerAccount, amount, description = '') {
  return { ledger_account: ledgerAccount, side: 'credit', debit_irr: 0, credit_irr: amount, description };
}

function parsedTypeToTransactionType(type) {
  const map = {
    expense: 'expense',
    expense_on_behalf: 'expense_on_behalf',
    project_expense: 'project_expense',
    income: 'income',
    debt: 'debt',
    receivable: 'receivable'
  };
  return map[type] || '';
}

function normalizeCurrencyId(value) {
  const normalized = String(value || '').trim().toUpperCase();
  if (['RIAL', 'IRR'].includes(normalized)) return 'IRR';
  if (['TOMAN', 'TOMAN_DEFAULT'].includes(normalized)) return 'TOMAN';
  if (normalized === 'USD') return 'USD';
  if (normalized === 'RUB') return 'RUB';
  return value || 'TOMAN';
}

function toBaseAmount(amount, rateToIrr) {
  return Math.round(Number(amount || 0) * Number(rateToIrr || 0));
}

function withTransactionRowEvidence(transaction = {}) {
  return {
    ...transaction,
    __target_sheet: S.TRANSACTIONS,
    __target_row: transaction.__target_row || String(transaction.__rowNumber || '')
  };
}

function isoNow() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function newId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function slugId(prefix, value) {
  const normalized = normalizeName(value);
  let hash = 0;
  for (let i = 0; i < normalized.length; i++) {
    hash = ((hash << 5) - hash) + normalized.charCodeAt(i);
    hash |= 0;
  }
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

function normalizeName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

async function sourceKey(sourceType, sourceId, payload) {
  const raw = `${sourceType}:${sourceId}:${payload}`;
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return `${sourceType}_${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  return `${sourceType}_${Math.abs(raw.split('').reduce((sum, ch) => ((sum << 5) - sum) + ch.charCodeAt(0), 0)).toString(36)}`;
}

async function telegramEventKey(identity = {}, operationStep = '') {
  const sourceType = String(identity?.source_type || '').trim().toLowerCase();
  const chatId = String(identity?.chat_id || '').trim();
  const updateId = String(identity?.update_id || '').trim();
  const messageId = String(identity?.message_id || '').trim();
  const sourceEventId = String(identity?.source_event_id || '').trim();
  const step = String(operationStep || '').trim();
  if (sourceType !== 'telegram' || !chatId || !updateId || !messageId || !sourceEventId || !step) {
    const error = new Error('Telegram accounting write requires complete request identity');
    error.code = 'MISSING_REQUEST_IDENTITY';
    throw error;
  }
  const expectedEventId = `telegram:${chatId}:${updateId}:${messageId}`;
  if (sourceEventId !== expectedEventId) {
    const error = new Error('Telegram request identity is inconsistent');
    error.code = 'INVALID_REQUEST_IDENTITY';
    throw error;
  }
  if (!/^[a-z0-9_:-]+$/i.test(step)) {
    const error = new Error('Telegram accounting operation step is invalid');
    error.code = 'INVALID_OPERATION_STEP';
    throw error;
  }
  const eventKey = await sourceKey('telegram_event_v1', sourceEventId, 'request');
  return `${eventKey}:${step}`;
}
