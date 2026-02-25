// google-workspace/sheets/helpers.ts
// Shared utilities for Google Sheets operations including A1 parsing,
// error detection, hyperlink extraction, and conditional formatting helpers.

import type { sheets_v4 } from 'googleapis';

// ============================================================
// Constants
// ============================================================

/** All valid boolean condition types for conditional formatting */
export const CONDITION_TYPES = new Set([
  'NUMBER_GREATER',
  'NUMBER_GREATER_THAN_EQ',
  'NUMBER_LESS',
  'NUMBER_LESS_THAN_EQ',
  'NUMBER_EQ',
  'NUMBER_NOT_EQ',
  'TEXT_CONTAINS',
  'TEXT_NOT_CONTAINS',
  'TEXT_STARTS_WITH',
  'TEXT_ENDS_WITH',
  'TEXT_EQ',
  'DATE_BEFORE',
  'DATE_ON_OR_BEFORE',
  'DATE_AFTER',
  'DATE_ON_OR_AFTER',
  'DATE_EQ',
  'DATE_NOT_EQ',
  'DATE_BETWEEN',
  'DATE_NOT_BETWEEN',
  'NOT_BLANK',
  'BLANK',
  'CUSTOM_FORMULA',
  'ONE_OF_RANGE',
]);

/** Valid gradient interpolation point types */
export const GRADIENT_POINT_TYPES = new Set([
  'MIN', 'MAX', 'NUMBER', 'PERCENT', 'PERCENTILE',
]);

const MAX_HYPERLINK_FETCH_CELLS = 5000;

// ============================================================
// A1 Notation Helpers
// ============================================================

/** Convert column letters (A, B, ..., AA) to zero-based index */
export function columnToIndex(col: string): number {
  let result = 0;
  for (const c of col.toUpperCase()) {
    result = result * 26 + (c.charCodeAt(0) - 64);
  }
  return result - 1;
}

