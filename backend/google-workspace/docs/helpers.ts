// google-workspace/docs/helpers.ts
// Utility functions for building Google Docs API requests.

// ── Color helpers ──

function normalizeColor(
  color: string | undefined,
  paramName: string,
): { red: number; green: number; blue: number } | undefined {
  if (color == null) return undefined;
  if (typeof color !== 'string') throw new Error(`${paramName} must be a hex string like '#RRGGBB'`);
  if (color.length !== 7 || !color.startsWith('#')) throw new Error(`${paramName} must be a hex string like '#RRGGBB'`);
  const hex = color.slice(1);
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`${paramName} must be a hex string like '#RRGGBB'`);
  return {
    red: parseInt(hex.slice(0, 2), 16) / 255,
    green: parseInt(hex.slice(2, 4), 16) / 255,
    blue: parseInt(hex.slice(4, 6), 16) / 255,
  };
}

// ── Text style builder ──

export function buildTextStyle(opts: {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSize?: number;
  fontFamily?: string;
  textColor?: string;
  backgroundColor?: string;
  linkUrl?: string;
}): { textStyle: Record<string, unknown>; fields: string[] } {
  const textStyle: Record<string, unknown> = {};
  const fields: string[] = [];

  if (opts.bold != null) { textStyle.bold = opts.bold; fields.push('bold'); }
  if (opts.italic != null) { textStyle.italic = opts.italic; fields.push('italic'); }
  if (opts.underline != null) { textStyle.underline = opts.underline; fields.push('underline'); }
  if (opts.fontSize != null) {
    textStyle.fontSize = { magnitude: opts.fontSize, unit: 'PT' };
    fields.push('fontSize');
  }
  if (opts.fontFamily != null) {
    textStyle.weightedFontFamily = { fontFamily: opts.fontFamily };
    fields.push('weightedFontFamily');
  }
  if (opts.textColor != null) {
    const rgb = normalizeColor(opts.textColor, 'text_color');
    textStyle.foregroundColor = { color: { rgbColor: rgb } };
    fields.push('foregroundColor');
  }
  if (opts.backgroundColor != null) {
    const rgb = normalizeColor(opts.backgroundColor, 'background_color');
    textStyle.backgroundColor = { color: { rgbColor: rgb } };
    fields.push('backgroundColor');
  }
  if (opts.linkUrl != null) {
    textStyle.link = { url: opts.linkUrl };
    fields.push('link');
  }
  return { textStyle, fields };
}

// ── Paragraph style builder ──

export function buildParagraphStyle(opts: {
  headingLevel?: number;
  alignment?: string;
  lineSpacing?: number;
  indentFirstLine?: number;
  indentStart?: number;
  indentEnd?: number;
  spaceAbove?: number;
  spaceBelow?: number;
}): { paragraphStyle: Record<string, unknown>; fields: string[] } {
  const paragraphStyle: Record<string, unknown> = {};
  const fields: string[] = [];

  if (opts.headingLevel != null) {
    if (opts.headingLevel < 0 || opts.headingLevel > 6) throw new Error('heading_level must be between 0 (normal text) and 6');
    paragraphStyle.namedStyleType = opts.headingLevel === 0 ? 'NORMAL_TEXT' : `HEADING_${opts.headingLevel}`;
    fields.push('namedStyleType');
  }
  if (opts.alignment != null) {
    const valid = ['START', 'CENTER', 'END', 'JUSTIFIED'];
    const upper = opts.alignment.toUpperCase();
    if (!valid.includes(upper)) throw new Error(`Invalid alignment '${opts.alignment}'. Must be one of: ${valid.join(', ')}`);
    paragraphStyle.alignment = upper;
    fields.push('alignment');
  }
  if (opts.lineSpacing != null) {
    if (opts.lineSpacing <= 0) throw new Error('line_spacing must be positive');
    paragraphStyle.lineSpacing = opts.lineSpacing * 100;
    fields.push('lineSpacing');
  }
  if (opts.indentFirstLine != null) {
    paragraphStyle.indentFirstLine = { magnitude: opts.indentFirstLine, unit: 'PT' };
    fields.push('indentFirstLine');
  }
  if (opts.indentStart != null) {
    paragraphStyle.indentStart = { magnitude: opts.indentStart, unit: 'PT' };
    fields.push('indentStart');
  }
  if (opts.indentEnd != null) {
    paragraphStyle.indentEnd = { magnitude: opts.indentEnd, unit: 'PT' };
    fields.push('indentEnd');
  }
  if (opts.spaceAbove != null) {
    paragraphStyle.spaceAbove = { magnitude: opts.spaceAbove, unit: 'PT' };
    fields.push('spaceAbove');
  }
  if (opts.spaceBelow != null) {
    paragraphStyle.spaceBelow = { magnitude: opts.spaceBelow, unit: 'PT' };
    fields.push('spaceBelow');
  }
  return { paragraphStyle, fields };
}

// ── Request builders ──

export function createInsertTextRequest(index: number, text: string): Record<string, unknown> {
  return { insertText: { location: { index }, text } };
}

export function createInsertTextSegmentRequest(index: number, text: string, segmentId: string): Record<string, unknown> {
  return { insertText: { location: { segmentId, index }, text } };
}

