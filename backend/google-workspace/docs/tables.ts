// google-workspace/docs/tables.ts
// Table creation and manipulation utilities for Google Docs.

type AnyObj = Record<string, any>;

export function buildTablePopulationRequests(
  tableInfo: AnyObj,
  data: string[][],
  boldHeaders = true,
): AnyObj[] {
  const requests: AnyObj[] = [];
  const cells: AnyObj[][] = tableInfo.cells ?? [];
  if (!cells.length) return requests;

  for (let rowIdx = 0; rowIdx < data.length; rowIdx++) {
    if (rowIdx >= cells.length) break;
    for (let colIdx = 0; colIdx < data[rowIdx].length; colIdx++) {
      if (colIdx >= cells[rowIdx].length) break;
      const cellText = data[rowIdx][colIdx];
      if (!cellText) continue;

      const cell = cells[rowIdx][colIdx];
      const existing = (cell.content ?? '').trim();
      const insertionIndex = existing === '' || existing === '\n'
        ? cell.insertion_index ?? cell.start_index + 1
        : cell.end_index - 1;

      requests.push({ insertText: { location: { index: insertionIndex }, text: cellText } });

      if (boldHeaders && rowIdx === 0) {
        requests.push({
          updateTextStyle: {
            range: { startIndex: insertionIndex, endIndex: insertionIndex + cellText.length },
            textStyle: { bold: true },
            fields: 'bold',
          },
        });
      }
    }
  }
  return requests;
}

export function formatTableData(rawData: unknown): string[][] {
  if (typeof rawData === 'string') {
    const lines = rawData.trim().split('\n');
    if (rawData.includes('\t')) return lines.map((l) => l.split('\t'));
    if (rawData.includes(',')) return lines.map((l) => l.split(','));
    return lines.map((l) => l.split(/\s+/).map((c) => c.trim()));
  }

  if (Array.isArray(rawData)) {
    if (rawData.length === 0) return [[]];
    if (Array.isArray(rawData[0])) return (rawData as unknown[][]).map((row) => row.map(String));
    return (rawData as unknown[]).map((cell) => [String(cell)]);
  }

  return [[String(rawData)]];
}

export function extractTableAsData(tableInfo: AnyObj): string[][] {
  const data: string[][] = [];
  for (const row of tableInfo.cells ?? []) {
    data.push(row.map((cell: AnyObj) => (cell.content ?? '').trim()));
  }
  return data;
}

export function findTableByContent(
  tables: AnyObj[],
  searchText: string,
  caseSensitive = false,
): number | null {
  const needle = caseSensitive ? searchText : searchText.toLowerCase();
  for (let idx = 0; idx < tables.length; idx++) {
    for (const row of tables[idx].cells ?? []) {
      for (const cell of row) {
        let content: string = cell.content ?? '';
        if (!caseSensitive) content = content.toLowerCase();
        if (content.includes(needle)) return idx;
      }
    }
  }
  return null;
}

export function calculateCellPositions(
  tableStartIndex: number,
  rows: number,
  cols: number,
  existingTableData?: AnyObj,
): AnyObj[][] {
  if (existingTableData?.cells) return existingTableData.cells;

  const cells: AnyObj[][] = [];
  let currentIndex = tableStartIndex + 2;

  for (let rowIdx = 0; rowIdx < rows; rowIdx++) {
    const rowCells: AnyObj[] = [];
    for (let colIdx = 0; colIdx < cols; colIdx++) {
      const cellStart = currentIndex;
      const cellEnd = currentIndex + 2;
      rowCells.push({ row: rowIdx, column: colIdx, start_index: cellStart, end_index: cellEnd });
      currentIndex = cellEnd + 1;
    }
    cells.push(rowCells);
  }
  return cells;
}

