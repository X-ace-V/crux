#!/usr/bin/env node
// computer-use/index.ts
// Local computer-use MCP server: lets the agent see the screen and drive the
// real mouse/keyboard via nut.js. Mirrors the structure of google-workspace.
//
// Coordinate space: nut.js mouse/keyboard operate in LOGICAL pixels, but
// screen.grab() returns PHYSICAL pixels (HiDPI scale). We downscale every
// screenshot to logical size so the model's click coords match 1:1.

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  mouse,
  keyboard,
  screen,
  Point,
  Button,
  Key,
} from '@nut-tree-fork/nut-js';
import zlib from 'zlib';

// Move/type fast — we are not animating for a human to watch.
mouse.config.mouseSpeed = 3000;
keyboard.config.autoDelayMs = 4;

// ── Tool definitions (JSON Schema, as the MCP spec expects) ──
// Gemini's function-calling rejects `additionalProperties` and an object
// parameter with empty `properties`. opencode passes our inputSchema straight
// through, so a no-arg tool declared as `{ type:'object', properties:{} }`
// gets dropped from the model's tool list. Give no-arg tools one optional,
// ignored field so the schema is non-empty and provider-safe.
const NOARG_SCHEMA = {
  type: 'object',
  properties: {
    reason: { type: 'string', description: 'Optional short note on why; ignored. Safe to omit.' },
  },
} as const;

const TOOL_DEFINITIONS = [
  {
    name: 'computer_screenshot',
    description:
      'Capture the current screen and return it as a PNG image plus the logical screen size. Use this to SEE the screen before clicking. Coordinates in the returned image match the coordinates the other tools expect.',
    inputSchema: NOARG_SCHEMA,
  },
  {
    name: 'computer_screen_size',
    description: 'Return the logical screen width and height in pixels.',
    inputSchema: NOARG_SCHEMA,
  },
  {
    name: 'computer_cursor_position',
    description: 'Return the current mouse cursor position (x, y).',
    inputSchema: NOARG_SCHEMA,
  },
  {
    name: 'computer_move_mouse',
    description: 'Move the mouse cursor to absolute logical coordinates (x, y).',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X in logical pixels' },
        y: { type: 'number', description: 'Y in logical pixels' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'computer_click',
    description:
      'Click the mouse. If x and y are given, move there first. button is left|right|middle. Set double=true for a double-click.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        double: { type: 'boolean' },
      },
    },
  },
  {
    name: 'computer_type',
    description: 'Type a string of text at the current keyboard focus.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
  {
    name: 'computer_press_key',
    description:
      'Press a key or key combo, e.g. "enter", "escape", "tab", "ctrl+c", "ctrl+shift+t", "win+r". Use + to combine modifiers.',
    inputSchema: {
      type: 'object',
      properties: { keys: { type: 'string' } },
      required: ['keys'],
    },
  },
  {
    name: 'computer_scroll',
    description: 'Scroll the mouse wheel. direction is up|down|left|right, amount is number of steps (default 3).',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        amount: { type: 'number' },
      },
      required: ['direction'],
    },
  },
];

// ── Key name → nut.js Key resolver ──
const KEY_MAP: Record<string, Key> = {
  enter: Key.Return, return: Key.Return,
  esc: Key.Escape, escape: Key.Escape,
  tab: Key.Tab, space: Key.Space, backspace: Key.Backspace, delete: Key.Delete, del: Key.Delete,
  up: Key.Up, down: Key.Down, left: Key.Left, right: Key.Right,
  home: Key.Home, end: Key.End, pageup: Key.PageUp, pagedown: Key.PageDown,
  ctrl: Key.LeftControl, control: Key.LeftControl,
  alt: Key.LeftAlt, option: Key.LeftAlt,
  shift: Key.LeftShift,
  cmd: Key.LeftSuper, win: Key.LeftSuper, super: Key.LeftSuper, meta: Key.LeftSuper,
};

const resolveKey = (token: string): Key => {
  const t = token.trim().toLowerCase();
  if (t in KEY_MAP) return KEY_MAP[t];
  if (/^f([1-9]|1[0-2])$/.test(t)) return (Key as any)['F' + t.slice(1)];
  if (/^[0-9]$/.test(t)) return (Key as any)['Num' + t];
  if (/^[a-z]$/.test(t)) return (Key as any)[t.toUpperCase()];
  throw new Error(`Unknown key: "${token}"`);
};

const resolveButton = (b?: string): Button =>
  b === 'right' ? Button.RIGHT : b === 'middle' ? Button.MIDDLE : Button.LEFT;

