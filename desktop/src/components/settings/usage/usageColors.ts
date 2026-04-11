/**
 * Shared color palette for the Usage page.
 * Values work against both the light (cream/green) and dark (charcoal) themes.
 */

export const CATEGORY_COLORS = {
  input: "#818CF8",      // indigo-400 — soft
  output: "#7DD3FC",     // sky-300 — soft
  reasoning: "#5EEAD4",  // teal-300 — mint
  cache: "#FDBA74",      // orange-300 — muted peach
} as const;

export type CategoryKey = keyof typeof CATEGORY_COLORS;

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  input: "Input",
  output: "Output",
  reasoning: "Reasoning",
  cache: "Cache",
};

/** Input sub-category colors — indigo family shades, grouped around the input base color. */
export const INPUT_SUB_COLORS = {
  systemPrompt: "#3730A3",        // indigo-800
  tools: "#4338CA",               // indigo-700
  userMessage: "#4F46E5",         // indigo-600
  conversationHistory: "#6366F1", // indigo-500
  images: "#818CF8",              // indigo-400
  agentInstructions: "#A5B4FC",   // indigo-300
  sdkOverhead: "#C7D2FE",         // indigo-200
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

/**
 * Palette used to color slices in the per-model pie chart. Desaturated to
 * match the category palette; cycled via index when more models than colors.
 */
export const MODEL_PALETTE: readonly string[] = [
  "#818CF8", // indigo
  "#7DD3FC", // sky
  "#5EEAD4", // mint
  "#FDBA74", // peach
  "#C4B5FD", // lavender
  "#6EE7B7", // emerald soft
  "#FDA4AF", // rose soft
  "#FCD34D", // butter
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
