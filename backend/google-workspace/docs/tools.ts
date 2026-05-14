// google-workspace/docs/tools.ts
// Google Docs MCP tools — search, CRUD, formatting, tables, markdown, comments.

import type { docs_v1, drive_v3 } from 'googleapis';
import {
  createInsertTextRequest,
  createDeleteRangeRequest,
  createFormatTextRequest,
  createFindReplaceRequest,
  createInsertTableRequest,
  createInsertPageBreakRequest,
  createInsertImageRequest,
  createBulletListRequest,
  createUpdateParagraphStyleRequest,
  validateOperation,
  buildTextStyle,
} from './helpers.js';
import {
  parseDocumentStructure,
  findTables,
  analyzeDocumentComplexity,
} from './structure.js';
import { extractTableAsData, validateTableData } from './tables.js';
import {
  validateDocumentId,
  validateBatchOperations,
  validateTextFormattingParams,
  validateParagraphStyleParams,
  validateIndexRange,
  validateElementInsertionParams,
  validateHeaderFooterParams,
  validateTextContent,
} from './validation.js';
import {
  convertDocToMarkdown,
  formatCommentsInline,
  formatCommentsAppendix,
  parseDriveComments,
} from './markdown.js';

type Args = Record<string, unknown>;
type Docs = docs_v1.Docs;
type Drive = drive_v3.Drive;

// ============================================================
// Tool Definitions
// ============================================================

export const DOCS_TOOL_DEFINITIONS = [
  {
    name: 'search_docs',
    description: 'Searches for Google Docs by name using Drive API.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query.' },
        page_size: { type: 'number', description: 'Max results (default 10).', default: 10 },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_doc_content',
    description: 'Retrieves text content of a Google Doc. Native Docs use the Docs API; other files (.docx etc.) are downloaded via Drive.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'The document/file ID.' },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'list_docs_in_folder',
    description: 'Lists Google Docs in a Drive folder.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: { type: 'string', description: "Folder ID (default 'root').", default: 'root' },
        page_size: { type: 'number', description: 'Max results (default 100).', default: 100 },
      },
    },
  },
  {
    name: 'create_doc',
    description: 'Creates a new Google Doc and optionally inserts initial content.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Document title.' },
        content: { type: 'string', description: 'Optional initial text content.' },
      },
      required: ['title'],
    },
  },
  {
    name: 'modify_doc_text',
    description: 'Modifies text in a Google Doc - insert/replace text and/or apply formatting.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        start_index: { type: 'number', description: 'Start position.' },
        end_index: { type: 'number', description: 'End position for replacement/formatting.' },
        text: { type: 'string', description: 'New text to insert or replace with.' },
        bold: { type: 'boolean', description: 'Bold.' },
        italic: { type: 'boolean', description: 'Italic.' },
        underline: { type: 'boolean', description: 'Underline.' },
        font_size: { type: 'number', description: 'Font size in points.' },
        font_family: { type: 'string', description: 'Font family name.' },
        text_color: { type: 'string', description: 'Text color #RRGGBB.' },
        background_color: { type: 'string', description: 'Background color #RRGGBB.' },
        link_url: { type: 'string', description: 'Hyperlink URL.' },
      },
      required: ['document_id', 'start_index'],
    },
  },
  {
    name: 'find_and_replace_doc',
    description: 'Finds and replaces text throughout a Google Doc.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        find_text: { type: 'string', description: 'Text to search for.' },
        replace_text: { type: 'string', description: 'Replacement text.' },
        match_case: { type: 'boolean', description: 'Case-sensitive match.', default: false },
      },
      required: ['document_id', 'find_text', 'replace_text'],
    },
  },
  {
    name: 'insert_doc_elements',
    description: 'Inserts structural elements (table, list, page_break) into a Google Doc.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        element_type: { type: 'string', description: "'table', 'list', or 'page_break'." },
        index: { type: 'number', description: 'Insertion position.' },
        rows: { type: 'number', description: 'Table rows.' },
        columns: { type: 'number', description: 'Table columns.' },
        list_type: { type: 'string', description: "'UNORDERED' or 'ORDERED'." },
        text: { type: 'string', description: 'Initial list text.' },
      },
      required: ['document_id', 'element_type', 'index'],
    },
  },
  {
    name: 'insert_doc_image',
    description: 'Inserts an image into a Google Doc from Drive or a public URL.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        image_source: { type: 'string', description: 'Drive file ID or public image URL.' },
        index: { type: 'number', description: 'Insertion position.' },
        width: { type: 'number', description: 'Width in points.' },
        height: { type: 'number', description: 'Height in points.' },
      },
      required: ['document_id', 'image_source', 'index'],
    },
  },
  {
    name: 'update_doc_headers_footers',
    description: 'Updates header or footer content in a Google Doc.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        section_type: { type: 'string', description: "'header' or 'footer'." },
        content: { type: 'string', description: 'Text content for the header/footer.' },
        header_footer_type: { type: 'string', description: "'DEFAULT', 'FIRST_PAGE_ONLY', or 'EVEN_PAGE'.", default: 'DEFAULT' },
      },
      required: ['document_id', 'section_type', 'content'],
    },
  },
  {
    name: 'batch_update_doc',
    description: 'Executes multiple document operations in a single atomic batch update.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        operations: {
          type: 'array',
          description: "List of operations. Each has 'type' + type-specific params.",
          items: { type: 'object' },
        },
      },
      required: ['document_id', 'operations'],
    },
  },
  {
    name: 'inspect_doc_structure',
    description: 'Inspect document structure to find safe insertion points, table positions, and document statistics. ALWAYS call before creating tables.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        detailed: { type: 'boolean', description: 'Return full element-level detail.', default: false },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'create_table_with_data',
    description: 'Creates a table and populates it with data. CALL inspect_doc_structure FIRST to get a safe index.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        table_data: {
          type: 'array',
          description: '2D list of strings: [["H1","H2"],["r1c1","r1c2"]].',
          items: { type: 'array', items: { type: 'string' } },
        },
        index: { type: 'number', description: "Insertion index (from inspect_doc_structure 'total_length')." },
        bold_headers: { type: 'boolean', description: 'Bold the first row.', default: true },
      },
      required: ['document_id', 'table_data', 'index'],
    },
  },
  {
    name: 'debug_table_structure',
    description: 'Returns detailed structure of a table in the document for debugging.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        table_index: { type: 'number', description: '0-based table index.', default: 0 },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'export_doc_to_pdf',
    description: 'Exports a Google Doc to PDF and saves it to Drive.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Google Doc ID.' },
        pdf_filename: { type: 'string', description: 'Name for the PDF.' },
        folder_id: { type: 'string', description: 'Drive folder to save PDF in.' },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'update_paragraph_style',
    description: 'Apply paragraph-level formatting: headings (H1-H6), alignment, spacing, indentation, and list creation.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        start_index: { type: 'number', description: 'Start position (1-based).' },
        end_index: { type: 'number', description: 'End position (exclusive).' },
        heading_level: { type: 'number', description: '0-6 (0=normal, 1-6=heading).' },
        alignment: { type: 'string', description: "'START', 'CENTER', 'END', 'JUSTIFIED'." },
        line_spacing: { type: 'number', description: 'Spacing multiplier (1.0=single, 2.0=double).' },
        indent_first_line: { type: 'number', description: 'First-line indent in pt.' },
        indent_start: { type: 'number', description: 'Left indent in pt.' },
        indent_end: { type: 'number', description: 'Right indent in pt.' },
        space_above: { type: 'number', description: 'Space above in pt.' },
        space_below: { type: 'number', description: 'Space below in pt.' },
        list_type: { type: 'string', description: "'UNORDERED' or 'ORDERED'." },
        list_nesting_level: { type: 'number', description: 'List nesting 0-8.' },
      },
      required: ['document_id', 'start_index', 'end_index'],
    },
  },
  {
    name: 'get_doc_as_markdown',
    description: 'Reads a Google Doc and returns it as clean Markdown with optional comments.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID (or full URL).' },
        include_comments: { type: 'boolean', description: 'Include comments (default true).', default: true },
        comment_mode: { type: 'string', description: "'inline', 'appendix', or 'none'.", default: 'inline' },
        include_resolved: { type: 'boolean', description: 'Include resolved comments.', default: false },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'read_doc_comments',
    description: 'Reads all comments (and replies) on a Google Doc.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        include_resolved: { type: 'boolean', description: 'Include resolved comments.', default: false },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'create_doc_comment',
    description: 'Creates a new comment on a Google Doc, optionally anchored to specific text.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        content: { type: 'string', description: 'Comment text.' },
        anchor_text: { type: 'string', description: 'Text to anchor the comment to.' },
      },
      required: ['document_id', 'content'],
    },
  },
  {
    name: 'reply_to_doc_comment',
    description: 'Replies to an existing comment on a Google Doc.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        comment_id: { type: 'string', description: 'ID of the comment to reply to.' },
        content: { type: 'string', description: 'Reply text.' },
      },
      required: ['document_id', 'comment_id', 'content'],
    },
  },
  {
    name: 'resolve_doc_comment',
    description: 'Resolves (closes) a comment on a Google Doc.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID.' },
        comment_id: { type: 'string', description: 'ID of the comment to resolve.' },
      },
      required: ['document_id', 'comment_id'],
    },
  },
];

