// services/liveAssist/annotations/types.ts
// The on-screen drawing language. Two layers:
//
//   1. AnnotationPrimitive — what actually gets rendered. Coordinates live in
//      a normalized space: x 0-1000 across the captured frame's width,
//      y 0-1000 across its height. The renderer maps them onto the display
//      the frame came from. strokeWidth / size are device-independent px.
//
//   2. AnnotateAction — what the conversational model emits for GROUNDED
//      marks ("circle the Export button"). Targets are natural-language
//      descriptions; the grounding pass resolves them to bounding boxes and
//      synthesize.ts turns (action, box) pairs into primitives.
//
// Everything coming out of an LLM is untrusted — parse helpers clamp
// coordinates, cap counts, and drop anything malformed instead of throwing.

export interface PrimitiveStyle {
  color?: string;        // CSS hex, sanitized
  strokeWidth?: number;  // px, 1-8
  fill?: string;         // CSS hex or 'none'
}

export type AnnotationPrimitive =
  | ({ kind: 'ellipse'; x: number; y: number; w: number; h: number } & PrimitiveStyle)
  | ({ kind: 'rect'; x: number; y: number; w: number; h: number; rx?: number } & PrimitiveStyle)
  | ({ kind: 'line'; x1: number; y1: number; x2: number; y2: number; dashed?: boolean } & PrimitiveStyle)
  | ({ kind: 'arrow'; x1: number; y1: number; x2: number; y2: number } & PrimitiveStyle)
  | ({ kind: 'path'; points: [number, number][]; smooth?: boolean; closed?: boolean } & PrimitiveStyle)
  | ({ kind: 'text'; x: number; y: number; text: string; size?: number } & PrimitiveStyle)
  // The renderer lays out the grid (column widths, auto-fit font, centered
  // cells) so text can never overflow a border — the model just supplies data.
  | ({ kind: 'table'; x: number; y: number; w: number; title?: string; headers: string[]; rows: string[][] } & PrimitiveStyle);

export type AnnotateActionKind = 'circle' | 'box' | 'arrow' | 'point' | 'underline' | 'label';

export type AnnotateAction =
  | { action: AnnotateActionKind; target: string; label?: string; color?: string }
  | { action: 'path'; waypoints: string[]; label?: string; color?: string }
  // Wipe everything currently drawn — emitted when the user asks the
  // assistant to remove/erase its marks.
  | { action: 'clear' };

/** Bounding box in the 0-1000 normalized frame space: [x, y, w, h]. */
export type NormBox = [number, number, number, number];

export const MAX_PRIMITIVES = 40;
export const MAX_ACTIONS = 8;
export const MAX_PATH_POINTS = 200;
export const MAX_TEXT_LEN = 80;
export const MAX_TABLE_COLS = 8;
export const MAX_TABLE_ROWS = 20;

const clamp = (n: unknown, lo: number, hi: number): number | null => {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : NaN;
  if (Number.isNaN(v)) return null;
  return Math.min(hi, Math.max(lo, v));
};

const coord = (n: unknown): number | null => clamp(n, -100, 1100); // small overshoot ok (arrow tails)

const sanitizeColor = (c: unknown): string | undefined => {
  if (typeof c !== 'string') return undefined;
  const t = c.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(t)) return t;
  if (/^[a-zA-Z]{3,20}$/.test(t)) return t.toLowerCase(); // named CSS colors
  return undefined;
};

const sanitizeStyle = (raw: any): PrimitiveStyle => {
  const style: PrimitiveStyle = {};
  const color = sanitizeColor(raw?.color);
  if (color) style.color = color;
  const sw = clamp(raw?.strokeWidth, 1, 8);
  if (sw != null) style.strokeWidth = sw;
  if (raw?.fill === 'none') style.fill = 'none';
  else {
    const fill = sanitizeColor(raw?.fill);
    if (fill) style.fill = fill;
  }
  return style;
};

// Models slip LaTeX into labels ("$c^2$", "$5\text{ ft}$"); render the meaning
// with plain glyphs so the overlay shows "c² 5 ft", not raw markup.
const delatex = (s: string): string =>
  s
    .replace(/\\text\s*\{([^}]*)\}/g, '$1')
    .replace(/\^\s*2\b/g, '²')   // ²
    .replace(/\^\s*3\b/g, '³')   // ³
    .replace(/\\times/g, '×')    // ×
    .replace(/\\[a-zA-Z]+/g, ' ')     // drop other \commands
    .replace(/[$_^{}\\]/g, '')        // leftover math punctuation
    .replace(/\s+/g, ' ')
    .trim();

const sanitizeText = (t: unknown): string | null => {
  if (typeof t !== 'string') return null;
  const cleaned = delatex(t.replace(/[\x00-\x1f\x7f]/g, ' ').trim());
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_TEXT_LEN);
};

/**
 * Pull the first JSON array out of LLM output. Models wrap JSON in markdown
 * fences or prepend commentary despite instructions — slice from the first
 * '[' to the last ']' before parsing.
 */
export const extractJsonArray = (raw: string): unknown[] | null => {
  const start = raw.indexOf('[');
  if (start === -1) return null;
  const end = raw.lastIndexOf(']');
  if (end > start) {
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch { /* fall through to truncation salvage */ }
  }
  // Truncated array (a MAX_TOKENS cutoff mid-stream): salvage every COMPLETE
  // object emitted before the cutoff instead of dropping the whole block —
  // a partial diagram beats no diagram.
  const lastObjEnd = raw.lastIndexOf('}');
  if (lastObjEnd > start) {
    try {
      const parsed = JSON.parse(`${raw.slice(start, lastObjEnd + 1)}]`);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* genuinely malformed */ }
  }
  return null;
};

