// google-workspace/docs/markdown.ts
// Google Docs → Markdown converter.

type AnyObj = Record<string, any>;

const MONO_FONTS = new Set(['Courier New', 'Consolas', 'Roboto Mono', 'Source Code Pro']);

const HEADING_MAP: Record<string, string> = {
  TITLE: '#',
  SUBTITLE: '##',
  HEADING_1: '#',
  HEADING_2: '##',
  HEADING_3: '###',
  HEADING_4: '####',
  HEADING_5: '#####',
  HEADING_6: '######',
};

function applyTextStyle(text: string, style: AnyObj): string {
  const link = style.link ?? {};
  const url: string | undefined = link.url;
  const fontFamily: string = style.weightedFontFamily?.fontFamily ?? '';

  if (MONO_FONTS.has(fontFamily)) return `\`${text}\``;

  const bold = style.bold ?? false;
  const italic = style.italic ?? false;
  const strikethrough = style.strikethrough ?? false;

  if (bold && italic) text = `***${text}***`;
  else if (bold) text = `**${text}**`;
  else if (italic) text = `*${text}*`;

  if (strikethrough) text = `~~${text}~~`;
  if (url) text = `[${text}](${url})`;

  return text;
}

function convertTextRun(textRun: AnyObj): string {
  const content: string = textRun.content ?? '';
  const style: AnyObj = textRun.textStyle ?? {};
  const text = content.replace(/\n$/, '');
  if (!text) return '';
  return applyTextStyle(text, style);
}

function convertParagraphText(para: AnyObj): string {
  const parts: string[] = [];
  for (const elem of para.elements ?? []) {
    if (elem.textRun) parts.push(convertTextRun(elem.textRun));
  }
  return parts.join('').trim();
}

function isOrderedList(listsMeta: AnyObj, listId: string, nesting: number): boolean {
  const listInfo = listsMeta[listId] ?? {};
  const nestingLevels: AnyObj[] = listInfo.listProperties?.nestingLevels ?? [];
  if (nesting < nestingLevels.length) {
    const glyph: string = nestingLevels[nesting].glyphType ?? '';
    return glyph !== '' && glyph !== 'GLYPH_TYPE_UNSPECIFIED';
  }
  return false;
}

function extractCellText(cell: AnyObj): string {
  const parts: string[] = [];
  for (const contentElem of cell.content ?? []) {
    if (contentElem.paragraph) {
      const text = convertParagraphText(contentElem.paragraph);
      if (text.trim()) parts.push(text.trim());
    }
  }
  return parts.join(' ').replace(/\|/g, '\\|');
}

function convertTable(table: AnyObj): string {
  const rows: AnyObj[] = table.tableRows ?? [];
  if (!rows.length) return '';

  const mdRows: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cells: string[] = [];
    for (const cell of rows[i].tableCells ?? []) {
      cells.push(extractCellText(cell));
    }
    mdRows.push('| ' + cells.join(' | ') + ' |');
    if (i === 0) {
      mdRows.push('| ' + cells.map(() => '---').join(' | ') + ' |');
    }
  }
  return mdRows.join('\n');
}

// ── Main converter ──

