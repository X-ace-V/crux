// utils/tokenEstimator.ts
// Token counting using js-tiktoken (cl100k_base encoding — works well for GPT-4, Claude, Gemini)

import { Tiktoken } from 'js-tiktoken/lite';
import cl100k_base from 'js-tiktoken/ranks/cl100k_base';
import { createLogger, isLevelEnabled } from './logger.js';
import { isDev } from '../config/env.js';

const log = createLogger('TOKENS');

let encoder: Tiktoken | null = null;

const getEncoder = (): Tiktoken => {
  if (!encoder) {
    encoder = new Tiktoken(cl100k_base);
    log.debug('Tokenizer initialized (cl100k_base)');
  }
  return encoder;
};

const ESTIMATED_TOKENS_PER_IMAGE = 500;
const CHARS_PER_TOKEN_ESTIMATE = 4;

export const countTokens = (text: string): number => {
  if (!text) return 0;
  try {
    return getEncoder().encode(text).length;
  } catch {
    return Math.ceil(text.length / CHARS_PER_TOKEN_ESTIMATE);
  }
};

export const countPromptPartTokens = (
  parts: Array<{ type: string; text?: string; url?: string; mime?: string }>
): { text: number; images: number; total: number } => {
  let text = 0;
  let images = 0;

  for (const part of parts) {
    if (part.type === 'text' && part.text) {
      text += countTokens(part.text);
    } else if (part.type === 'file' || part.type === 'image') {
      // Varies by model (250–1000) — 500 is a reasonable cross-model average
      images += ESTIMATED_TOKENS_PER_IMAGE;
    }
  }

  return { text, images, total: text + images };
};

export interface ToolTokenInfo {
  id: string;
  tokens: number;
}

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

// The model sees: tool name + description + JSON schema of parameters
export const countToolTokens = (tools: Array<{ id: string; description: string; parameters: unknown }>): {
  details: ToolTokenInfo[];
  total: number;
} => {
  const details: ToolTokenInfo[] = [];
  let total = 0;

  for (const tool of tools) {
    const schemaText = typeof tool.parameters === 'string'
      ? tool.parameters
      : JSON.stringify(tool.parameters || {});
    const fullText = `${tool.id}\n${tool.description}\n${schemaText}`;
    const tokens = countTokens(fullText);
    details.push({ id: tool.id, tokens });
    total += tokens;
  }

  details.sort((a, b) => b.tokens - a.tokens);
  return { details, total };
};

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

const fmtK = (n: number): string => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;

// ── ANSI Color Codes ──
const ansi = {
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

const buildBar = (value: number, total: number, width: number = 20): string => {
  if (total === 0) return ansi.dim + '░'.repeat(width) + ansi.reset;
  const filled = Math.round((value / total) * width);
  return ansi.cyan + '█'.repeat(Math.min(filled, width)) + ansi.dim + '░'.repeat(Math.max(width - filled, 0)) + ansi.reset;
};

export const logTokenDistribution = (breakdown: TokenBreakdown): void => {
  // Dev-only diagnostic: always shows in dev mode (it's the canonical "where did my
  // tokens go" view), stays out of prod logs to keep them clean. In prod you can still
  // opt in temporarily with LOG_LEVEL=debug for incident debugging.
  if (!isDev && !isLevelEnabled('debug')) return;

  const total = breakdown.actualInput || breakdown.estimatedInput;
  if (total === 0) return;

  // toolsAndOverhead = tokens the SDK added that we didn't measure (tool schemas, framing, etc.)
  if (breakdown.actualInput && breakdown.estimatedInput > 0) {
    breakdown.toolsAndOverhead = Math.max(0, breakdown.actualInput - breakdown.estimatedInput);
  }

  const items: Array<{ label: string; value: number; color: string }> = [];

  if (breakdown.systemPrompt > 0)
    items.push({ label: 'System Prompt', value: breakdown.systemPrompt, color: ansi.cyan });
  if (breakdown.conversationHistory > 0)
    items.push({ label: 'Conversation', value: breakdown.conversationHistory, color: ansi.green });
  if (breakdown.userMessage > 0)
    items.push({ label: 'User Message', value: breakdown.userMessage, color: ansi.yellow });
  if (breakdown.images > 0)
    items.push({ label: 'Images', value: breakdown.images, color: ansi.magenta });
  if (breakdown.agentInstructions > 0)
    items.push({ label: 'Agent Prompt', value: breakdown.agentInstructions, color: ansi.blue });
  if (breakdown.totalToolTokens && breakdown.totalToolTokens > 0) {
    // We have actual tool measurements
    items.push({ label: 'Tool Schemas', value: breakdown.totalToolTokens, color: ansi.magenta });
    // SDK overhead = actual input - everything we measured
    const measuredTotal = breakdown.estimatedInput + breakdown.totalToolTokens;
    const sdkOverhead = Math.max(0, total - measuredTotal);
    if (sdkOverhead > 0)
      items.push({ label: 'SDK Overhead', value: sdkOverhead, color: ansi.gray });
  } else if (breakdown.toolsAndOverhead && breakdown.toolsAndOverhead > 0) {
    // Fallback: no tool measurements, show combined
    items.push({ label: 'Tools + SDK', value: breakdown.toolsAndOverhead, color: ansi.gray });
  }

  const output = breakdown.actualOutput || 0;
  const reasoning = breakdown.actualReasoning || 0;

  const tag = `${ansi.gray}[TOKENS]${ansi.reset}`;
  console.log(`${tag} ${ansi.white}Token Distribution${ansi.reset} ${ansi.dim}(input: ${fmtK(total)}${output ? ` | output: ${fmtK(output)}` : ''}${reasoning ? ` | reasoning: ${fmtK(reasoning)}` : ''})${ansi.reset}`);

  const maxLabel = Math.max(...items.map(i => i.label.length));
  for (const item of items) {
    const pct = total > 0 ? ((item.value / total) * 100).toFixed(1) : '0.0';
    const label = item.label.padEnd(maxLabel);
    const bar = buildBar(item.value, total);
    console.log(`${tag}   ${item.color}${label}${ansi.reset} ${bar} ${ansi.white}${fmtK(item.value).padStart(6)}${ansi.reset} ${ansi.dim}(${pct}%)${ansi.reset}`);
  }

  if (breakdown.toolDetails && breakdown.toolDetails.length > 0) {
    console.log(`${tag}   ${ansi.dim}─── Tool Schemas (${breakdown.toolDetails.length} tools, ${fmtK(breakdown.totalToolTokens || 0)} total) ───${ansi.reset}`);
    for (const tool of breakdown.toolDetails) {
      const pct = total > 0 ? ((tool.tokens / total) * 100).toFixed(1) : '0.0';
      const miniBar = buildBar(tool.tokens, total, 10);
      console.log(`${tag}   ${ansi.magenta}${tool.id.padEnd(22)}${ansi.reset} ${miniBar} ${ansi.white}${fmtK(tool.tokens).padStart(5)}${ansi.reset} ${ansi.dim}(${pct}%)${ansi.reset}`);
    }
  }

  if (breakdown.cacheRead || breakdown.cacheWrite) {
    const cacheInfo = [
      breakdown.cacheRead ? `read: ${fmtK(breakdown.cacheRead)}` : null,
      breakdown.cacheWrite ? `write: ${fmtK(breakdown.cacheWrite)}` : null,
    ].filter(Boolean).join(', ');
    console.log(`${tag}   ${ansi.dim}Cache: ${cacheInfo}${ansi.reset}`);
  }
};