export function createDeleteRangeRequest(startIndex: number, endIndex: number): Record<string, unknown> {
  return { deleteContentRange: { range: { startIndex, endIndex } } };
}

export function createFormatTextRequest(
  startIndex: number,
  endIndex: number,
  bold?: boolean,
  italic?: boolean,
  underline?: boolean,
  fontSize?: number,
  fontFamily?: string,
  textColor?: string,
  backgroundColor?: string,
  linkUrl?: string,
): Record<string, unknown> | null {
  const { textStyle, fields } = buildTextStyle({ bold, italic, underline, fontSize, fontFamily, textColor, backgroundColor, linkUrl });
  if (fields.length === 0) return null;
  return {
    updateTextStyle: {
      range: { startIndex, endIndex },
      textStyle,
      fields: fields.join(','),
    },
  };
}

export function createUpdateParagraphStyleRequest(
  startIndex: number,
  endIndex: number,
  headingLevel?: number,
  alignment?: string,
  lineSpacing?: number,
  indentFirstLine?: number,
  indentStart?: number,
  indentEnd?: number,
  spaceAbove?: number,
  spaceBelow?: number,
): Record<string, unknown> | null {
  const { paragraphStyle, fields } = buildParagraphStyle({
    headingLevel, alignment, lineSpacing, indentFirstLine, indentStart, indentEnd, spaceAbove, spaceBelow,
  });
  if (fields.length === 0) return null;
  return {
    updateParagraphStyle: {
      range: { startIndex, endIndex },
      paragraphStyle,
      fields: fields.join(','),
    },
  };
}

export function createFindReplaceRequest(findText: string, replaceText: string, matchCase = false): Record<string, unknown> {
  return { replaceAllText: { containsText: { text: findText, matchCase }, replaceText } };
}

export function createInsertTableRequest(index: number, rows: number, columns: number): Record<string, unknown> {
  return { insertTable: { location: { index }, rows, columns } };
}

export function createInsertPageBreakRequest(index: number): Record<string, unknown> {
  return { insertPageBreak: { location: { index } } };
}

export function createInsertImageRequest(
  index: number,
  imageUri: string,
  width?: number,
  height?: number,
): Record<string, unknown> {
  const req: Record<string, unknown> = { insertInlineImage: { location: { index }, uri: imageUri } };
  const objectSize: Record<string, unknown> = {};
  if (width != null) objectSize.width = { magnitude: width, unit: 'PT' };
  if (height != null) objectSize.height = { magnitude: height, unit: 'PT' };
  if (Object.keys(objectSize).length > 0) {
    (req.insertInlineImage as Record<string, unknown>).objectSize = objectSize;
  }
  return req;
}

export function createBulletListRequest(
  startIndex: number,
  endIndex: number,
  listType: string = 'UNORDERED',
  nestingLevel?: number,
  paragraphStartIndices?: number[],
): Record<string, unknown>[] {
  const bulletPreset = listType === 'UNORDERED' ? 'BULLET_DISC_CIRCLE_SQUARE' : 'NUMBERED_DECIMAL_ALPHA_ROMAN';

  if (nestingLevel != null) {
    if (!Number.isInteger(nestingLevel) || nestingLevel < 0 || nestingLevel > 8) {
      throw new Error('nesting_level must be an integer between 0 and 8');
    }
  }

  const requests: Record<string, unknown>[] = [];
  let adjStart = startIndex;
  let adjEnd = endIndex;

  if (nestingLevel && nestingLevel > 0) {
    const tabs = '\t'.repeat(nestingLevel);
    const paraStarts = [...new Set(paragraphStartIndices ?? [startIndex])].sort((a, b) => a - b);
    let insertedCharCount = 0;

    for (const ps of paraStarts) {
      const adj = ps + insertedCharCount;
      requests.push({ insertText: { location: { index: adj }, text: tabs } });
      insertedCharCount += nestingLevel;
    }

    adjStart += paraStarts.filter((idx) => idx < startIndex).length * nestingLevel;
    adjEnd += paraStarts.filter((idx) => idx < endIndex).length * nestingLevel;
  }

  requests.push({
    createParagraphBullets: {
      range: { startIndex: adjStart, endIndex: adjEnd },
      bulletPreset,
    },
  });

  return requests;
}

// ── Operation validation ──

const REQUIRED_FIELDS: Record<string, string[]> = {
  insert_text: ['index', 'text'],
  delete_text: ['start_index', 'end_index'],
  replace_text: ['start_index', 'end_index', 'text'],
  format_text: ['start_index', 'end_index'],
  update_paragraph_style: ['start_index', 'end_index'],
  insert_table: ['index', 'rows', 'columns'],
  insert_page_break: ['index'],
  find_replace: ['find_text', 'replace_text'],
};

export function validateOperation(operation: Record<string, unknown>): [boolean, string] {
  const opType = operation.type as string | undefined;
  if (!opType) return [false, "Missing 'type' field"];
  const required = REQUIRED_FIELDS[opType];
  if (!required) return [false, `Unsupported operation type: ${opType}`];
  for (const field of required) {
    if (!(field in operation)) return [false, `Missing required field: ${field}`];
  }
  return [true, ''];
}