/** Convert zero-based index to column letters (0 → A, 25 → Z, 26 → AA) */
export function indexToColumn(index: number): string {
  if (index < 0) throw new Error(`Column index must be non-negative, got ${index}.`);
  let result = '';
  let i = index + 1;
  while (i > 0) {
    const rem = (i - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    i = Math.floor((i - 1) / 26);
  }
  return result;
}

/** Split "Sheet1!A1:B2" into { sheetName, rangePart } — handles quoted sheet names */
export function splitSheetAndRange(range: string): { sheetName: string | null; rangePart: string } {
  if (!range.includes('!')) return { sheetName: null, rangePart: range };

  if (range.startsWith("'")) {
    const closing = range.indexOf("'!");
    if (closing !== -1) {
      return {
        sheetName: range.slice(1, closing).replace(/''/g, "'"),
        rangePart: range.slice(closing + 2),
      };
    }
  }

  const [sheetName, rangePart] = range.split('!', 2);
  return { sheetName: sheetName.replace(/^'|'$/g, ''), rangePart };
}

/** Parse a single A1 part like "B2" or "$C$3" into zero-based { col, row } */
export function parseA1Part(part: string): { col: number | null; row: number | null } {
  const clean = part.replace(/\$/g, '');
  const match = clean.match(/^([A-Za-z]*)(\d*)$/);
  if (!match) throw new Error(`Invalid A1 range part: "${part}"`);
  const colLetters = match[1];
  const rowDigits = match[2];
  return {
    col: colLetters ? columnToIndex(colLetters) : null,
    row: rowDigits ? parseInt(rowDigits, 10) - 1 : null,
  };
}

/** Quote a sheet title for A1 notation if it contains special characters */
export function quoteSheetTitle(title: string): string {
  if (/^[A-Za-z0-9_]+$/.test(title || '')) return title;
  return `'${(title || '').replace(/'/g, "''")}'`;
}

/** Format a cell reference in A1 notation given sheet title and zero-based indices */
export function formatA1Cell(sheetTitle: string, rowIndex: number, colIndex: number): string {
  return `${quoteSheetTitle(sheetTitle)}!${indexToColumn(colIndex)}${rowIndex + 1}`;
}

/** Parse A1 range into GridRange for batchUpdate requests */
export function parseA1Range(
  rangeName: string,
  sheets: sheets_v4.Schema$Sheet[],
): sheets_v4.Schema$GridRange {
  const { sheetName, rangePart } = splitSheetAndRange(rangeName);

  if (!sheets.length) throw new Error('Spreadsheet has no sheets.');

  let targetSheet: sheets_v4.Schema$Sheet | undefined;
  if (sheetName) {
    targetSheet = sheets.find(s => s.properties?.title === sheetName);
    if (!targetSheet) {
      const available = sheets.map(s => s.properties?.title).join(', ');
      throw new Error(`Sheet "${sheetName}" not found. Available: ${available}`);
    }
  } else {
    targetSheet = sheets[0];
  }

  const sheetId = targetSheet.properties?.sheetId ?? 0;

  if (!rangePart) throw new Error('A1-style range must not be empty.');

  const parts = rangePart.includes(':') ? rangePart.split(':', 2) : [rangePart, rangePart];
  const start = parseA1Part(parts[0]);
  const end = parseA1Part(parts[1]);

  const gridRange: sheets_v4.Schema$GridRange = { sheetId };
  if (start.row !== null) gridRange.startRowIndex = start.row;
  if (start.col !== null) gridRange.startColumnIndex = start.col;
  if (end.row !== null) gridRange.endRowIndex = end.row + 1;
  if (end.col !== null) gridRange.endColumnIndex = end.col + 1;

  return gridRange;
}

/**
 * Compute a tight A1 range string for a returned values matrix.
 * Given "Sheet1!A1:Z1000" and actual values, returns "Sheet1!A1:D5" etc.
 */
export function a1RangeForValues(a1Range: string, values: unknown[][]): string | null {
  const { sheetName, rangePart } = splitSheetAndRange(a1Range);
  if (!rangePart) return null;

  const startPart = rangePart.split(':', 1)[0];
  const start = parseA1Part(startPart);
  if (start.col === null || start.row === null) return null;

  const height = values.length;
  const width = Math.max(...values.map(r => (r as unknown[]).length), 0);
  if (height <= 0 || width <= 0) return null;

  const endRow = start.row + height - 1;
  const endCol = start.col + width - 1;

  const startLabel = `${indexToColumn(start.col)}${start.row + 1}`;
  const endLabel = `${indexToColumn(endCol)}${endRow + 1}`;
  const rangeRef = startLabel === endLabel ? startLabel : `${startLabel}:${endLabel}`;

  return sheetName ? `${quoteSheetTitle(sheetName)}!${rangeRef}` : rangeRef;
}

/** Return cell count for an explicit rectangular A1 range, or null if unbounded */
export function a1RangeCellCount(a1Range: string): number | null {
  const { rangePart } = splitSheetAndRange(a1Range);
  if (!rangePart) return null;

  const parts = rangePart.includes(':') ? rangePart.split(':', 2) : [rangePart, rangePart];
  try {
    const start = parseA1Part(parts[0]);
    const end = parseA1Part(parts[1]);
    if (start.col === null || start.row === null || end.col === null || end.row === null) return null;
    if (end.col < start.col || end.row < start.row) return null;
    return (end.col - start.col + 1) * (end.row - start.row + 1);
  } catch {
    return null;
  }
}

// ============================================================
// Color Helpers
// ============================================================

/** Parse hex color "#RRGGBB" to Sheets API color object (0-1 floats) */
export function parseHexColor(hex: string): { red: number; green: number; blue: number } | null {
  if (!hex) return null;
  let trimmed = hex.trim();
  if (trimmed.startsWith('#')) trimmed = trimmed.slice(1);
  if (trimmed.length !== 6) throw new Error(`Color "${hex}" must be #RRGGBB format.`);
  try {
    return {
      red: parseInt(trimmed.slice(0, 2), 16) / 255,
      green: parseInt(trimmed.slice(2, 4), 16) / 255,
      blue: parseInt(trimmed.slice(4, 6), 16) / 255,
    };
  } catch {
    throw new Error(`Color "${hex}" is not valid hex.`);
  }
}

/** Convert Sheets API color object back to #RRGGBB hex string */
export function colorToHex(color: Record<string, number> | null | undefined): string | null {
  if (!color) return null;
  const clamp = (v: number | undefined) => Math.max(0, Math.min(255, Math.round((v ?? 0) * 255)));
  const r = clamp(color.red);
  const g = clamp(color.green);
  const b = clamp(color.blue);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
}

// ============================================================
// Error Detection & Extraction
// ============================================================

/** Detect whether a cell value represents a Google Sheets error token (#ERROR!, #REF!, #N/A, etc.) */
export function isSheetsErrorToken(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const candidate = value.trim().toUpperCase();
  if (!candidate.startsWith('#')) return false;
  if (candidate === '#N/A') return true;
  return candidate.endsWith('!') || candidate.endsWith('?');
}

/** Check whether a 2D array of cell values contains any Google Sheets error tokens */
export function valuesContainErrors(values: unknown[][]): boolean {
  for (const row of values) {
    for (const cell of row) {
      if (isSheetsErrorToken(cell)) return true;
    }
  }
  return false;
}

interface CellError {
  cell: string;
  type: string | null;
  message: string | null;
}

/** Extract error information from spreadsheet grid data (from includeGridData response) */
export function extractCellErrors(spreadsheet: Record<string, unknown>): CellError[] {
  const errors: CellError[] = [];
  const sheetsData = (spreadsheet.sheets as Record<string, unknown>[]) || [];

  for (const sheet of sheetsData) {
    const sheetTitle = ((sheet.properties as Record<string, unknown>)?.title as string) || 'Unknown';
    const grids = (sheet.data as Record<string, unknown>[]) || [];

    for (const grid of grids) {
      const startRow = Number(grid.startRow ?? 0);
      const startCol = Number(grid.startColumn ?? 0);
      const rowDataArr = (grid.rowData as Record<string, unknown>[]) || [];

      for (let rowOffset = 0; rowOffset < rowDataArr.length; rowOffset++) {
        const rowData = rowDataArr[rowOffset];
        if (!rowData) continue;
        const cellValues = (rowData.values as Record<string, unknown>[]) || [];

        for (let colOffset = 0; colOffset < cellValues.length; colOffset++) {
          const cellData = cellValues[colOffset];
          if (!cellData) continue;
          const effectiveValue = (cellData.effectiveValue as Record<string, unknown>) || {};
          const errorValue = effectiveValue.errorValue as Record<string, unknown> | undefined;
          if (!errorValue) continue;

          errors.push({
            cell: formatA1Cell(sheetTitle, startRow + rowOffset, startCol + colOffset),
            type: (errorValue.type as string) || null,
            message: (errorValue.message as string) || null,
          });
        }
      }
    }
  }
  return errors;
}

/** Fetch detailed error information for cells in a range via includeGridData */
export async function fetchDetailedErrors(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  a1Range: string,
): Promise<CellError[]> {
  const res = await sheets.spreadsheets.get({
    spreadsheetId,
    ranges: [a1Range],
    includeGridData: true,
    fields: 'sheets(properties(title),data(startRow,startColumn,rowData(values(effectiveValue(errorValue(type,message))))))',
  });
  return extractCellErrors(res.data as unknown as Record<string, unknown>);
}

/** Format cell errors into a readable string section */
export function formatErrorSection(errors: CellError[], rangeLabel: string, maxDetails = 25): string {
  if (!errors.length) return '';
  const lines = errors.slice(0, maxDetails).map(e => {
    const desc = [e.type, e.message].filter(Boolean).join(' — ');
    return `- ${e.cell}: ${desc || '(unknown error)'}`;
  });
  const suffix = errors.length > maxDetails ? `\n... and ${errors.length - maxDetails} more errors` : '';
  return `\n\nDetailed cell errors in range '${rangeLabel}':\n${lines.join('\n')}${suffix}`;
}

// ============================================================
// Hyperlink Extraction
// ============================================================

interface CellHyperlink {
  cell: string;
  url: string;
}

/** Extract hyperlink URLs from spreadsheet grid data (from includeGridData response) */
export function extractCellHyperlinks(spreadsheet: Record<string, unknown>): CellHyperlink[] {
  const hyperlinks: CellHyperlink[] = [];
  const sheetsData = (spreadsheet.sheets as Record<string, unknown>[]) || [];

  for (const sheet of sheetsData) {
    const sheetTitle = ((sheet.properties as Record<string, unknown>)?.title as string) || 'Unknown';
    const grids = (sheet.data as Record<string, unknown>[]) || [];

    for (const grid of grids) {
      const startRow = Number(grid.startRow ?? 0);
      const startCol = Number(grid.startColumn ?? 0);
      const rowDataArr = (grid.rowData as Record<string, unknown>[]) || [];

      for (let rowOffset = 0; rowOffset < rowDataArr.length; rowOffset++) {
        const rowData = rowDataArr[rowOffset];
        if (!rowData) continue;
        const cellValues = (rowData.values as Record<string, unknown>[]) || [];

        for (let colOffset = 0; colOffset < cellValues.length; colOffset++) {
          const cellData = cellValues[colOffset];
          if (!cellData) continue;

          const seenUrls = new Set<string>();
          const cellUrls: string[] = [];

          // Top-level hyperlink property
          const hyperlink = cellData.hyperlink as string | undefined;
          if (hyperlink && !seenUrls.has(hyperlink)) {
            seenUrls.add(hyperlink);
            cellUrls.push(hyperlink);
          }

          // Hyperlinks inside textFormatRuns
          const textFormatRuns = (cellData.textFormatRuns as Record<string, unknown>[]) || [];
          for (const run of textFormatRuns) {
            const linkUri = ((run.format as Record<string, unknown>)?.link as Record<string, unknown>)?.uri as string | undefined;
            if (linkUri && !seenUrls.has(linkUri)) {
              seenUrls.add(linkUri);
              cellUrls.push(linkUri);
            }
          }

          if (!cellUrls.length) continue;
          const cellRef = formatA1Cell(sheetTitle, startRow + rowOffset, startCol + colOffset);
          for (const url of cellUrls) {
            hyperlinks.push({ cell: cellRef, url });
          }
        }
      }
    }
  }
  return hyperlinks;
}

/** Fetch hyperlinks for cells in a range via includeGridData */
export async function fetchHyperlinks(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  a1Range: string,
): Promise<CellHyperlink[]> {
  const res = await sheets.spreadsheets.get({
    spreadsheetId,
    ranges: [a1Range],
    includeGridData: true,
    fields: 'sheets(properties(title),data(startRow,startColumn,rowData(values(hyperlink,textFormatRuns(format(link(uri)))))))',
  });
  return extractCellHyperlinks(res.data as unknown as Record<string, unknown>);
}

/** Format hyperlinks into a readable string section */
export function formatHyperlinkSection(hyperlinks: CellHyperlink[], rangeLabel: string, maxDetails = 25): string {
  if (!hyperlinks.length) return '';
  const lines = hyperlinks.slice(0, maxDetails).map(h => `- ${h.cell}: ${h.url}`);
  const suffix = hyperlinks.length > maxDetails ? `\n... and ${hyperlinks.length - maxDetails} more hyperlinks` : '';
  return `\n\nHyperlinks in range '${rangeLabel}':\n${lines.join('\n')}${suffix}`;
}

/** Determine whether to fetch hyperlinks (respects cell count limit) and return the section string */
export async function maybeGetHyperlinkSection(
  sheetsApi: sheets_v4.Sheets,
  spreadsheetId: string,
  resolvedRange: string,
  values: unknown[][],
): Promise<string> {
  const tightRange = a1RangeForValues(resolvedRange, values);
  if (!tightRange) return '';

  const cellCount = a1RangeCellCount(tightRange) ?? values.reduce((sum, r) => sum + r.length, 0);
  if (cellCount > MAX_HYPERLINK_FETCH_CELLS) return '';

  try {
    const hyperlinks = await fetchHyperlinks(sheetsApi, spreadsheetId, tightRange);
    return formatHyperlinkSection(hyperlinks, tightRange);
  } catch {
    return '';
  }
}

/** Detect errors in values and fetch detailed info if present */
export async function maybeGetErrorSection(
  sheetsApi: sheets_v4.Sheets,
  spreadsheetId: string,
  resolvedRange: string,
  values: unknown[][],
): Promise<string> {
  if (!valuesContainErrors(values)) return '';

  const tightRange = a1RangeForValues(resolvedRange, values) || resolvedRange;
  try {
    const errors = await fetchDetailedErrors(sheetsApi, spreadsheetId, tightRange);
    return formatErrorSection(errors, tightRange);
  } catch {
    return '';
  }
}

// ============================================================
// GridRange ↔ A1 Conversion
// ============================================================

/** Convert a GridRange to an A1-style string using known sheet titles */
export function gridRangeToA1(gridRange: Record<string, unknown>, sheetTitles: Map<number, string>): string {
  const sheetId = gridRange.sheetId as number;
  const sheetTitle = sheetTitles.get(sheetId) ?? `Sheet ${sheetId}`;

  const startRow = gridRange.startRowIndex as number | undefined;
  const endRow = gridRange.endRowIndex as number | undefined;
  const startCol = gridRange.startColumnIndex as number | undefined;
  const endCol = gridRange.endColumnIndex as number | undefined;

  if (startRow == null && endRow == null && startCol == null && endCol == null) return sheetTitle;

  const rowLabel = (idx: number | undefined) => idx != null ? String(idx + 1) : '';
  const colLabel = (idx: number | undefined) => idx != null ? indexToColumn(idx) : '';

  const startLabel = `${colLabel(startCol)}${rowLabel(startRow)}`;
  const endLabel = `${colLabel(endCol != null ? endCol - 1 : undefined)}${rowLabel(endRow != null ? endRow - 1 : undefined)}`;

  let rangeRef: string;
  if (startLabel && endLabel) {
    rangeRef = startLabel === endLabel ? startLabel : `${startLabel}:${endLabel}`;
  } else {
    rangeRef = startLabel || endLabel || '';
  }

  return rangeRef ? `${sheetTitle}!${rangeRef}` : sheetTitle;
}

// ============================================================
// Conditional Formatting Helpers
// ============================================================

/** Produce a concise human-readable summary of a conditional formatting rule */
export function summarizeConditionalRule(
  rule: Record<string, unknown>,
  index: number,
  sheetTitles: Map<number, string>,
): string {
  const ranges = (rule.ranges as Record<string, unknown>[]) || [];
  const rangeLabels = ranges.length
    ? ranges.map(r => gridRangeToA1(r, sheetTitles))
    : ['(no range)'];

  if (rule.booleanRule) {
    const booleanRule = rule.booleanRule as Record<string, unknown>;
    const condition = (booleanRule.condition as Record<string, unknown>) || {};
    const condType = (condition.type as string) || 'UNKNOWN';
    const condValues = ((condition.values as Record<string, string>[]) || [])
      .map(v => v.userEnteredValue)
      .filter(Boolean);
    const valueDesc = condValues.length ? ` values=[${condValues.join(', ')}]` : '';

    const fmt = (booleanRule.format as Record<string, unknown>) || {};
    const fmtParts: string[] = [];
    const bgHex = colorToHex(fmt.backgroundColor as Record<string, number> | undefined);
    if (bgHex) fmtParts.push(`bg ${bgHex}`);
    const fgHex = colorToHex(
      ((fmt.textFormat as Record<string, unknown>)?.foregroundColor as Record<string, number>) ?? undefined,
    );
    if (fgHex) fmtParts.push(`text ${fgHex}`);
    const fmtDesc = fmtParts.length ? fmtParts.join(', ') : 'no format';

    return `[${index}] ${condType}${valueDesc} -> ${fmtDesc} on ${rangeLabels.join(', ')}`;
  }

  if (rule.gradientRule) {
    const gradientRule = rule.gradientRule as Record<string, unknown>;
    const points: string[] = [];
    for (const pointName of ['minpoint', 'midpoint', 'maxpoint'] as const) {
      const point = gradientRule[pointName] as Record<string, unknown> | undefined;
      if (!point) continue;
      const hex = colorToHex(point.color as Record<string, number> | undefined);
      const typeDesc = (point.type as string) || pointName;
      const val = point.value as string | undefined;
      let desc = typeDesc;
      if (val) desc += `:${val}`;
      if (hex) desc += ` ${hex}`;
      points.push(desc);
    }
    const gradientDesc = points.length ? points.join(' | ') : 'gradient';
    return `[${index}] gradient -> ${gradientDesc} on ${rangeLabels.join(', ')}`;
  }

  return `[${index}] (unknown rule) on ${rangeLabels.join(', ')}`;
}

/** Build a multi-line string describing conditional formatting rules for a sheet */
export function formatConditionalRulesSection(
  sheetTitle: string,
  rules: Record<string, unknown>[],
  sheetTitles: Map<number, string>,
  indent = '  ',
): string {
  if (!rules.length) return `${indent}Conditional formats for "${sheetTitle}": none.`;

  const lines = [`${indent}Conditional formats for "${sheetTitle}" (${rules.length}):`];
  for (let idx = 0; idx < rules.length; idx++) {
    lines.push(`${indent}  ${summarizeConditionalRule(rules[idx], idx, sheetTitles)}`);
  }
  return lines.join('\n');
}

/** Fetch sheets metadata including conditional format rules */
export async function fetchSheetsWithRules(
  sheetsApi: sheets_v4.Sheets,
  spreadsheetId: string,
): Promise<{ sheets: Record<string, unknown>[]; sheetTitles: Map<number, string> }> {
  const res = await sheetsApi.spreadsheets.get({
    spreadsheetId,
    fields: 'sheets(properties(sheetId,title),conditionalFormats)',
  });

  const sheetsData = (res.data.sheets || []) as unknown as Record<string, unknown>[];
  const sheetTitles = new Map<number, string>();

  for (const sheet of sheetsData) {
    const props = (sheet.properties as Record<string, unknown>) || {};
    const sid = props.sheetId as number;
    if (sid != null) {
      sheetTitles.set(sid, (props.title as string) || `Sheet ${sid}`);
    }
  }

  return { sheets: sheetsData, sheetTitles };
}

/** Select a sheet by name, or default to the first sheet */
export function selectSheet(sheets: Record<string, unknown>[], sheetName?: string | null): Record<string, unknown> {
  if (!sheets.length) throw new Error('Spreadsheet has no sheets.');

  if (!sheetName) return sheets[0];

  const found = sheets.find(s => ((s.properties as Record<string, unknown>)?.title as string) === sheetName);
  if (found) return found;

  const available = sheets.map(s => (s.properties as Record<string, unknown>)?.title).join(', ');
  throw new Error(`Sheet "${sheetName}" not found. Available: ${available}`);
}

// ============================================================
// Condition Value & Gradient Point Parsing
// ============================================================

/** Normalize condition_values from string | array | null into a validated list */
export function parseConditionValues(
  input: unknown,
): (string | number)[] | null {
  if (input == null) return null;

  let parsed: unknown = input;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new Error("condition_values must be a list or a JSON-encoded list (e.g. '[\"=$B2>1000\"]').");
    }
  }

  if (!Array.isArray(parsed)) parsed = [parsed];

  for (let i = 0; i < (parsed as unknown[]).length; i++) {
    const val = (parsed as unknown[])[i];
    if (typeof val !== 'string' && typeof val !== 'number') {
      throw new Error(`condition_values[${i}] must be a string or number, got ${typeof val}.`);
    }
  }

  return parsed as (string | number)[];
}

