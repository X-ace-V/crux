// google-workspace/docs/validation.ts
// Centralized validation logic for Google Docs operations.

import { validateOperation } from './helpers.js';

const VALIDATION_RULES = {
  table_max_rows: 1000,
  table_max_columns: 20,
  max_text_length: 1000000,
  font_size_range: [1, 400] as [number, number],
  valid_header_footer_types: ['DEFAULT', 'FIRST_PAGE_ONLY', 'EVEN_PAGE'] as string[],
  valid_section_types: ['header', 'footer'] as string[],
  valid_list_types: ['UNORDERED', 'ORDERED'] as string[],
  valid_element_types: ['table', 'list', 'page_break'] as string[],
  valid_alignments: ['START', 'CENTER', 'END', 'JUSTIFIED'] as string[],
  heading_level_range: [0, 6] as [number, number],
};

export function validateDocumentId(documentId: string): [boolean, string] {
  if (!documentId) return [false, 'Document ID cannot be empty'];
  if (typeof documentId !== 'string') return [false, `Document ID must be a string, got ${typeof documentId}`];
  if (documentId.length < 20) return [false, 'Document ID appears too short to be valid'];
  return [true, ''];
}

export function validateTableData(tableData: unknown): [boolean, string] {
  if (!tableData) return [false, "Table data cannot be empty. Required format: [['col1', 'col2'], ['row1col1', 'row1col2']]"];
  if (!Array.isArray(tableData)) return [false, `Table data must be a list, got ${typeof tableData}. Required format: [['col1', 'col2'], ['row1col1', 'row1col2']]`];
  if (!(tableData as unknown[]).every(Array.isArray)) {
    const nonList = (tableData as unknown[]).map((row: unknown, i: number) => Array.isArray(row) ? -1 : i).filter((i: number) => i >= 0);
    return [false, `All rows must be lists. Rows ${nonList.join(',')} are not lists. Required format: [['col1', 'col2'], ['row1col1', 'row1col2']]`];
  }
  const data = tableData as unknown[][];
  if (data.some((row) => row.length === 0)) {
    const empty = data.map((row, i) => row.length === 0 ? i : -1).filter((i) => i >= 0);
    return [false, `Rows cannot be empty. Empty rows found at indices: ${empty.join(',')}`];
  }

  const colCounts = data.map((row) => row.length);
  if (new Set(colCounts).size > 1) return [false, `All rows must have the same number of columns. Found column counts: ${colCounts.join(',')}. Fix your data structure.`];

  const rows = data.length;
  const cols = colCounts[0];
  if (rows > VALIDATION_RULES.table_max_rows) return [false, `Too many rows (${rows}). Maximum allowed: ${VALIDATION_RULES.table_max_rows}`];
  if (cols > VALIDATION_RULES.table_max_columns) return [false, `Too many columns (${cols}). Maximum allowed: ${VALIDATION_RULES.table_max_columns}`];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = data[r][c];
      if (cell == null) return [false, `Cell (${r},${c}) is null/undefined. All cells must be strings, use empty string '' for empty cells.`];
      if (typeof cell !== 'string') return [false, `Cell (${r},${c}) is ${typeof cell}, not string. All cells must be strings. Value: ${JSON.stringify(cell)}`];
    }
  }
  return [true, `Valid table data: ${rows}×${cols} table format`];
}