// Minimal PNG encoder (RGBA, 8-bit) using only Node's zlib — keeps the bundle
// free of native image deps (sharp/jimp) so packaging only ships libnut.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf: Buffer): number => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const pngChunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
};
const encodePng = (rgba: Buffer, w: number, h: number): Buffer => {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  // 10,11,12 = compression/filter/interlace = 0
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0; // filter type 0 (none) per scanline
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
};

// nut.js grab() returns BGRA physical pixels; convert + nearest-neighbour
// downscale to logical pixels (so image coords == mouse coords) and PNG-encode.
async function captureScreenshot(): Promise<{ b64: string; w: number; h: number }> {
  const img = await screen.grab();
  const src = Buffer.from(img.data);
  const pw = img.width;
  const ph = img.height;
  const lw = Math.max(1, Math.round(pw / (img.pixelDensity?.scaleX || 1)));
  const lh = Math.max(1, Math.round(ph / (img.pixelDensity?.scaleY || 1)));
  const out = Buffer.alloc(lw * lh * 4);
  for (let y = 0; y < lh; y++) {
    const syp = Math.min(ph - 1, Math.floor((y * ph) / lh));
    for (let x = 0; x < lw; x++) {
      const sxp = Math.min(pw - 1, Math.floor((x * pw) / lw));
      const si = (syp * pw + sxp) * 4;
      const di = (y * lw + x) * 4;
      out[di] = src[si + 2]; // R <- B
      out[di + 1] = src[si + 1]; // G
      out[di + 2] = src[si]; // B <- R
      out[di + 3] = 255; // A (opaque)
    }
  }
  return { b64: encodePng(out, lw, lh).toString('base64'), w: lw, h: lh };
}

// ── MCP server ──
const server = new Server(
  { name: 'computer-use', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOL_DEFINITIONS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const args = (rawArgs ?? {}) as Record<string, any>;

  try {
    switch (name) {
      case 'computer_screenshot': {
        const shot = await captureScreenshot();
        return {
          content: [
            { type: 'text', text: `Screen is ${shot.w}x${shot.h} logical pixels.` },
            { type: 'image', data: shot.b64, mimeType: 'image/png' },
          ],
        };
      }
      case 'computer_screen_size': {
        const w = await screen.width();
        const h = await screen.height();
        return { content: [{ type: 'text', text: `${w}x${h}` }] };
      }
      case 'computer_cursor_position': {
        const p = await mouse.getPosition();
        return { content: [{ type: 'text', text: `(${p.x}, ${p.y})` }] };
      }
      case 'computer_move_mouse': {
        await mouse.setPosition(new Point(args.x, args.y));
        return { content: [{ type: 'text', text: `Moved to (${args.x}, ${args.y})` }] };
      }
      case 'computer_click': {
        if (typeof args.x === 'number' && typeof args.y === 'number') {
          await mouse.setPosition(new Point(args.x, args.y));
        }
        const button = resolveButton(args.button);
        if (args.double) await mouse.doubleClick(button);
        else await mouse.click(button);
        return { content: [{ type: 'text', text: `Clicked ${args.button || 'left'}${args.double ? ' (double)' : ''}` }] };
      }
      case 'computer_type': {
        await keyboard.type(String(args.text ?? ''));
        return { content: [{ type: 'text', text: `Typed ${String(args.text ?? '').length} chars` }] };
      }
      case 'computer_press_key': {
        const tokens = String(args.keys ?? '').split('+').filter(Boolean);
        if (!tokens.length) throw new Error('No keys given');
        const keys = tokens.map(resolveKey);
        await keyboard.type(...keys);
        return { content: [{ type: 'text', text: `Pressed ${args.keys}` }] };
      }
      case 'computer_scroll': {
        const n = typeof args.amount === 'number' ? args.amount : 3;
        if (args.direction === 'up') await mouse.scrollUp(n);
        else if (args.direction === 'down') await mouse.scrollDown(n);
        else if (args.direction === 'left') await mouse.scrollLeft(n);
        else await mouse.scrollRight(n);
        return { content: [{ type: 'text', text: `Scrolled ${args.direction} ${n}` }] };
      }
      default:
        return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
    }
  } catch (err: any) {
    return { content: [{ type: 'text', text: `computer-use error: ${err?.message || String(err)}` }], isError: true };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stderr only — stdout is the MCP channel
  console.error('[computer-use] MCP server running on stdio');
}

main().catch((err) => {
  console.error('[computer-use] fatal:', err);
  process.exit(1);
});