export interface GradientPoint {
  type: string;
  color: { red: number; green: number; blue: number };
  value?: string;
}

/** Normalize gradient_points from string | array | null into validated points */
export function parseGradientPoints(input: unknown): GradientPoint[] | null {
  if (input == null) return null;

  let parsed: unknown = input;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new Error(
        'gradient_points must be a list or JSON-encoded list of points '
        + '(e.g. \'[{"type":"MIN","color":"#ffffff"},{"type":"MAX","color":"#ff0000"}]\').',
      );
    }
  }

  if (!Array.isArray(parsed)) throw new Error('gradient_points must be a list of point objects.');
  if (parsed.length < 2 || parsed.length > 3) {
    throw new Error('Provide 2 or 3 gradient points (min/max or min/mid/max).');
  }

  const normalized: GradientPoint[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const point = parsed[i] as Record<string, unknown>;
    if (!point || typeof point !== 'object') {
      throw new Error(`gradient_points[${i}] must be an object with type/color.`);
    }

    const pointType = (point.type as string)?.toUpperCase();
    if (!pointType || !GRADIENT_POINT_TYPES.has(pointType)) {
      throw new Error(`gradient_points[${i}].type must be one of ${[...GRADIENT_POINT_TYPES].sort().join(', ')}.`);
    }

    const colorRaw = point.color;
    let colorDict: { red: number; green: number; blue: number } | null;
    if (typeof colorRaw === 'string') {
      colorDict = parseHexColor(colorRaw);
    } else if (colorRaw && typeof colorRaw === 'object') {
      colorDict = colorRaw as { red: number; green: number; blue: number };
    } else {
      colorDict = null;
    }
    if (!colorDict) throw new Error(`gradient_points[${i}].color is required.`);

    const result: GradientPoint = { type: pointType, color: colorDict };
    if (point.value != null) result.value = String(point.value);
    normalized.push(result);
  }

  return normalized;
}

