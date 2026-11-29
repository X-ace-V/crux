/**
 * Deterministic identicon for user-added custom MCPs (which have no brand icon).
 * Same seed → same pattern + color, but every MCP looks distinct. Diagonal-symmetric
 * 5×5 grid: the foreground color and which cells are filled both derive from the seed.
 */

import { memo } from "react";

// FNV-1a — drives the cell pattern.
function hashPattern(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Decorrelated hash — drives the color pick so it doesn't track the pattern.
function hashColor(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 131 + str.charCodeAt(i)) >>> 0;
  return h >>> 0;
}

const PALETTE = [
  "#6366f1", "#ec4899", "#10b981", "#f59e0b", "#06b6d4", "#ef4444",
  "#8b5cf6", "#14b8a6", "#f97316", "#3b82f6", "#d946ef", "#22c55e",
];

const N = 5;

// Mirror across the diagonal so the pattern reads as an intentional emblem.
function diagGrid(seed: string): boolean[] {
  const h = hashPattern(seed);
  const cells = new Array(N * N).fill(false);
  let bit = 0;
  for (let y = 0; y < N; y++) {
    for (let x = y; x < N; x++) {
      const on = !!((h >> (bit % 31)) & 1);
      bit++;
      cells[y * N + x] = on;
      cells[x * N + y] = on;
    }
  }
  return cells;
}

interface McpIdenticonProps {
  /** Stable identity for the MCP (id preferred, name fallback). */
  seed: string;
  /** Pixel size of the square viewport. */
  size: number;
  /** Inset as a fraction of size — use a little (~0.16) when the badge is a circle. */
  padding?: number;
  /** Override the seed-derived palette colour — pass a fixed value (or
   *  "currentColor") to render the pattern monochrome instead of coloured. */
  color?: string;
  /** Applied to the <svg> (shape/rounding, e.g. "rounded-md" or "rounded-full"). */
  className?: string;
}

const McpIdenticon = ({ seed, size, padding = 0, color, className = "" }: McpIdenticonProps) => {
  const cells = diagGrid(seed);
  const fg = color ?? PALETTE[hashColor(seed) % PALETTE.length];
  const pad = size * padding;
  const cell = (size - pad * 2) / N;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={className}
      aria-hidden="true"
    >
      {cells.map((on, i) =>
        on ? (
          <rect
            key={i}
            x={pad + (i % N) * cell}
            y={pad + Math.floor(i / N) * cell}
            // +0.5 overlap kills hairline seams between adjacent cells.
            width={cell + 0.5}
            height={cell + 0.5}
            fill={fg}
          />
        ) : null
      )}
    </svg>
  );
};

export default memo(McpIdenticon);