/** Validate one raw object into a primitive, or null if malformed. */
const sanitizePrimitive = (raw: any): AnnotationPrimitive | null => {
  if (!raw || typeof raw !== 'object') return null;
  const style = sanitizeStyle(raw);
  switch (raw.kind) {
    case 'ellipse':
    case 'rect': {
      const x = coord(raw.x), y = coord(raw.y);
      const w = clamp(raw.w, 1, 1000), h = clamp(raw.h, 1, 1000);
      if (x == null || y == null || w == null || h == null) return null;
      if (raw.kind === 'rect') {
        const rx = clamp(raw.rx, 0, 100);
        return { kind: 'rect', x, y, w, h, ...(rx != null ? { rx } : {}), ...style };
      }
      return { kind: 'ellipse', x, y, w, h, ...style };
    }
    case 'line':
    case 'arrow': {
      const x1 = coord(raw.x1), y1 = coord(raw.y1), x2 = coord(raw.x2), y2 = coord(raw.y2);
      if (x1 == null || y1 == null || x2 == null || y2 == null) return null;
      if (raw.kind === 'arrow') return { kind: 'arrow', x1, y1, x2, y2, ...style };
      return { kind: 'line', x1, y1, x2, y2, ...(raw.dashed === true ? { dashed: true } : {}), ...style };
    }
    case 'path': {
      if (!Array.isArray(raw.points)) return null;
      const points: [number, number][] = [];
      for (const p of raw.points.slice(0, MAX_PATH_POINTS)) {
        if (!Array.isArray(p)) continue;
        const px = coord(p[0]), py = coord(p[1]);
        if (px == null || py == null) continue;
        points.push([px, py]);
      }
      if (points.length < 2) return null;
      return {
        kind: 'path',
        points,
        ...(raw.smooth === true ? { smooth: true } : {}),
        ...(raw.closed === true ? { closed: true } : {}),
        ...style,
      };
    }
    case 'text': {
      const x = coord(raw.x), y = coord(raw.y);
      const text = sanitizeText(raw.text);
      if (x == null || y == null || !text) return null;
      const size = clamp(raw.size, 10, 72);
      return { kind: 'text', x, y, text, ...(size != null ? { size } : {}), ...style };
    }
    case 'table': {
      const x = coord(raw.x), y = coord(raw.y);
      const w = clamp(raw.w, 50, 1000);
      if (x == null || y == null || w == null) return null;
      if (!Array.isArray(raw.headers) || raw.headers.length === 0) return null;
      const headers = raw.headers.slice(0, MAX_TABLE_COLS).map((h: unknown) => sanitizeText(h) ?? '');
      const cols = headers.length;
      const rows: string[][] = [];
      if (Array.isArray(raw.rows)) {
        for (const r of raw.rows.slice(0, MAX_TABLE_ROWS)) {
          if (!Array.isArray(r)) continue;
          rows.push(Array.from({ length: cols }, (_, c) => sanitizeText(r[c]) ?? ''));
        }
      }
      const title = sanitizeText(raw.title) ?? undefined;
      return { kind: 'table', x, y, w, headers, rows, ...(title ? { title } : {}), ...style };
    }
    default:
      return null;
  }
};

/** Parse a ```draw block's content into validated primitives. */
export const parsePrimitives = (blockContent: string): AnnotationPrimitive[] => {
  const arr = extractJsonArray(blockContent);
  if (!arr) return [];
  const out: AnnotationPrimitive[] = [];
  for (const raw of arr) {
    if (out.length >= MAX_PRIMITIVES) break;
    const prim = sanitizePrimitive(raw);
    if (prim) out.push(prim);
  }
  return out;
};

const ACTION_KINDS: ReadonlySet<string> = new Set(['circle', 'box', 'arrow', 'point', 'underline', 'label']);

/** Parse an ```annotate block's content into validated grounded actions. */
export const parseActions = (blockContent: string): AnnotateAction[] => {
  const arr = extractJsonArray(blockContent);
  if (!arr) return [];
  const out: AnnotateAction[] = [];
  for (const raw of arr as any[]) {
    if (out.length >= MAX_ACTIONS) break;
    if (!raw || typeof raw !== 'object') continue;
    const color = sanitizeColor(raw.color);
    const label = sanitizeText(raw.label) ?? undefined;
    if (raw.action === 'clear') {
      out.push({ action: 'clear' });
      continue;
    }
    if (raw.action === 'path') {
      if (!Array.isArray(raw.waypoints)) continue;
      const waypoints = raw.waypoints
        .map((w: unknown) => (typeof w === 'string' ? w.trim().slice(0, 200) : ''))
        .filter((w: string) => w.length > 0)
        .slice(0, 6);
      if (waypoints.length < 2) continue;
      out.push({ action: 'path', waypoints, ...(label ? { label } : {}), ...(color ? { color } : {}) });
      continue;
    }
    if (!ACTION_KINDS.has(raw.action)) continue;
    const target = typeof raw.target === 'string' ? raw.target.trim().slice(0, 200) : '';
    if (!target) continue;
    // 'label' without text to show is meaningless — skip it.
    if (raw.action === 'label' && !label) continue;
    out.push({
      action: raw.action as AnnotateActionKind,
      target,
      ...(label ? { label } : {}),
      ...(color ? { color } : {}),
    });
  }
  return out;
};