export function validateTextFormattingParams(opts: {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSize?: number;
  fontFamily?: string;
  textColor?: string;
  backgroundColor?: string;
  linkUrl?: string;
}): [boolean, string] {
  const params = [opts.bold, opts.italic, opts.underline, opts.fontSize, opts.fontFamily, opts.textColor, opts.backgroundColor, opts.linkUrl];
  if (params.every((p) => p == null)) {
    return [false, 'At least one formatting parameter must be provided (bold, italic, underline, font_size, font_family, text_color, background_color, or link_url)'];
  }

  for (const [val, name] of [[opts.bold, 'bold'], [opts.italic, 'italic'], [opts.underline, 'underline']] as [unknown, string][]) {
    if (val != null && typeof val !== 'boolean') return [false, `${name} parameter must be boolean (true/false), got ${typeof val}`];
  }

  if (opts.fontSize != null) {
    if (!Number.isInteger(opts.fontSize)) return [false, `font_size must be an integer, got ${typeof opts.fontSize}`];
    const [min, max] = VALIDATION_RULES.font_size_range;
    if (opts.fontSize < min || opts.fontSize > max) return [false, `font_size must be between ${min} and ${max} points, got ${opts.fontSize}`];
  }

  if (opts.fontFamily != null) {
    if (typeof opts.fontFamily !== 'string') return [false, `font_family must be a string, got ${typeof opts.fontFamily}`];
    if (!opts.fontFamily.trim()) return [false, 'font_family cannot be empty'];
  }

  const [cvOk1, cvErr1] = validateColorParam(opts.textColor, 'text_color');
  if (!cvOk1) return [false, cvErr1];
  const [cvOk2, cvErr2] = validateColorParam(opts.backgroundColor, 'background_color');
  if (!cvOk2) return [false, cvErr2];

  const [luOk, luErr] = validateLinkUrl(opts.linkUrl);
  if (!luOk) return [false, luErr];

  return [true, ''];
}

