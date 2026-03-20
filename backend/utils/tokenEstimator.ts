// utils/tokenEstimator.ts
// Token counting using js-tiktoken (cl100k_base encoding — works well for GPT-4, Claude, Gemini)

import { Tiktoken } from 'js-tiktoken/lite';
import cl100k_base from 'js-tiktoken/ranks/cl100k_base';
import { createLogger } from './logger.js';

const log = createLogger('TOKENS');

let encoder: Tiktoken | null = null;

const getEncoder = (): Tiktoken => {
  if (!encoder) {
    encoder = new Tiktoken(cl100k_base);
    log.debug('Tokenizer initialized (cl100k_base)');
  }
  return encoder;
};

/** Count tokens in a string */
export const countTokens = (text: string): number => {
  if (!text) return 0;
  try {
    return getEncoder().encode(text).length;
  } catch {
    // Fallback: rough estimation
    return Math.ceil(text.length / 4);
  }
};

/** Count tokens across an array of prompt parts (text + image estimates) */
export const countPromptPartTokens = (
  parts: Array<{ type: string; text?: string; url?: string; mime?: string }>
): { text: number; images: number; total: number } => {
  let text = 0;
  let images = 0;

  for (const part of parts) {
    if (part.type === 'text' && part.text) {
      text += countTokens(part.text);
    } else if (part.type === 'file' || part.type === 'image') {
      // Image tokens vary by model, ~250-1000 per image. Use 500 as reasonable estimate.
      images += 500;
    }
  }

  return { text, images, total: text + images };
};

/** Per-tool token count */
export interface ToolTokenInfo {
  id: string;
  tokens: number;
}

/** Token breakdown for a single prompt exchange */
export interface TokenBreakdown {
  systemPrompt: number;
  conversationHistory: number;
  userMessage: number;
  images: number;
  agentInstructions: number;
  estimatedInput: number;
  connectedMcpCount?: number;
  // Tool-level breakdown (filled from SDK tool.list)
  toolDetails?: ToolTokenInfo[];
  totalToolTokens?: number;
  // Filled in after response from SDK actuals
  actualInput?: number;
  actualOutput?: number;
  actualReasoning?: number;
  cacheRead?: number;
  cacheWrite?: number;
  toolsAndOverhead?: number;
}

/** Count tokens for each tool definition from the SDK */
export const countToolTokens = (tools: Array<{ id: string; description: string; parameters: unknown }>): {
  details: ToolTokenInfo[];
  total: number;
} => {
  const details: ToolTokenInfo[] = [];
  let total = 0;

  for (const tool of tools) {
    // The model sees: tool name + description + JSON schema of parameters
    const schemaText = typeof tool.parameters === 'string'
      ? tool.parameters
      : JSON.stringify(tool.parameters || {});
    const fullText = `${tool.id}\n${tool.description}\n${schemaText}`;
    const tokens = countTokens(fullText);
    details.push({ id: tool.id, tokens });
    total += tokens;
  }

  // Sort by token count descending
  details.sort((a, b) => b.tokens - a.tokens);
  return { details, total };
};

/** Create a breakdown by measuring each component */
export const createBreakdown = (opts: {
  systemPrompt?: string;
  conversationReplay?: string;
  userParts?: Array<{ type: string; text?: string; url?: string; mime?: string }>;
  agentPrompt?: string;
}): TokenBreakdown => {
  const systemPrompt = opts.systemPrompt ? countTokens(opts.systemPrompt) : 0;
  const conversationHistory = opts.conversationReplay ? countTokens(opts.conversationReplay) : 0;
  const userParsed = opts.userParts ? countPromptPartTokens(opts.userParts) : { text: 0, images: 0, total: 0 };
  const agentInstructions = opts.agentPrompt ? countTokens(opts.agentPrompt) : 0;

  return {
    systemPrompt,
    conversationHistory,
    userMessage: userParsed.text,
    images: userParsed.images,
    agentInstructions,
    estimatedInput: systemPrompt + conversationHistory + userParsed.total + agentInstructions,
  };
};

/** Format a number as "1.2k" or "450" */
const fmtK = (n: number): string => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;

/** ANSI colors */
const c = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
  blue: '\x1b[34m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
};

/** Build a colored bar chart for the breakdown */
const buildBar = (value: number, total: number, width: number = 20): string => {
  if (total === 0) return c.dim + '░'.repeat(width) + c.reset;
  const filled = Math.round((value / total) * width);
  return c.cyan + '█'.repeat(Math.min(filled, width)) + c.dim + '░'.repeat(Math.max(width - filled, 0)) + c.reset;
};

