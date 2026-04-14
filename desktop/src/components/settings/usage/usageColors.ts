/**
 * Shared color palette for the Usage page.
 * Values work against both the light (cream/green) and dark (charcoal) themes.
 */

/**
 * Category palette — tight sage/teal family with Cache as the single warm
 * accent. Input is the anchor (the app's #b9e0a6 accent, desaturated);
 * Output and Reasoning are analogous hue-rotated siblings in the same
 * lightness/saturation band so the whole donut reads as one family.
 */
export const CATEGORY_COLORS = {
  input: "#94B4A6",      // sage-teal (anchor)
  output: "#A6B898",     // sage-olive (warmer neighbor)
  reasoning: "#8AB2B0",  // soft teal (cooler neighbor)
  cache: "#C9B694",      // warm sand (accent)
} as const;

export type CategoryKey = keyof typeof CATEGORY_COLORS;

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  input: "Input",
  output: "Output",
  reasoning: "Reasoning",
  cache: "Cache",
};

/** Input sub-category colors — dusty sage-teal family, monotonic dark → light. */
export const INPUT_SUB_COLORS = {
  systemPrompt: "#3C5F54",        // deep forest-teal
  tools: "#4F7868",               // dusty pine
  userMessage: "#62907B",         // muted sage
  conversationHistory: "#7AA590", // soft sage
  images: "#94B4A6",              // dusty sage-teal (matches input base)
  agentInstructions: "#ACC5BA",   // pale sage
  sdkOverhead: "#C6D7CE",         // near-mint pale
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
 * Stable per-provider colors — drawn from the same dusty earth family as
 * the category palette so the whole page feels cohesive. Each provider
 * also has a ladder of 5 shades (dark → light) used to differentiate
 * multiple models from the same provider without losing provider identity.
 */
export const PROVIDER_COLORS: Record<string, string> = {
  openai: "#8EB0B8",     // dusty slate-blue
  anthropic: "#D4A08C",  // warm terracotta
  google: "#A2B9D0",     // dusty periwinkle
  xai: "#92A4B6",        // muted slate (Grok)
  groq: "#C9A88A",       // tobacco sand
  openrouter: "#9CBFA9", // soft forest sage
  deepseek: "#B5A4B8",   // dusty mauve
  moonshot: "#C9B694",   // warm oatmeal
  zai: "#7FA896",        // deep sage
  minimax: "#A8B8CE",    // pale periwinkle
  qwen: "#B5C7A8",       // pale leaf
};

export const FALLBACK_PROVIDER_COLOR = "#9AA5A0";

/**
 * Shade ladders per provider — 5 hand-picked shades per hue so two or
 * three models from the same provider stay visually related while being
 * individually identifiable. Index 0 is the deepest shade; higher indices
 * are progressively lighter. Loops for models beyond the ladder length.
 */
export const PROVIDER_SHADES: Record<string, string[]> = {
  openai: ["#5E8890", "#74A0A8", "#8EB0B8", "#A8C2C8", "#C2D2D6"],
  anthropic: ["#B37C68", "#C48E78", "#D4A08C", "#E0B6A5", "#EACCBE"],
  google: ["#7892AC", "#8CA6C0", "#A2B9D0", "#B8CADE", "#CCD8E8"],
  xai: ["#6E8496", "#808EA6", "#92A4B6", "#A8B8C8", "#BCC8D4"],
  groq: ["#A8876A", "#B8977A", "#C9A88A", "#D8BA9E", "#E4CCB4"],
  openrouter: ["#6E9A7E", "#84AD92", "#9CBFA9", "#B4D0BE", "#CCDED2"],
  deepseek: ["#907890", "#A08CA4", "#B5A4B8", "#C6B8C9", "#D4C8D8"],
  moonshot: ["#A68F6A", "#B8A17C", "#C9B694", "#D8C8A8", "#E2D6BC"],
  zai: ["#567868", "#688E7C", "#7FA896", "#94BAA8", "#AACBB8"],
  minimax: ["#8494AC", "#94A6BC", "#A8B8CE", "#BCCADE", "#CCD8E8"],
  qwen: ["#8CA07C", "#A0B490", "#B5C7A8", "#C8D6BA", "#D6E0CA"],
};

export const providerColor = (providerId: string): string =>
  PROVIDER_COLORS[providerId] || FALLBACK_PROVIDER_COLOR;

/**
 * Returns the color for a specific model within its provider group. Pass
 * the model's zero-based index in the provider's model list. Two models
 * from the same provider get adjacent shades; 6+ models cycle through.
 */
export const providerShade = (providerId: string, index: number): string => {
  const ladder = PROVIDER_SHADES[providerId];
  if (!ladder || ladder.length === 0) return providerColor(providerId);
  return ladder[index % ladder.length];
};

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
