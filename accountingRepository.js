import {
  appendSheetRowNoEnsure,
  getSheetHeaders,
  readSheetRowsNoEnsure,
  updateSheetRowByNumberNoEnsure
} from './sheets.js';

export class SheetsAccountingRepository {
  constructor(env, requestContext = null) {
    this.env = env;
    this.requestContext = requestContext;
  }

  headers(sheetName) {
    const headers = getSheetHeaders(sheetName);
    if (!headers.length) throw new Error(`Unknown sheet: ${sheetName}`);
    return headers;
  }

  async append(sheetName, record) {
    const row = recordToRow(record, this.headers(sheetName));
    const appendResult = await appendSheetRowNoEnsure(this.env, sheetName, row, this.requestContext);
    const targetRow = parseUpdatedRow(appendResult?.updates?.updatedRange);
    if (!targetRow) {
      throw new Error(`Sheets append for ${sheetName} did not return row evidence`);
    }
    const appended = {
      ...record,
      __target_sheet: sheetName,
      __target_row: targetRow
    };
    const cached = this.requestContext?.repositoryTables?.get(sheetName);
    if (cached) cached.push({ ...record, __rowNumber: Number(targetRow) });
    return appended;
  }

  async list(sheetName) {
    const cached = this.requestContext?.repositoryTables?.get(sheetName);
    if (cached) return cached.map(record => ({ ...record }));
    const headers = this.headers(sheetName);
    const rows = await readSheetRowsNoEnsure(this.env, sheetName, this.requestContext);
    const records = rows.slice(1).filter(row => row.some(cell => cell !== '')).map((row, index) => ({
      ...rowToRecord(row, headers),
      __rowNumber: index + 2
    }));
    this.requestContext?.repositoryTables?.set(sheetName, records);
    return records.map(record => ({ ...record }));
  }

  async findOne(sheetName, key, value) {
    const records = await this.list(sheetName);
    return records.find(record => String(record[key] || '') === String(value || '')) || null;
  }

  async updateByKey(sheetName, key, value, patch) {
    const headers = this.headers(sheetName);
    const current = await this.findOne(sheetName, key, value);
    if (!current) throw new Error(`Record not found in ${sheetName}: ${key}=${value}`);
    const next = { ...current, ...patch };
    delete next.__rowNumber;
    await updateSheetRowByNumberNoEnsure(this.env, sheetName, current.__rowNumber, recordToRow(next, headers), this.requestContext);
    const cached = this.requestContext?.repositoryTables?.get(sheetName);
    if (cached) {
      const index = cached.findIndex(record => String(record[key] || '') === String(value || ''));
      if (index !== -1) cached[index] = { ...next, __rowNumber: current.__rowNumber };
    }
    return next;
  }
}

export class MemoryAccountingRepository {
  constructor(seed = {}) {
    this.tables = new Map();
    for (const [sheetName, rows] of Object.entries(seed)) {
      this.tables.set(sheetName, rows.map(row => ({ ...row })));
    }
  }

  headers(sheetName) {
    const headers = getSheetHeaders(sheetName);
    if (!headers.length) throw new Error(`Unknown sheet: ${sheetName}`);
    return headers;
  }

  async append(sheetName, record) {
    if (!this.tables.has(sheetName)) this.tables.set(sheetName, []);
    const stored = { ...record };
    this.tables.get(sheetName).push(stored);
    return {
      ...stored,
      __target_sheet: sheetName,
      __target_row: String(this.tables.get(sheetName).length + 1)
    };
  }

  async list(sheetName) {
    return (this.tables.get(sheetName) || []).map((record, index) => ({
      ...record,
      __rowNumber: index + 2
    }));
  }

  async findOne(sheetName, key, value) {
    const records = await this.list(sheetName);
    return records.find(record => String(record[key] || '') === String(value || '')) || null;
  }

  async updateByKey(sheetName, key, value, patch) {
    const rows = this.tables.get(sheetName) || [];
    const index = rows.findIndex(record => String(record[key] || '') === String(value || ''));
    if (index === -1) throw new Error(`Record not found in ${sheetName}: ${key}=${value}`);
    rows[index] = { ...rows[index], ...patch };
    return { ...rows[index], __rowNumber: index + 2 };
  }
}

export function recordToRow(record, headers) {
  return headers.map(header => {
    const value = record?.[header];
    if (value === undefined || value === null) return '';
    if (typeof value === 'object') return JSON.stringify(value);
    return value;
  });
}

export function rowToRecord(row, headers) {
  const record = {};
  headers.forEach((header, index) => {
    record[header] = row[index] ?? '';
  });
  return record;
}

function parseUpdatedRow(updatedRange = '') {
  const match = String(updatedRange || '').match(/![A-Z]+(\d+):/);
  return match ? match[1] : '';
}