export function createTableWithDataHelper(
  index: number,
  data: string[][],
  headers?: string[],
  boldHeaders = true,
): AnyObj[] {
  let fullData = headers ? [headers, ...data] : data;
  fullData = formatTableData(fullData) as string[][];
  if (!fullData.length || !fullData[0].length) throw new Error('Cannot create table with empty data');

  const rows = fullData.length;
  const cols = fullData[0].length;

  // Ensure all rows have same number of columns
  for (const row of fullData) {
    while (row.length < cols) row.push('');
  }

  return [{ insertTable: { location: { index }, rows, columns: cols } }];
}

export function buildTableStyleRequests(
  tableStartIndex: number,
  styleOptions: {
    border_width?: number;
    border_color?: { red: number; green: number; blue: number };
    background_color?: { red: number; green: number; blue: number };
    header_background?: { red: number; green: number; blue: number };
  },
): AnyObj[] {
  const requests: AnyObj[] = [];

  if (styleOptions.border_width != null || styleOptions.border_color != null || styleOptions.background_color != null) {
    const tableCellStyle: AnyObj = {};
    const fields: string[] = [];

    if (styleOptions.border_width != null) {
      const borderWidth = { magnitude: styleOptions.border_width, unit: 'PT' };
      tableCellStyle.borderTop = { width: borderWidth };
      tableCellStyle.borderBottom = { width: borderWidth };
      tableCellStyle.borderLeft = { width: borderWidth };
      tableCellStyle.borderRight = { width: borderWidth };
      fields.push('borderTop', 'borderBottom', 'borderLeft', 'borderRight');
    }

    if (styleOptions.border_color != null) {
      const borderColor = { color: { rgbColor: styleOptions.border_color } };
      if (tableCellStyle.borderTop) {
        tableCellStyle.borderTop.color = borderColor.color;
        tableCellStyle.borderBottom.color = borderColor.color;
        tableCellStyle.borderLeft.color = borderColor.color;
        tableCellStyle.borderRight.color = borderColor.color;
      }
    }

    if (styleOptions.background_color != null) {
      tableCellStyle.backgroundColor = { color: { rgbColor: styleOptions.background_color } };
      fields.push('backgroundColor');
    }

    if (Object.keys(tableCellStyle).length > 0 && fields.length > 0) {
      requests.push({
        updateTableCellStyle: {
          tableStartLocation: { index: tableStartIndex },
          tableCellStyle,
          fields: fields.join(','),
        },
      });
    }
  }

  if (styleOptions.header_background != null) {
    requests.push({
      updateTableCellStyle: {
        tableRange: {
          tableCellLocation: {
            tableStartLocation: { index: tableStartIndex },
            rowIndex: 0,
            columnIndex: 0,
          },
          rowSpan: 1,
          columnSpan: 100,
        },
        tableCellStyle: {
          backgroundColor: { color: { rgbColor: styleOptions.header_background } },
        },
        fields: 'backgroundColor',
      },
    });
  }

  return requests;
}

export function validateTableData(data: unknown): [boolean, string] {
  if (!data) return [false, "Data is empty. Use format: [['col1', 'col2'], ['row1col1', 'row1col2']]"];
  if (!Array.isArray(data)) return [false, `Data must be a list, got ${typeof data}. Use format: [['col1', 'col2'], ['row1col1', 'row1col2']]`];
  if (!data.every(Array.isArray)) return [false, 'Data must be a 2D list (list of lists). Each row must be a list.'];

  const colCounts = (data as unknown[][]).map((row) => row.length);
  if (new Set(colCounts).size > 1) return [false, `All rows must have same number of columns. Found: ${colCounts.join(',')}`];

  const rows = data.length;
  const cols = colCounts[0] ?? 0;
  if (rows > 1000) return [false, `Too many rows (${rows}). Google Docs limit is 1000 rows.`];
  if (cols > 20) return [false, `Too many columns (${cols}). Google Docs limit is 20 columns.`];

  return [true, `Valid table data: ${rows}x${cols} table format`];
}