/** Log a beautiful token distribution after message completion */
export const logTokenDistribution = (breakdown: TokenBreakdown): void => {
  const total = breakdown.actualInput || breakdown.estimatedInput;
  if (total === 0) return;

  // Calculate tools+overhead as the gap between actual and estimated
  if (breakdown.actualInput && breakdown.estimatedInput > 0) {
    breakdown.toolsAndOverhead = Math.max(0, breakdown.actualInput - breakdown.estimatedInput);
  }

  const items: Array<{ label: string; value: number; color: string }> = [];

  if (breakdown.systemPrompt > 0)
    items.push({ label: 'System Prompt', value: breakdown.systemPrompt, color: c.cyan });
  if (breakdown.conversationHistory > 0)
    items.push({ label: 'Conversation', value: breakdown.conversationHistory, color: c.green });
  if (breakdown.userMessage > 0)
    items.push({ label: 'User Message', value: breakdown.userMessage, color: c.yellow });
  if (breakdown.images > 0)
    items.push({ label: 'Images', value: breakdown.images, color: c.magenta });
  if (breakdown.agentInstructions > 0)
    items.push({ label: 'Agent Prompt', value: breakdown.agentInstructions, color: c.blue });
  if (breakdown.totalToolTokens && breakdown.totalToolTokens > 0) {
    // We have actual tool measurements
    items.push({ label: 'Tool Schemas', value: breakdown.totalToolTokens, color: c.magenta });
    // SDK overhead = actual input - everything we measured
    const measuredTotal = breakdown.estimatedInput + breakdown.totalToolTokens;
    const sdkOverhead = Math.max(0, total - measuredTotal);
    if (sdkOverhead > 0)
      items.push({ label: 'SDK Overhead', value: sdkOverhead, color: c.gray });
  } else if (breakdown.toolsAndOverhead && breakdown.toolsAndOverhead > 0) {
    // Fallback: no tool measurements, show combined
    items.push({ label: 'Tools + SDK', value: breakdown.toolsAndOverhead, color: c.gray });
  }

  // Output section
  const output = breakdown.actualOutput || 0;
  const reasoning = breakdown.actualReasoning || 0;

  // Header
  const tag = `${c.gray}[TOKENS]${c.reset}`;
  console.log(`${tag} ${c.white}Token Distribution${c.reset} ${c.dim}(input: ${fmtK(total)}${output ? ` | output: ${fmtK(output)}` : ''}${reasoning ? ` | reasoning: ${fmtK(reasoning)}` : ''})${c.reset}`);

  // Bars
  const maxLabel = Math.max(...items.map(i => i.label.length));
  for (const item of items) {
    const pct = total > 0 ? ((item.value / total) * 100).toFixed(1) : '0.0';
    const label = item.label.padEnd(maxLabel);
    const bar = buildBar(item.value, total);
    console.log(`${tag}   ${item.color}${label}${c.reset} ${bar} ${c.white}${fmtK(item.value).padStart(6)}${c.reset} ${c.dim}(${pct}%)${c.reset}`);
  }

  // Per-tool detail (all tools)
  if (breakdown.toolDetails && breakdown.toolDetails.length > 0) {
    console.log(`${tag}   ${c.dim}─── Tool Schemas (${breakdown.toolDetails.length} tools, ${fmtK(breakdown.totalToolTokens || 0)} total) ───${c.reset}`);
    for (const tool of breakdown.toolDetails) {
      const pct = total > 0 ? ((tool.tokens / total) * 100).toFixed(1) : '0.0';
      const miniBar = buildBar(tool.tokens, total, 10);
      console.log(`${tag}   ${c.magenta}${tool.id.padEnd(22)}${c.reset} ${miniBar} ${c.white}${fmtK(tool.tokens).padStart(5)}${c.reset} ${c.dim}(${pct}%)${c.reset}`);
    }
  }

  // Cache info
  if (breakdown.cacheRead || breakdown.cacheWrite) {
    const cacheInfo = [
      breakdown.cacheRead ? `read: ${fmtK(breakdown.cacheRead)}` : null,
      breakdown.cacheWrite ? `write: ${fmtK(breakdown.cacheWrite)}` : null,
    ].filter(Boolean).join(', ');
    console.log(`${tag}   ${c.dim}Cache: ${cacheInfo}${c.reset}`);
  }
};
