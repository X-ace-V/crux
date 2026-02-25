// google-workspace/docs/structure.ts
// Document structure parsing and analysis for Google Docs.

type AnyObj = Record<string, any>;

// ── Internal helpers ──

function extractParagraphText(paragraph: AnyObj): string {
  const parts: string[] = [];
  for (const element of paragraph.elements ?? []) {
    if (element.textRun) parts.push(element.textRun.content ?? '');
  }
  return parts.join('');
}

function extractCellText(cell: AnyObj): string {
  const parts: string[] = [];
  for (const element of cell.content ?? []) {
    if (element.paragraph) parts.push(extractParagraphText(element.paragraph));
  }
  return parts.join('');
}

function parseTableCells(table: AnyObj): AnyObj[][] {
  const cells: AnyObj[][] = [];
  for (let rowIdx = 0; rowIdx < (table.tableRows ?? []).length; rowIdx++) {
    const row = table.tableRows[rowIdx];
    const rowCells: AnyObj[] = [];
    for (let colIdx = 0; colIdx < (row.tableCells ?? []).length; colIdx++) {
      const cell = row.tableCells[colIdx];
      let insertionIndex = (cell.startIndex ?? 0) + 1;
      for (const element of cell.content ?? []) {
        if (element.paragraph) {
          const paraElements = element.paragraph.elements ?? [];
          if (paraElements.length > 0 && paraElements[0].startIndex != null) {
            insertionIndex = paraElements[0].startIndex;
            break;
          }
        }
      }
      rowCells.push({
        row: rowIdx,
        column: colIdx,
        start_index: cell.startIndex ?? 0,
        end_index: cell.endIndex ?? 0,
        insertion_index: insertionIndex,
        content: extractCellText(cell),
        content_elements: cell.content ?? [],
      });
    }
    cells.push(rowCells);
  }
  return cells;
}

function parseElement(element: AnyObj): AnyObj | null {
  const info: AnyObj = {
    start_index: element.startIndex ?? 0,
    end_index: element.endIndex ?? 0,
  };

  if (element.paragraph) {
    info.type = 'paragraph';
    info.text = extractParagraphText(element.paragraph);
    info.style = element.paragraph.paragraphStyle ?? {};
  } else if (element.table) {
    info.type = 'table';
    info.rows = (element.table.tableRows ?? []).length;
    info.columns = ((element.table.tableRows ?? [])[0]?.tableCells ?? []).length;
    info.cells = parseTableCells(element.table);
    info.table_style = element.table.tableStyle ?? {};
  } else if (element.sectionBreak) {
    info.type = 'section_break';
    info.section_style = element.sectionBreak.sectionStyle ?? {};
  } else if (element.tableOfContents) {
    info.type = 'table_of_contents';
  } else {
    return null;
  }
  return info;
}

function parseSegment(segmentData: AnyObj): AnyObj {
  const content = segmentData.content ?? [];
  return {
    content,
    start_index: content.length > 0 ? (content[0].startIndex ?? 0) : 0,
    end_index: content.length > 0 ? (content[content.length - 1].endIndex ?? 0) : 0,
  };
}

// ── Exported functions ──

export function parseDocumentStructure(docData: AnyObj): AnyObj {
  const structure: AnyObj = {
    title: docData.title ?? '',
    body: [],
    tables: [],
    headers: {},
    footers: {},
    total_length: 0,
  };

  const body = docData.body ?? {};
  const content = body.content ?? [];

  for (const element of content) {
    const info = parseElement(element);
    if (info) {
      structure.body.push(info);
      if (info.type === 'table') structure.tables.push(info);
    }
  }

  if (structure.body.length > 0) {
    structure.total_length = structure.body[structure.body.length - 1].end_index ?? 0;
  }

  for (const [headerId, headerData] of Object.entries(docData.headers ?? {})) {
    structure.headers[headerId] = parseSegment(headerData as AnyObj);
  }
  for (const [footerId, footerData] of Object.entries(docData.footers ?? {})) {
    structure.footers[footerId] = parseSegment(footerData as AnyObj);
  }

  return structure;
}

export function findTables(docData: AnyObj): AnyObj[] {
  const structure = parseDocumentStructure(docData);
  return structure.tables.map((t: AnyObj, idx: number) => ({
    index: idx,
    start_index: t.start_index,
    end_index: t.end_index,
    rows: t.rows,
    columns: t.columns,
    cells: t.cells,
  }));
}

export function getTableCellIndices(docData: AnyObj, tableIndex = 0): [number, number][][] | null {
  const tables = findTables(docData);
  if (tableIndex >= tables.length) return null;

  const table = tables[tableIndex];
  const cellIndices: [number, number][][] = [];

  for (const row of table.cells) {
    const rowIndices: [number, number][] = [];
    for (const cell of row) {
      const cellContent = cell.content_elements ?? [];
      let found = false;
      for (const element of cellContent) {
        if (element.paragraph) {
          const firstPara = element.paragraph;
          if (firstPara.elements?.length > 0) {
            const first = firstPara.elements[0];
            if (first.textRun && first.startIndex != null) {
              rowIndices.push([first.startIndex, first.endIndex ?? first.startIndex + 1]);
              found = true;
              break;
            }
          }
        }
      }
      if (!found) {
        rowIndices.push([cell.start_index + 1, cell.end_index - 1]);
      }
    }
    cellIndices.push(rowIndices);
  }
  return cellIndices;
}

export function findElementAtIndex(docData: AnyObj, index: number): AnyObj | null {
  const structure = parseDocumentStructure(docData);
  for (const element of structure.body) {
    if (element.start_index <= index && index < element.end_index) {
      const copy = { ...element };
      if (element.type === 'table' && element.cells) {
        for (const row of element.cells) {
          for (const cell of row) {
            if (cell.start_index <= index && index < cell.end_index) {
              copy.containing_cell = {
                row: cell.row,
                column: cell.column,
                cell_start: cell.start_index,
                cell_end: cell.end_index,
              };
              break;
            }
          }
        }
      }
      return copy;
    }
  }
  return null;
}

export function getNextParagraphIndex(docData: AnyObj, afterIndex = 0): number {
  const structure = parseDocumentStructure(docData);
  for (const element of structure.body) {
    if (element.type === 'paragraph' && element.start_index > afterIndex) {
      return element.start_index;
    }
  }
  return structure.total_length > 0 ? structure.total_length - 1 : 1;
}

export function analyzeDocumentComplexity(docData: AnyObj): AnyObj {
  const structure = parseDocumentStructure(docData);
  const stats: AnyObj = {
    total_elements: structure.body.length,
    tables: structure.tables.length,
    paragraphs: structure.body.filter((e: AnyObj) => e.type === 'paragraph').length,
    section_breaks: structure.body.filter((e: AnyObj) => e.type === 'section_break').length,
    total_length: structure.total_length,
    has_headers: Object.keys(structure.headers).length > 0,
    has_footers: Object.keys(structure.footers).length > 0,
  };

  if (structure.tables.length > 0) {
    let totalCells = 0;
    let largest = 0;
    for (const t of structure.tables) {
      const size = t.rows * t.columns;
      totalCells += size;
      if (size > largest) largest = size;
    }
    stats.total_table_cells = totalCells;
    stats.largest_table = largest;
  }
  return stats;
}