// ============================================================
// Conditional Format Rule Builders
// ============================================================

/** Build a Sheets boolean conditional formatting rule payload */
export function buildBooleanRule(
  ranges: sheets_v4.Schema$GridRange[],
  conditionType: string,
  conditionValues: (string | number)[] | null,
  backgroundColor: string | null | undefined,
  textColor: string | null | undefined,
): { rule: Record<string, unknown>; condTypeNormalized: string } {
  if (!backgroundColor && !textColor) {
    throw new Error('Provide at least one of background_color or text_color for the rule format.');
  }

  const condTypeNormalized = conditionType.toUpperCase();
  if (!CONDITION_TYPES.has(condTypeNormalized)) {
    throw new Error(`condition_type must be one of ${[...CONDITION_TYPES].sort().join(', ')}.`);
  }

  const condition: Record<string, unknown> = { type: condTypeNormalized };
  if (conditionValues?.length) {
    condition.values = conditionValues.map(v => ({ userEnteredValue: String(v) }));
  }

  const bgParsed = backgroundColor ? parseHexColor(backgroundColor) : null;
  const txtParsed = textColor ? parseHexColor(textColor) : null;

  const format: Record<string, unknown> = {};
  if (bgParsed) format.backgroundColor = bgParsed;
  if (txtParsed) format.textFormat = { foregroundColor: txtParsed };

  return {
    rule: {
      ranges,
      booleanRule: { condition, format },
    },
    condTypeNormalized,
  };
}

/** Build a Sheets gradient conditional formatting rule payload */
export function buildGradientRule(
  ranges: sheets_v4.Schema$GridRange[],
  gradientPoints: GradientPoint[],
): Record<string, unknown> {
  const gradientRule: Record<string, unknown> = {};

  if (gradientPoints.length === 2) {
    gradientRule.minpoint = gradientPoints[0];
    gradientRule.maxpoint = gradientPoints[1];
  } else {
    gradientRule.minpoint = gradientPoints[0];
    gradientRule.midpoint = gradientPoints[1];
    gradientRule.maxpoint = gradientPoints[2];
  }

  return { ranges, gradientRule };
}
