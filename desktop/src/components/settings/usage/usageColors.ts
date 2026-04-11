/**
 * Shared color palette for the Usage page.
 * Values work against both the light (cream/green) and dark (charcoal) themes.
 */

export const CATEGORY_COLORS = {
  input: "#F87171",      // rose-400
  output: "#A78BFA",     // violet-400
  reasoning: "#22D3EE",  // cyan-400
  cache: "#FBBF24",      // amber-400
} as const;

export type CategoryKey = keyof typeof CATEGORY_COLORS;

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  input: "Input",
  output: "Output",
  reasoning: "Reasoning",
  cache: "Cache",
};

/** Input sub-category colors (rose-family shades, grouped around input's base color). */
export const INPUT_SUB_COLORS = {
  systemPrompt: "#B91C1C",        // rose-700
  tools: "#EF4444",               // rose-500
  userMessage: "#F87171",         // rose-400
  conversationHistory: "#FCA5A5", // rose-300
  images: "#FECACA",              // rose-200
  agentInstructions: "#7F1D1D",   // rose-900
  sdkOverhead: "#FEE2E2",         // rose-100
} as const;

export type InputSubKey = keyof typeof INPUT_SUB_COLORS;

export const INPUT_SUB_LABELS: Record<InputSubKey, string> = {
  systemPrompt: "System Prompt",
  tools: "Tools",
  userMessage: "User Message",
  conversationHistory: "History",
  images: "Images",
  agentInstructions: "Agent Instructions",
  sdkOverhead: "Protocol",
};

export const INPUT_SUB_ORDER: InputSubKey[] = [
  "systemPrompt",
  "tools",
  "userMessage",
  "conversationHistory",
  "images",
  "agentInstructions",
  "sdkOverhead",
];

export const formatTokens = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return Math.round(value).toString();
};

export const formatCost = (cost: number): string => {
  if (cost >= 1) return `$${cost.toFixed(2)}`;
  if (cost >= 0.01) return `$${cost.toFixed(4)}`;
  if (cost > 0) return `$${cost.toFixed(6)}`;
  return "$0.00";
};
