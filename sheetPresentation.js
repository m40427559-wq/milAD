const FIXED_COLUMN_WIDTHS = [
  { match: header => header === 'تاریخ', width: 120 },
  { match: header => header === 'ساعت', width: 90 },
  { match: header => header === 'مبلغ', width: 130 },
  { match: header => header === 'حساب', width: 120 },
  { match: header => header === 'دسته' || header === 'دسته‌بندی', width: 140 },
  { match: header => header === 'شرح', width: 350 },
  { match: header => header === 'پیگیری' || header === 'کد پیگیری', width: 180 }
];

export function buildSheetPresentationRequests(sheetId, headers = []) {
  const normalizedHeaders = headers.map(header => String(header || '').trim());
  const columnCount = Math.max(normalizedHeaders.length, 1);
  const fixedColumns = fixedColumnIndexes(normalizedHeaders);
  const descriptionColumn = normalizedHeaders.findIndex(header => header === 'شرح');

  const requests = [
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: {
            frozenRowCount: 1
          }
        },
        fields: 'gridProperties.frozenRowCount'
      }
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: columnCount
        },
        cell: {
          userEnteredFormat: {
            horizontalAlignment: 'CENTER',
            textFormat: {
              bold: true
            }
          }
        },
        fields: 'userEnteredFormat(horizontalAlignment,textFormat.bold)'
      }
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: columnCount
        },
        cell: {
          userEnteredFormat: {
            horizontalAlignment: 'RIGHT'
          }
        },
        fields: 'userEnteredFormat.horizontalAlignment'
      }
    }
  ];

  if (descriptionColumn >= 0) {
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          startColumnIndex: descriptionColumn,
          endColumnIndex: descriptionColumn + 1
        },
        cell: {
          userEnteredFormat: {
            wrapStrategy: 'WRAP'
          }
        },
        fields: 'userEnteredFormat.wrapStrategy'
      }
    });
  }

  for (const column of fixedColumns) {
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: column.index,
          endIndex: column.index + 1
        },
        properties: {
          pixelSize: column.width
        },
        fields: 'pixelSize'
      }
    });
  }

  for (const range of autoResizeRanges(columnCount, fixedColumns.map(column => column.index))) {
    requests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: range.start,
          endIndex: range.end
        }
      }
    });
  }

  return requests;
}

function fixedColumnIndexes(headers) {
  return headers
    .map((header, index) => {
      const rule = FIXED_COLUMN_WIDTHS.find(item => item.match(header));
      return rule ? { index, width: rule.width } : null;
    })
    .filter(Boolean);
}

function autoResizeRanges(columnCount, fixedIndexes) {
  const fixed = new Set(fixedIndexes);
  const ranges = [];
  let start = -1;

  for (let index = 0; index < columnCount; index++) {
    if (fixed.has(index)) {
      if (start >= 0) {
        ranges.push({ start, end: index });
        start = -1;
      }
      continue;
    }

    if (start < 0) start = index;
  }

  if (start >= 0) ranges.push({ start, end: columnCount });
  return ranges;
}