// ============================================================
// Handlers
// ============================================================

async function searchDocs(drive: Drive, args: Args): Promise<string> {
  const query = String(args.query ?? '');
  const pageSize = Number(args.page_size ?? 10);
  const escaped = query.replace(/'/g, "\\'");

  const res = await drive.files.list({
    q: `name contains '${escaped}' and mimeType='application/vnd.google-apps.document' and trashed=false`,
    pageSize,
    fields: 'files(id, name, createdTime, modifiedTime, webViewLink)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const files = res.data.files ?? [];
  if (!files.length) return `No Google Docs found matching '${query}'.`;

  const out = [`Found ${files.length} Google Docs matching '${query}':`];
  for (const f of files) {
    out.push(`- ${f.name} (ID: ${f.id}) Modified: ${f.modifiedTime} Link: ${f.webViewLink}`);
  }
  return out.join('\n');
}

async function getDocContent(docs: Docs, drive: Drive, args: Args): Promise<string> {
  const documentId = String(args.document_id);

  const meta = await drive.files.get({
    fileId: documentId,
    fields: 'id, name, mimeType, webViewLink',
    supportsAllDrives: true,
  });
  const mimeType = meta.data.mimeType ?? '';
  const fileName = meta.data.name ?? 'Unknown File';
  const webViewLink = meta.data.webViewLink ?? '#';

  let bodyText = '';

  if (mimeType === 'application/vnd.google-apps.document') {
    const docData = await docs.documents.get({ documentId });
    const doc = docData.data as Record<string, any>;

    function extractText(elements: any[], depth = 0): string {
      if (depth > 5) return '';
      const lines: string[] = [];
      for (const element of elements) {
        if (element.paragraph) {
          let line = '';
          for (const pe of element.paragraph.elements ?? []) {
            if (pe.textRun?.content) line += pe.textRun.content;
          }
          if (line.trim()) lines.push(line);
        } else if (element.table) {
          for (const row of element.table.tableRows ?? []) {
            for (const cell of row.tableCells ?? []) {
              const cellText = extractText(cell.content ?? [], depth + 1);
              if (cellText.trim()) lines.push(cellText);
            }
          }
        }
      }
      return lines.join('');
    }

    const bodyElements = doc.body?.content ?? [];
    bodyText = extractText(bodyElements);

    // Process tabs if present
    const tabs: any[] = doc.tabs ?? [];
    for (const tab of tabs) {
      if (tab.documentTab) {
        const props = tab.tabProperties ?? {};
        const tabTitle = props.title ?? 'Untitled Tab';
        const tabBody = tab.documentTab?.body?.content ?? [];
        const tabText = extractText(tabBody);
        if (tabText.trim()) {
          bodyText += `\n--- TAB: ${tabTitle} ---\n${tabText}`;
        }
      }
    }
  } else {
    // Non-native file — download via Drive
    const res = await drive.files.get(
      { fileId: documentId, alt: 'media', supportsAllDrives: true },
      { responseType: 'arraybuffer' },
    );
    const buf = Buffer.from(res.data as ArrayBuffer);
    try {
      bodyText = buf.toString('utf-8');
    } catch {
      bodyText = `[Binary or unsupported encoding for mimeType '${mimeType}' - ${buf.length} bytes]`;
    }
  }

  const header = `File: "${fileName}" (ID: ${documentId}, Type: ${mimeType})\nLink: ${webViewLink}\n\n--- CONTENT ---\n`;
  return header + bodyText;
}

async function listDocsInFolder(drive: Drive, args: Args): Promise<string> {
  const folderId = String(args.folder_id ?? 'root');
  const pageSize = Number(args.page_size ?? 100);

  const res = await drive.files.list({
    q: `'${folderId}' in parents and mimeType='application/vnd.google-apps.document' and trashed=false`,
    pageSize,
    fields: 'files(id, name, modifiedTime, webViewLink)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const items = res.data.files ?? [];
  if (!items.length) return `No Google Docs found in folder '${folderId}'.`;

  const out = [`Found ${items.length} Docs in folder '${folderId}':`];
  for (const f of items) {
    out.push(`- ${f.name} (ID: ${f.id}) Modified: ${f.modifiedTime} Link: ${f.webViewLink}`);
  }
  return out.join('\n');
}

async function createDoc(docs: Docs, args: Args): Promise<string> {
  const title = String(args.title);
  const content = args.content ? String(args.content) : '';

  const docRes = await docs.documents.create({ requestBody: { title } });
  const docId = docRes.data.documentId!;

  if (content) {
    await docs.documents.batchUpdate({
      documentId: docId,
      requestBody: { requests: [{ insertText: { location: { index: 1 }, text: content } }] },
    });
  }

  const link = `https://docs.google.com/document/d/${docId}/edit`;
  return `Created Google Doc '${title}' (ID: ${docId}). Link: ${link}`;
}

async function modifyDocText(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const startIndex = Number(args.start_index);
  const endIndex = args.end_index != null ? Number(args.end_index) : undefined;
  const text = args.text != null ? String(args.text) : undefined;
  const bold = args.bold as boolean | undefined;
  const italic = args.italic as boolean | undefined;
  const underline = args.underline as boolean | undefined;
  const fontSize = args.font_size != null ? Number(args.font_size) : undefined;
  const fontFamily = args.font_family as string | undefined;
  const textColor = args.text_color as string | undefined;
  const backgroundColor = args.background_color as string | undefined;
  const linkUrl = args.link_url as string | undefined;

  const formattingParams = [bold, italic, underline, fontSize, fontFamily, textColor, backgroundColor, linkUrl];
  if (text == null && !formattingParams.some((p) => p != null)) {
    return "Error: Must provide either 'text' or formatting parameters.";
  }

  if (formattingParams.some((p) => p != null) && endIndex == null) {
    return "Error: 'end_index' is required when applying formatting.";
  }

  if (formattingParams.some((p) => p != null)) {
    const [fmtValid, fmtErr] = validateTextFormattingParams({ bold, italic, underline, fontSize, fontFamily, textColor, backgroundColor, linkUrl });
    if (!fmtValid) return `Error: ${fmtErr}`;
  }

  const requests: Record<string, unknown>[] = [];
  const operations: string[] = [];

  // Text insertion/replacement
  if (text != null) {
    if (endIndex != null && endIndex > startIndex) {
      if (startIndex === 0) {
        requests.push(createInsertTextRequest(1, text));
        requests.push(createDeleteRangeRequest(1 + text.length, endIndex + text.length));
      } else {
        requests.push(createDeleteRangeRequest(startIndex, endIndex));
        requests.push(createInsertTextRequest(startIndex, text));
      }
      operations.push(`Replaced text from index ${startIndex} to ${endIndex}`);
    } else {
      const actual = startIndex === 0 ? 1 : startIndex;
      requests.push(createInsertTextRequest(actual, text));
      operations.push(`Inserted text at index ${startIndex}`);
    }
  }

  // Formatting
  if (formattingParams.some((p) => p != null)) {
    let fmtStart = startIndex;
    let fmtEnd = endIndex!;

    if (text != null) {
      if (endIndex != null && endIndex > startIndex) {
        fmtEnd = startIndex + text.length;
      } else {
        const actual = startIndex === 0 ? 1 : startIndex;
        fmtStart = actual;
        fmtEnd = actual + text.length;
      }
    }
    if (fmtStart === 0) fmtStart = 1;
    if (fmtEnd <= fmtStart) fmtEnd = fmtStart + 1;

    const fmtReq = createFormatTextRequest(fmtStart, fmtEnd, bold, italic, underline, fontSize, fontFamily, textColor, backgroundColor, linkUrl);
    if (fmtReq) requests.push(fmtReq);
    operations.push(`Applied formatting to range ${fmtStart}-${fmtEnd}`);
  }

  await docs.documents.batchUpdate({
    documentId,
    requestBody: { requests: requests as any },
  });

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  const textInfo = text ? ` Text length: ${text.length} characters.` : '';
  return `${operations.join('; ')} in document ${documentId}.${textInfo} Link: ${link}`;
}

async function findAndReplaceDoc(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const findText = String(args.find_text);
  const replaceText = String(args.replace_text);
  const matchCase = Boolean(args.match_case ?? false);

  const res = await docs.documents.batchUpdate({
    documentId,
    requestBody: { requests: [createFindReplaceRequest(findText, replaceText, matchCase) as any] },
  });

  let replacements = 0;
  const replies = (res.data as any).replies ?? [];
  if (replies.length > 0 && replies[0].replaceAllText) {
    replacements = replies[0].replaceAllText.occurrencesChanged ?? 0;
  }

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Replaced ${replacements} occurrence(s) of '${findText}' with '${replaceText}' in document ${documentId}. Link: ${link}`;
}

async function insertDocElements(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const elementType = String(args.element_type);
  let index = Number(args.index);
  if (index === 0) index = 1;

  const [elemValid, elemErr] = validateElementInsertionParams(elementType, index, {
    rows: args.rows != null ? Number(args.rows) : undefined,
    columns: args.columns != null ? Number(args.columns) : undefined,
    listType: args.list_type as string | undefined,
  });
  if (!elemValid) return `Error: ${elemErr}`;

  const requests: Record<string, unknown>[] = [];
  let description = '';

  if (elementType === 'table') {
    const rows = Number(args.rows ?? 0);
    const columns = Number(args.columns ?? 0);
    if (!rows || !columns) return "Error: 'rows' and 'columns' are required for table insertion.";
    requests.push(createInsertTableRequest(index, rows, columns));
    description = `table (${rows}x${columns})`;
  } else if (elementType === 'list') {
    const listType = String(args.list_type ?? '');
    if (!listType) return "Error: 'list_type' is required for list insertion.";
    const text = String(args.text ?? 'List item');
    requests.push(createInsertTextRequest(index, text + '\n'));
    requests.push(...createBulletListRequest(index, index + text.length, listType));
    description = `${listType.toLowerCase()} list`;
  } else if (elementType === 'page_break') {
    requests.push(createInsertPageBreakRequest(index));
    description = 'page break';
  } else {
    return `Error: Unsupported element type '${elementType}'. Supported: 'table', 'list', 'page_break'.`;
  }

  await docs.documents.batchUpdate({
    documentId,
    requestBody: { requests: requests as any },
  });

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Inserted ${description} at index ${index} in document ${documentId}. Link: ${link}`;
}

async function insertDocImage(docs: Docs, drive: Drive, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const imageSource = String(args.image_source);
  let index = Number(args.index);
  if (index === 0) index = 1;
  const width = args.width ? Number(args.width) : undefined;
  const height = args.height ? Number(args.height) : undefined;

  const isDriveFile = !imageSource.startsWith('http://') && !imageSource.startsWith('https://');
  let imageUri: string;
  let sourceDesc: string;

  if (isDriveFile) {
    const fileMeta = await drive.files.get({
      fileId: imageSource,
      fields: 'id, name, mimeType',
      supportsAllDrives: true,
    });
    const mime = fileMeta.data.mimeType ?? '';
    if (!mime.startsWith('image/')) return `Error: File ${imageSource} is not an image (MIME type: ${mime}).`;
    imageUri = `https://drive.google.com/uc?id=${imageSource}`;
    sourceDesc = `Drive file ${fileMeta.data.name ?? imageSource}`;
  } else {
    imageUri = imageSource;
    sourceDesc = 'URL image';
  }

  await docs.documents.batchUpdate({
    documentId,
    requestBody: { requests: [createInsertImageRequest(index, imageUri, width, height) as any] },
  });

  const sizeInfo = width || height ? ` (size: ${width ?? 'auto'}x${height ?? 'auto'} points)` : '';
  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Inserted ${sourceDesc}${sizeInfo} at index ${index} in document ${documentId}. Link: ${link}`;
}

async function updateDocHeadersFooters(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const sectionType = String(args.section_type);
  const content = String(args.content);
  const headerFooterType = String(args.header_footer_type ?? 'DEFAULT');

  const [hfValid, hfErr] = validateHeaderFooterParams(sectionType, headerFooterType);
  if (!hfValid) return `Error: ${hfErr}`;

  const doc = (await docs.documents.get({ documentId })).data as any;
  const sections: Record<string, any> = sectionType === 'header' ? (doc.headers ?? {}) : (doc.footers ?? {});

  // Find the target section — match by type, then pattern, then fallback
  let targetSection: any = null;

  // 1. Try exact type match
  for (const [, sectionData] of Object.entries(sections)) {
    if ((sectionData as any).type === headerFooterType) { targetSection = sectionData; break; }
  }

  // 2. Try pattern match on section ID
  if (!targetSection) {
    const patterns: Record<string, string[]> = {
      DEFAULT: ['default', 'kix'],
      FIRST_PAGE: ['first', 'firstpage'],
      EVEN_PAGE: ['even', 'evenpage'],
      FIRST_PAGE_ONLY: ['first', 'firstpage'],
    };
    const targetPatterns = patterns[headerFooterType] ?? [];
    for (const pattern of targetPatterns) {
      for (const [sectionId, sectionData] of Object.entries(sections)) {
        if (sectionId.toLowerCase().includes(pattern)) { targetSection = sectionData; break; }
      }
      if (targetSection) break;
    }
  }

  // 3. Fallback to first available
  if (!targetSection) {
    for (const [, sectionData] of Object.entries(sections)) { targetSection = sectionData; break; }
  }

  if (!targetSection) {
    return `Error: No ${sectionType} found in document. Please create a ${sectionType} first in Google Docs.`;
  }

  const contentElements = targetSection.content ?? [];
  let firstPara: any = null;
  for (const element of contentElements) {
    if (element.paragraph) { firstPara = element; break; }
  }

  if (!firstPara) return `Error: Could not find content structure in ${sectionType} to update`;

  const startIdx = firstPara.startIndex ?? 0;
  const endIdx = firstPara.endIndex ?? 0;
  const requests: any[] = [];

  if (endIdx > startIdx) {
    requests.push({ deleteContentRange: { range: { startIndex: startIdx, endIndex: endIdx - 1 } } });
  }
  requests.push({ insertText: { location: { index: startIdx }, text: content } });

  await docs.documents.batchUpdate({
    documentId,
    requestBody: { requests },
  });

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Updated ${sectionType} content in document ${documentId}. Link: ${link}`;
}

async function batchUpdateDoc(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const operations = args.operations as Record<string, unknown>[];
  if (!operations?.length) return 'Error: No operations provided.';

  const [batchValid, batchErr] = validateBatchOperations(operations);
  if (!batchValid) return `Error: ${batchErr}`;

  const requests: Record<string, unknown>[] = [];
  const descriptions: string[] = [];

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    const [valid, errMsg] = validateOperation(op);
    if (!valid) return `Error: Operation ${i + 1}: ${errMsg}`;

    const opType = op.type as string;

    if (opType === 'insert_text') {
      requests.push(createInsertTextRequest(op.index as number, op.text as string));
      descriptions.push(`insert text at ${op.index}`);
    } else if (opType === 'delete_text') {
      requests.push(createDeleteRangeRequest(op.start_index as number, op.end_index as number));
      descriptions.push(`delete text ${op.start_index}-${op.end_index}`);
    } else if (opType === 'replace_text') {
      requests.push(createDeleteRangeRequest(op.start_index as number, op.end_index as number));
      requests.push(createInsertTextRequest(op.start_index as number, op.text as string));
      descriptions.push(`replace text ${op.start_index}-${op.end_index}`);
    } else if (opType === 'format_text') {
      const req = createFormatTextRequest(
        op.start_index as number, op.end_index as number,
        op.bold as boolean | undefined, op.italic as boolean | undefined, op.underline as boolean | undefined,
        op.font_size as number | undefined, op.font_family as string | undefined,
        op.text_color as string | undefined, op.background_color as string | undefined, op.link_url as string | undefined,
      );
      if (req) requests.push(req);
      descriptions.push(`format text ${op.start_index}-${op.end_index}`);
    } else if (opType === 'update_paragraph_style') {
      const req = createUpdateParagraphStyleRequest(
        op.start_index as number, op.end_index as number,
        op.heading_level as number | undefined, op.alignment as string | undefined,
        op.line_spacing as number | undefined, op.indent_first_line as number | undefined,
        op.indent_start as number | undefined, op.indent_end as number | undefined,
        op.space_above as number | undefined, op.space_below as number | undefined,
      );
      if (req) requests.push(req);
      descriptions.push(`paragraph style ${op.start_index}-${op.end_index}`);
    } else if (opType === 'insert_table') {
      requests.push(createInsertTableRequest(op.index as number, op.rows as number, op.columns as number));
      descriptions.push(`insert ${op.rows}x${op.columns} table at ${op.index}`);
    } else if (opType === 'insert_page_break') {
      requests.push(createInsertPageBreakRequest(op.index as number));
      descriptions.push(`insert page break at ${op.index}`);
    } else if (opType === 'find_replace') {
      requests.push(createFindReplaceRequest(op.find_text as string, op.replace_text as string, Boolean(op.match_case ?? false)));
      descriptions.push(`find/replace '${op.find_text}' → '${op.replace_text}'`);
    }
  }

  if (!requests.length) return 'Error: No valid requests could be built from operations';

  const res = await docs.documents.batchUpdate({
    documentId,
    requestBody: { requests: requests as any },
  });

  const repliesCount = ((res.data as any).replies ?? []).length;
  const summary = descriptions.slice(0, 3).join(', ') + (descriptions.length > 3 ? ` and ${descriptions.length - 3} more` : '');
  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Successfully executed ${operations.length} operations (${summary}) on document ${documentId}. API replies: ${repliesCount}. Link: ${link}`;
}

async function inspectDocStructure(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const detailed = Boolean(args.detailed ?? false);

  const docRes = await docs.documents.get({ documentId });
  const doc = docRes.data as any;

  let result: any;

  if (detailed) {
    const structure = parseDocumentStructure(doc);
    result = {
      title: structure.title,
      total_length: structure.total_length,
      statistics: {
        elements: structure.body.length,
        tables: structure.tables.length,
        paragraphs: structure.body.filter((e: any) => e.type === 'paragraph').length,
        has_headers: Object.keys(structure.headers).length > 0,
        has_footers: Object.keys(structure.footers).length > 0,
      },
      elements: structure.body.map((element: any) => {
        const summary: any = {
          type: element.type,
          start_index: element.start_index,
          end_index: element.end_index,
        };
        if (element.type === 'table') {
          summary.rows = element.rows;
          summary.columns = element.columns;
        } else if (element.type === 'paragraph') {
          summary.text_preview = (element.text ?? '').slice(0, 100);
        }
        return summary;
      }),
    };

    if (structure.tables.length > 0) {
      result.tables = structure.tables.map((table: any, i: number) => {
        const tableData = extractTableAsData(table);
        return {
          index: i,
          position: { start: table.start_index, end: table.end_index },
          dimensions: { rows: table.rows, columns: table.columns },
          preview: tableData.slice(0, 3),
        };
      });
    }
  } else {
    result = analyzeDocumentComplexity(doc);
    const tables = findTables(doc);
    if (tables.length > 0) {
      result.table_details = tables.map((t: any, i: number) => ({
        index: i,
        rows: t.rows,
        columns: t.columns,
        start_index: t.start_index,
        end_index: t.end_index,
      }));
    }
  }

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Document structure analysis for ${documentId}:\n\n${JSON.stringify(result, null, 2)}\n\nLink: ${link}`;
}

async function createTableWithData(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const tableData = args.table_data as string[][];
  let index = Number(args.index);
  const boldHeaders = args.bold_headers !== false;

  const [valid, errMsg] = validateTableData(tableData);
  if (!valid) return `ERROR: ${errMsg}`;

  const rows = tableData.length;
  const cols = tableData[0].length;

  // Step 1: Create empty table
  try {
    await docs.documents.batchUpdate({
      documentId,
      requestBody: { requests: [createInsertTableRequest(index, rows, cols) as any] },
    });
  } catch (err: any) {
    // Retry with index-1 if boundary issue
    if (err.message?.includes('must be less than the end index')) {
      index -= 1;
      await docs.documents.batchUpdate({
        documentId,
        requestBody: { requests: [createInsertTableRequest(index, rows, cols) as any] },
      });
    } else {
      return `ERROR: Table creation failed: ${err.message}`;
    }
  }

  // Step 2: Populate cells one by one, refreshing structure each time
  let populationCount = 0;
  for (let rowIdx = 0; rowIdx < tableData.length; rowIdx++) {
    for (let colIdx = 0; colIdx < tableData[rowIdx].length; colIdx++) {
      const cellText = tableData[rowIdx][colIdx];
      if (!cellText) continue;

      try {
        // Refresh document structure to get current cell indices
        const freshDoc = (await docs.documents.get({ documentId })).data as any;
        const tables = findTables(freshDoc);
        if (!tables.length) continue;

        const table = tables[tables.length - 1]; // Last table = newly created
        const cells = table.cells ?? [];
        if (rowIdx >= cells.length || colIdx >= cells[rowIdx].length) continue;

        const cell = cells[rowIdx][colIdx];
        const insertionIndex = cell.insertion_index;
        if (!insertionIndex) continue;

        const cellRequests: any[] = [
          { insertText: { location: { index: insertionIndex }, text: cellText } },
        ];

        if (boldHeaders && rowIdx === 0) {
          cellRequests.push({
            updateTextStyle: {
              range: { startIndex: insertionIndex, endIndex: insertionIndex + cellText.length },
              textStyle: { bold: true },
              fields: 'bold',
            },
          });
        }

        await docs.documents.batchUpdate({
          documentId,
          requestBody: { requests: cellRequests },
        });
        populationCount++;
      } catch {
        // Continue on cell population errors
      }
    }
  }

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `SUCCESS: Created ${rows}x${cols} table and populated ${populationCount} cells. Index: ${index}. Link: ${link}`;
}

async function debugTableStructure(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const tableIndex = Number(args.table_index ?? 0);

  const docRes = await docs.documents.get({ documentId });
  const doc = docRes.data as any;
  const tables = findTables(doc);

  if (tableIndex >= tables.length) {
    return `Error: Table index ${tableIndex} not found. Document has ${tables.length} table(s).`;
  }

  const tableInfo = tables[tableIndex];
  const debugInfo: any = {
    table_index: tableIndex,
    dimensions: `${tableInfo.rows}x${tableInfo.columns}`,
    table_range: `[${tableInfo.start_index}-${tableInfo.end_index}]`,
    cells: [],
  };

  for (const row of tableInfo.cells) {
    const rowInfo = row.map((cell: any) => ({
      position: `(${cell.row},${cell.column})`,
      range: `[${cell.start_index}-${cell.end_index}]`,
      insertion_index: cell.insertion_index ?? 'N/A',
      current_content: JSON.stringify(cell.content ?? ''),
      content_elements_count: (cell.content_elements ?? []).length,
    }));
    debugInfo.cells.push(rowInfo);
  }

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Table structure debug for table ${tableIndex}:\n\n${JSON.stringify(debugInfo, null, 2)}\n\nLink: ${link}`;
}

async function exportDocToPdf(drive: Drive, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const folderIdArg = args.folder_id as string | undefined;

  const meta = await drive.files.get({
    fileId: documentId,
    fields: 'id, name, mimeType, webViewLink',
    supportsAllDrives: true,
  });

  const mimeType = meta.data.mimeType ?? '';
  const originalName = meta.data.name ?? 'Unknown Document';
  const webViewLink = meta.data.webViewLink ?? '#';

  if (mimeType !== 'application/vnd.google-apps.document') {
    return `Error: File '${originalName}' is not a Google Doc (MIME type: ${mimeType}).`;
  }

  // Export as PDF
  const pdfRes = await drive.files.export(
    { fileId: documentId, mimeType: 'application/pdf' },
    { responseType: 'arraybuffer' },
  );
  const pdfBuffer = Buffer.from(pdfRes.data as ArrayBuffer);

  let pdfFilename = args.pdf_filename ? String(args.pdf_filename) : `${originalName}_PDF.pdf`;
  if (!pdfFilename.endsWith('.pdf')) pdfFilename += '.pdf';

  // Upload PDF to Drive
  const { Readable } = await import('stream');
  const fileMetadata: any = { name: pdfFilename, mimeType: 'application/pdf' };
  if (folderIdArg) fileMetadata.parents = [folderIdArg];

  const uploaded = await drive.files.create({
    requestBody: fileMetadata,
    media: { mimeType: 'application/pdf', body: Readable.from(pdfBuffer) },
    fields: 'id, name, webViewLink, parents',
    supportsAllDrives: true,
  });

  const pdfId = uploaded.data.id;
  const pdfLink = uploaded.data.webViewLink ?? '#';
  return `Successfully exported '${originalName}' to PDF '${pdfFilename}' (ID: ${pdfId}, ${pdfBuffer.length.toLocaleString()} bytes). PDF: ${pdfLink} | Original: ${webViewLink}`;
}

async function updateParagraphStyleHandler(docs: Docs, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const startIndex = Number(args.start_index);
  const endIndex = Number(args.end_index);

  if (startIndex < 1) return 'Error: start_index must be >= 1';
  if (endIndex <= startIndex) return 'Error: end_index must be greater than start_index';

  const headingLevel = args.heading_level != null ? Number(args.heading_level) : undefined;
  const alignment = args.alignment as string | undefined;
  const lineSpacing = args.line_spacing != null ? Number(args.line_spacing) : undefined;
  const indentFirstLine = args.indent_first_line != null ? Number(args.indent_first_line) : undefined;
  const indentStart = args.indent_start != null ? Number(args.indent_start) : undefined;
  const indentEnd = args.indent_end != null ? Number(args.indent_end) : undefined;
  const spaceAbove = args.space_above != null ? Number(args.space_above) : undefined;
  const spaceBelow = args.space_below != null ? Number(args.space_below) : undefined;
  const listType = args.list_type as string | undefined;
  const listNestingLevel = args.list_nesting_level != null ? Number(args.list_nesting_level) : undefined;

  // Validate list params
  let normalizedListType: string | undefined;
  if (listType != null) {
    normalizedListType = String(listType).toUpperCase();
    if (normalizedListType !== 'UNORDERED' && normalizedListType !== 'ORDERED') {
      return "Error: list_type must be 'UNORDERED' or 'ORDERED'";
    }
  }
  if (listNestingLevel != null && normalizedListType == null) {
    return 'Error: list_nesting_level requires list_type parameter';
  }

  // Build paragraph style
  const paragraphStyle: any = {};
  const fields: string[] = [];

  if (headingLevel != null) {
    if (headingLevel < 0 || headingLevel > 6) return 'Error: heading_level must be between 0 and 6';
    paragraphStyle.namedStyleType = headingLevel === 0 ? 'NORMAL_TEXT' : `HEADING_${headingLevel}`;
    fields.push('namedStyleType');
  }
  if (alignment != null) {
    const valid = ['START', 'CENTER', 'END', 'JUSTIFIED'];
    const upper = alignment.toUpperCase();
    if (!valid.includes(upper)) return `Error: Invalid alignment '${alignment}'. Must be one of: ${valid.join(', ')}`;
    paragraphStyle.alignment = upper;
    fields.push('alignment');
  }
  if (lineSpacing != null) {
    if (lineSpacing <= 0) return 'Error: line_spacing must be positive';
    paragraphStyle.lineSpacing = lineSpacing * 100;
    fields.push('lineSpacing');
  }
  if (indentFirstLine != null) {
    paragraphStyle.indentFirstLine = { magnitude: indentFirstLine, unit: 'PT' };
    fields.push('indentFirstLine');
  }
  if (indentStart != null) {
    paragraphStyle.indentStart = { magnitude: indentStart, unit: 'PT' };
    fields.push('indentStart');
  }
  if (indentEnd != null) {
    paragraphStyle.indentEnd = { magnitude: indentEnd, unit: 'PT' };
    fields.push('indentEnd');
  }
  if (spaceAbove != null) {
    paragraphStyle.spaceAbove = { magnitude: spaceAbove, unit: 'PT' };
    fields.push('spaceAbove');
  }
  if (spaceBelow != null) {
    paragraphStyle.spaceBelow = { magnitude: spaceBelow, unit: 'PT' };
    fields.push('spaceBelow');
  }

  const requests: any[] = [];

  if (Object.keys(paragraphStyle).length > 0) {
    requests.push({
      updateParagraphStyle: {
        range: { startIndex, endIndex },
        paragraphStyle,
        fields: fields.join(','),
      },
    });
  }

  if (normalizedListType) {
    const nesting = listNestingLevel ?? 0;
    let paragraphStartIndices: number[] | undefined;
    if (nesting > 0) {
      // Fetch paragraph starts in range
      const docData = (await docs.documents.get({
        documentId,
        fields: 'body/content(startIndex,endIndex,paragraph)',
      })).data as any;
      paragraphStartIndices = [];
      for (const element of docData.body?.content ?? []) {
        if (!element.paragraph) continue;
        const pStart = element.startIndex;
        const pEnd = element.endIndex;
        if (typeof pStart === 'number' && typeof pEnd === 'number' && pEnd > startIndex && pStart < endIndex) {
          paragraphStartIndices.push(pStart);
        }
      }
      if (!paragraphStartIndices.length) paragraphStartIndices = [startIndex];
    }
    requests.push(...createBulletListRequest(startIndex, endIndex, normalizedListType, nesting, paragraphStartIndices));
  }

  if (!requests.length) return `No paragraph style changes or list creation specified for document ${documentId}`;

  await docs.documents.batchUpdate({
    documentId,
    requestBody: { requests },
  });

  const summaryParts: string[] = [];
  if (paragraphStyle.namedStyleType) summaryParts.push(paragraphStyle.namedStyleType);
  const formatFields = fields.filter((f) => f !== 'namedStyleType');
  if (formatFields.length) summaryParts.push(formatFields.join(', '));
  if (normalizedListType) {
    let desc = `${normalizedListType.toLowerCase()} list`;
    if (listNestingLevel && listNestingLevel > 0) desc += ` (level ${listNestingLevel})`;
    summaryParts.push(desc);
  }

  const link = `https://docs.google.com/document/d/${documentId}/edit`;
  return `Applied paragraph formatting (${summaryParts.join(', ')}) to range ${startIndex}-${endIndex} in document ${documentId}. Link: ${link}`;
}

async function getDocAsMarkdown(docs: Docs, drive: Drive, args: Args): Promise<string> {
  let documentId = String(args.document_id);
  const includeComments = args.include_comments !== false;
  const commentMode = String(args.comment_mode ?? 'inline');
  const includeResolved = Boolean(args.include_resolved ?? false);

  // Extract doc ID from URL if needed
  const urlMatch = documentId.match(/\/d\/([\w-]+)/);
  if (urlMatch) documentId = urlMatch[1];

  if (!['inline', 'appendix', 'none'].includes(commentMode)) {
    return `Error: comment_mode must be one of 'inline', 'appendix', 'none', got '${commentMode}'`;
  }

  const docRes = await docs.documents.get({ documentId });
  let markdown = convertDocToMarkdown(docRes.data as any);

  if (!includeComments || commentMode === 'none') return markdown;

  // Fetch comments via Drive API
  const allComments: any[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.comments.list({
      fileId: documentId,
      fields: 'comments(id,content,author,createdTime,modifiedTime,resolved,quotedFileContent,replies(id,content,author,createdTime,modifiedTime)),nextPageToken',
      includeDeleted: false,
      pageToken,
    });
    allComments.push(...(res.data.comments ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  const comments = parseDriveComments({ comments: allComments }, includeResolved);
  if (!comments.length) return markdown;

  if (commentMode === 'inline') return formatCommentsInline(markdown, comments);
  const appendix = formatCommentsAppendix(comments);
  return markdown.replace(/\n+$/, '') + '\n\n' + appendix;
}

async function readDocComments(drive: Drive, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const includeResolved = Boolean(args.include_resolved ?? false);

  const allComments: any[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.comments.list({
      fileId: documentId,
      fields: 'comments(id,content,author,createdTime,modifiedTime,resolved,quotedFileContent,replies(id,content,author,createdTime,modifiedTime)),nextPageToken',
      includeDeleted: false,
      pageToken,
    });
    allComments.push(...(res.data.comments ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  const comments = parseDriveComments({ comments: allComments }, includeResolved);
  if (!comments.length) return `No comments found on document ${documentId}.`;

  const out = [`Found ${comments.length} comment(s) on document ${documentId}:`];
  for (const c of comments) {
    const resolved = c.resolved ? ' [RESOLVED]' : '';
    const anchor = c.anchor_text ? ` (on: "${c.anchor_text}")` : '';
    out.push(`\n- **${c.author}**: ${c.content}${anchor}${resolved}`);
    for (const r of c.replies ?? []) {
      out.push(`  - **${r.author}**: ${r.content}`);
    }
  }
  return out.join('\n');
}

async function createDocComment(drive: Drive, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const content = String(args.content);
  const anchorText = args.anchor_text as string | undefined;

  const body: any = { content };
  if (anchorText) {
    body.quotedFileContent = { mimeType: 'text/html', value: anchorText };
  }

  const res = await drive.comments.create({
    fileId: documentId,
    fields: 'id,content,author,createdTime',
    requestBody: body,
  });

  return `Created comment (ID: ${res.data.id}) on document ${documentId}: "${content}"`;
}

async function replyToDocComment(drive: Drive, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const commentId = String(args.comment_id);
  const content = String(args.content);

  const res = await drive.replies.create({
    fileId: documentId,
    commentId,
    fields: 'id,content,author,createdTime',
    requestBody: { content },
  });

  return `Created reply (ID: ${res.data.id}) to comment ${commentId} on document ${documentId}: "${content}"`;
}

async function resolveDocComment(drive: Drive, args: Args): Promise<string> {
  const documentId = String(args.document_id);
  const commentId = String(args.comment_id);

  // Resolve by adding a reply and marking resolved
  await drive.comments.update({
    fileId: documentId,
    commentId,
    requestBody: { resolved: true },
    fields: 'id,resolved',
  } as any);

  return `Resolved comment ${commentId} on document ${documentId}.`;
}

// ============================================================
// Handler Map & Export
// ============================================================

const DOCS_TOOL_NAMES = new Set(DOCS_TOOL_DEFINITIONS.map((t) => t.name));

// Tools that need both docs + drive
const NEEDS_BOTH = new Set([
  'get_doc_content',
  'insert_doc_image',
  'get_doc_as_markdown',
]);

// Tools that only need drive
const DRIVE_ONLY = new Set([
  'search_docs',
  'list_docs_in_folder',
  'export_doc_to_pdf',
  'read_doc_comments',
  'create_doc_comment',
  'reply_to_doc_comment',
  'resolve_doc_comment',
]);

export async function handleDocsToolCall(
  name: string,
  args: Args,
  docs: Docs,
  drive: Drive,
): Promise<string> {
  switch (name) {
    case 'search_docs': return searchDocs(drive, args);
    case 'get_doc_content': return getDocContent(docs, drive, args);
    case 'list_docs_in_folder': return listDocsInFolder(drive, args);
    case 'create_doc': return createDoc(docs, args);
    case 'modify_doc_text': return modifyDocText(docs, args);
    case 'find_and_replace_doc': return findAndReplaceDoc(docs, args);
    case 'insert_doc_elements': return insertDocElements(docs, args);
    case 'insert_doc_image': return insertDocImage(docs, drive, args);
    case 'update_doc_headers_footers': return updateDocHeadersFooters(docs, args);
    case 'batch_update_doc': return batchUpdateDoc(docs, args);
    case 'inspect_doc_structure': return inspectDocStructure(docs, args);
    case 'create_table_with_data': return createTableWithData(docs, args);
    case 'debug_table_structure': return debugTableStructure(docs, args);
    case 'export_doc_to_pdf': return exportDocToPdf(drive, args);
    case 'update_paragraph_style': return updateParagraphStyleHandler(docs, args);
    case 'get_doc_as_markdown': return getDocAsMarkdown(docs, drive, args);
    case 'read_doc_comments': return readDocComments(drive, args);
    case 'create_doc_comment': return createDocComment(drive, args);
    case 'reply_to_doc_comment': return replyToDocComment(drive, args);
    case 'resolve_doc_comment': return resolveDocComment(drive, args);
    default: throw new Error(`Unknown docs tool: ${name}`);
  }
}

export { DOCS_TOOL_NAMES };