export function convertDocToMarkdown(doc: AnyObj): string {
  const body = doc.body ?? {};
  const content: AnyObj[] = body.content ?? [];
  const listsMeta: AnyObj = doc.lists ?? {};

  const lines: string[] = [];
  const orderedCounters = new Map<string, number>();
  let prevWasList = false;

  for (const element of content) {
    if (element.paragraph) {
      const para = element.paragraph;
      const text = convertParagraphText(para);

      if (!text.trim()) {
        if (prevWasList) prevWasList = false;
        continue;
      }

      const bullet = para.bullet;
      if (bullet) {
        const listId: string = bullet.listId;
        const nesting: number = bullet.nestingLevel ?? 0;
        const ordered = isOrderedList(listsMeta, listId, nesting);

        if (ordered) {
          const key = `${listId}:${nesting}`;
          const counter = (orderedCounters.get(key) ?? 0) + 1;
          orderedCounters.set(key, counter);
          const indent = '   '.repeat(nesting);
          lines.push(`${indent}${counter}. ${text}`);
        } else {
          const indent = '  '.repeat(nesting);
          lines.push(`${indent}- ${text}`);
        }
        prevWasList = true;
      } else {
        if (prevWasList) {
          orderedCounters.clear();
          lines.push('');
          prevWasList = false;
        }

        const style = para.paragraphStyle ?? {};
        const namedStyle: string = style.namedStyleType ?? 'NORMAL_TEXT';
        const prefix = HEADING_MAP[namedStyle] ?? '';

        if (prefix) {
          lines.push(`${prefix} ${text}`);
          lines.push('');
        } else {
          lines.push(text);
          lines.push('');
        }
      }
    } else if (element.table) {
      if (prevWasList) {
        orderedCounters.clear();
        lines.push('');
        prevWasList = false;
      }
      lines.push(convertTable(element.table));
      lines.push('');
    }
  }

  return lines.join('\n').replace(/\n+$/, '') + '\n';
}

// ── Comment formatting ──

export interface DocComment {
  author: string;
  content: string;
  anchor_text?: string;
  replies?: { author: string; content: string }[];
  resolved?: boolean;
}

function formatFootnote(num: number, comment: DocComment): string {
  const lines = [`[^c${num}]: **${comment.author}**: ${comment.content}`];
  for (const reply of comment.replies ?? []) {
    lines.push(`    - **${reply.author}**: ${reply.content}`);
  }
  return lines.join('\n');
}

export function formatCommentsInline(markdown: string, comments: DocComment[]): string {
  if (!comments.length) return markdown;

  const footnotes: string[] = [];
  const unmatched: DocComment[] = [];

  for (let i = 0; i < comments.length; i++) {
    const ref = `[^c${i + 1}]`;
    const anchor = comments[i].anchor_text ?? '';

    if (anchor && markdown.includes(anchor)) {
      markdown = markdown.replace(anchor, anchor + ref);
      footnotes.push(formatFootnote(i + 1, comments[i]));
    } else {
      unmatched.push(comments[i]);
    }
  }

  if (footnotes.length) {
    markdown = markdown.replace(/\n+$/, '') + '\n\n' + footnotes.join('\n') + '\n';
  }
  if (unmatched.length) {
    const appendix = formatCommentsAppendix(unmatched);
    if (appendix.trim()) markdown = markdown.replace(/\n+$/, '') + '\n\n' + appendix;
  }
  return markdown;
}

export function formatCommentsAppendix(comments: DocComment[]): string {
  if (!comments.length) return '';

  const lines = ['## Comments', ''];
  for (const comment of comments) {
    const resolvedTag = comment.resolved ? ' *(Resolved)*' : '';
    if (comment.anchor_text) {
      lines.push(`> ${comment.anchor_text}`);
      lines.push('');
    }
    lines.push(`- **${comment.author}**: ${comment.content}${resolvedTag}`);
    for (const reply of comment.replies ?? []) {
      lines.push(`  - **${reply.author}**: ${reply.content}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function parseDriveComments(response: AnyObj, includeResolved = false): DocComment[] {
  const results: DocComment[] = [];
  for (const comment of response.comments ?? []) {
    if (!includeResolved && comment.resolved) continue;

    const anchorText: string = comment.quotedFileContent?.value ?? '';
    const replies = (comment.replies ?? []).map((r: AnyObj) => ({
      author: r.author?.displayName ?? 'Unknown',
      content: r.content ?? '',
    }));

    results.push({
      author: comment.author?.displayName ?? 'Unknown',
      content: comment.content ?? '',
      anchor_text: anchorText,
      replies,
      resolved: comment.resolved ?? false,
    });
  }
  return results;
}