export function validateLinkUrl(linkUrl?: string): [boolean, string] {
  if (linkUrl == null) return [true, ''];
  if (typeof linkUrl !== 'string') return [false, `link_url must be a string, got ${typeof linkUrl}`];
  if (!linkUrl.trim()) return [false, 'link_url cannot be empty'];
  try {
    const parsed = new URL(linkUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return [false, 'link_url must start with http:// or https://'];
    if (!parsed.hostname) return [false, 'link_url must include a valid host'];
  } catch {
    return [false, 'link_url must be a valid URL starting with http:// or https://'];
  }
  return [true, ''];
}

export function validateParagraphStyleParams(opts: {
  headingLevel?: number;
  alignment?: string;
  lineSpacing?: number;
  indentFirstLine?: number;
  indentStart?: number;
  indentEnd?: number;
  spaceAbove?: number;
  spaceBelow?: number;
}): [boolean, string] {
  const params = [opts.headingLevel, opts.alignment, opts.lineSpacing, opts.indentFirstLine, opts.indentStart, opts.indentEnd, opts.spaceAbove, opts.spaceBelow];
  if (params.every((p) => p == null)) {
    return [false, 'At least one paragraph style parameter must be provided (heading_level, alignment, line_spacing, indent_first_line, indent_start, indent_end, space_above, or space_below)'];
  }

  if (opts.headingLevel != null) {
    if (!Number.isInteger(opts.headingLevel)) return [false, `heading_level must be an integer, got ${typeof opts.headingLevel}`];
    const [min, max] = VALIDATION_RULES.heading_level_range;
    if (opts.headingLevel < min || opts.headingLevel > max) return [false, `heading_level must be between ${min} and ${max}, got ${opts.headingLevel}`];
  }
  if (opts.alignment != null) {
    if (typeof opts.alignment !== 'string') return [false, `alignment must be a string, got ${typeof opts.alignment}`];
    if (!VALIDATION_RULES.valid_alignments.includes(opts.alignment.toUpperCase())) {
      return [false, `alignment must be one of: ${VALIDATION_RULES.valid_alignments.join(', ')}, got '${opts.alignment}'`];
    }
  }
  if (opts.lineSpacing != null) {
    if (typeof opts.lineSpacing !== 'number') return [false, `line_spacing must be a number, got ${typeof opts.lineSpacing}`];
    if (opts.lineSpacing <= 0) return [false, 'line_spacing must be positive'];
  }
  for (const [val, name] of [
    [opts.indentFirstLine, 'indent_first_line'],
    [opts.indentStart, 'indent_start'],
    [opts.indentEnd, 'indent_end'],
    [opts.spaceAbove, 'space_above'],
    [opts.spaceBelow, 'space_below'],
  ] as [number | undefined, string][]) {
    if (val != null) {
      if (typeof val !== 'number') return [false, `${name} must be a number, got ${typeof val}`];
      if (name !== 'indent_first_line' && val < 0) return [false, `${name} must be non-negative, got ${val}`];
    }
  }
  return [true, ''];
}

export function validateColorParam(color: string | undefined, paramName: string): [boolean, string] {
  if (color == null) return [true, ''];
  if (typeof color !== 'string') return [false, `${paramName} must be a hex string like '#RRGGBB'`];
  if (color.length !== 7 || !color.startsWith('#')) return [false, `${paramName} must be a hex string like '#RRGGBB'`];
  if (!/^[0-9a-fA-F]{6}$/.test(color.slice(1))) return [false, `${paramName} must be a hex string like '#RRGGBB'`];
  return [true, ''];
}

export function validateIndex(index: number, context = 'Index'): [boolean, string] {
  if (typeof index !== 'number' || !Number.isInteger(index)) return [false, `${context} must be an integer, got ${typeof index}`];
  if (index < 0) return [false, `${context} ${index} is negative. You MUST call inspect_doc_structure first to get the proper insertion index.`];
  return [true, ''];
}

export function validateIndexRange(startIndex: number, endIndex?: number, documentLength?: number): [boolean, string] {
  if (typeof startIndex !== 'number' || !Number.isInteger(startIndex)) return [false, `start_index must be an integer, got ${typeof startIndex}`];
  if (startIndex < 0) return [false, `start_index cannot be negative, got ${startIndex}`];

  if (endIndex != null) {
    if (typeof endIndex !== 'number' || !Number.isInteger(endIndex)) return [false, `end_index must be an integer, got ${typeof endIndex}`];
    if (endIndex <= startIndex) return [false, `end_index (${endIndex}) must be greater than start_index (${startIndex})`];
  }

  if (documentLength != null) {
    if (startIndex >= documentLength) return [false, `start_index (${startIndex}) exceeds document length (${documentLength})`];
    if (endIndex != null && endIndex > documentLength) return [false, `end_index (${endIndex}) exceeds document length (${documentLength})`];
  }
  return [true, ''];
}

export function validateElementInsertionParams(elementType: string, index: number, opts?: { rows?: number; columns?: number; listType?: string }): [boolean, string] {
  if (!VALIDATION_RULES.valid_element_types.includes(elementType)) {
    return [false, `Invalid element_type '${elementType}'. Must be one of: ${VALIDATION_RULES.valid_element_types.join(', ')}`];
  }
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return [false, `index must be a non-negative integer, got ${index}`];

  if (elementType === 'table') {
    if (!opts?.rows || !opts?.columns) return [false, "Table insertion requires 'rows' and 'columns' parameters"];
    if (!Number.isInteger(opts.rows) || !Number.isInteger(opts.columns)) return [false, 'Table rows and columns must be integers'];
    if (opts.rows <= 0 || opts.columns <= 0) return [false, 'Table rows and columns must be positive integers'];
    if (opts.rows > VALIDATION_RULES.table_max_rows) return [false, `Too many rows (${opts.rows}). Maximum: ${VALIDATION_RULES.table_max_rows}`];
    if (opts.columns > VALIDATION_RULES.table_max_columns) return [false, `Too many columns (${opts.columns}). Maximum: ${VALIDATION_RULES.table_max_columns}`];
  } else if (elementType === 'list') {
    if (!opts?.listType) return [false, "List insertion requires 'list_type' parameter"];
    if (!VALIDATION_RULES.valid_list_types.includes(opts.listType)) {
      return [false, `Invalid list_type '${opts.listType}'. Must be one of: ${VALIDATION_RULES.valid_list_types.join(', ')}`];
    }
  }
  return [true, ''];
}

export function validateHeaderFooterParams(sectionType: string, headerFooterType = 'DEFAULT'): [boolean, string] {
  if (!VALIDATION_RULES.valid_section_types.includes(sectionType)) {
    return [false, `section_type must be one of: ${VALIDATION_RULES.valid_section_types.join(', ')}, got '${sectionType}'`];
  }
  if (!VALIDATION_RULES.valid_header_footer_types.includes(headerFooterType)) {
    return [false, `header_footer_type must be one of: ${VALIDATION_RULES.valid_header_footer_types.join(', ')}, got '${headerFooterType}'`];
  }
  return [true, ''];
}

export function validateBatchOperations(operations: Record<string, unknown>[]): [boolean, string] {
  if (!operations) return [false, 'Operations list cannot be empty'];
  if (!Array.isArray(operations)) return [false, `Operations must be a list, got ${typeof operations}`];

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    if (typeof op !== 'object' || op == null) return [false, `Operation ${i + 1} must be a dictionary, got ${typeof op}`];
    if (!('type' in op)) return [false, `Operation ${i + 1} missing required 'type' field`];

    const [valid, err] = validateOperation(op as Record<string, unknown>);
    if (!valid) return [false, `Operation ${i + 1}: ${err}`];

    const opType = op.type as string;

    if (opType === 'format_text') {
      const [fv, fe] = validateTextFormattingParams({
        bold: op.bold as boolean | undefined,
        italic: op.italic as boolean | undefined,
        underline: op.underline as boolean | undefined,
        fontSize: op.font_size as number | undefined,
        fontFamily: op.font_family as string | undefined,
        textColor: op.text_color as string | undefined,
        backgroundColor: op.background_color as string | undefined,
        linkUrl: op.link_url as string | undefined,
      });
      if (!fv) return [false, `Operation ${i + 1} (format_text): ${fe}`];
      const [rv, re] = validateIndexRange(op.start_index as number, op.end_index as number);
      if (!rv) return [false, `Operation ${i + 1} (format_text): ${re}`];
    } else if (opType === 'update_paragraph_style') {
      const [pv, pe] = validateParagraphStyleParams({
        headingLevel: op.heading_level as number | undefined,
        alignment: op.alignment as string | undefined,
        lineSpacing: op.line_spacing as number | undefined,
        indentFirstLine: op.indent_first_line as number | undefined,
        indentStart: op.indent_start as number | undefined,
        indentEnd: op.indent_end as number | undefined,
        spaceAbove: op.space_above as number | undefined,
        spaceBelow: op.space_below as number | undefined,
      });
      if (!pv) return [false, `Operation ${i + 1} (update_paragraph_style): ${pe}`];
      const [rv, re] = validateIndexRange(op.start_index as number, op.end_index as number);
      if (!rv) return [false, `Operation ${i + 1} (update_paragraph_style): ${re}`];
    }
  }
  return [true, ''];
}

export function validateTextContent(text: string, maxLength?: number): [boolean, string] {
  if (typeof text !== 'string') return [false, `Text must be a string, got ${typeof text}`];
  const max = maxLength ?? VALIDATION_RULES.max_text_length;
  if (text.length > max) return [false, `Text too long (${text.length} characters). Maximum: ${max}`];
  return [true, ''];
}

export function getValidationSummary(): Record<string, unknown> {
  return {
    constraints: { ...VALIDATION_RULES },
    supported_operations: {
      table_operations: ['create_table', 'populate_table'],
      text_operations: ['insert_text', 'format_text', 'find_replace', 'update_paragraph_style'],
      element_operations: ['insert_table', 'insert_list', 'insert_page_break'],
      header_footer_operations: ['update_header', 'update_footer'],
    },
    data_formats: {
      table_data: "2D list of strings: [['col1', 'col2'], ['row1col1', 'row1col2']]",
      text_formatting: 'Optional boolean/integer parameters for styling',
      document_indices: 'Non-negative integers for position specification',
    },
  };
}
