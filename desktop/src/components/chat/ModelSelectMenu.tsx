import { useState, useEffect, useRef, useCallback, memo} from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../context/ThemeContext';
import useIsMobile from '../../hooks/useIsMobile';
import FadeClip from '../common/FadeClip';

import OpenAIWhite from '../../assets/openai-white.svg';
import OpenAIBlack from '../../assets/openai-black.svg';
import Claude from '../../assets/claude.svg';
import Gemini from '../../assets/gemini.svg';
import GrokWhite from '../../assets/grok-white.svg';
import GrokBlack from '../../assets/grok-black.svg';
import OpenRouterWhite from '../../assets/openrouter-white.svg';
import OpenRouterBlack from '../../assets/openrouter-black.svg';
import ImageGenWhite from '../../assets/image-gen-white.svg';
import ImageGenBlack from '../../assets/image-gen-black.svg';
import BflWhite from '../../assets/bfl-white.svg';
import BflBlack from '../../assets/bfl-black.svg';
import Seedream from '../../assets/seedream.svg';

export interface LocalModelCapabilities {
  tools?: boolean;
  vision?: boolean;
  thinking?: boolean;
  audio?: boolean;
}

// Local model with no special capability = a plain chat model → show the chat
// badge so it's never iconless. Keyed on provider.capabilities (local only), so
// cloud models without metadata don't get a spurious chat icon.
export const isPlainLocalChat = (
  provider: ModelProvider,
  model: string,
  caps: { reasoning?: boolean; vision?: boolean; tools?: boolean },
): boolean =>
  !!provider.capabilities?.[model] && !caps.tools && !caps.reasoning && !caps.vision;

export interface ModelProvider {
  id: string;
  name: string;
  darkIcon: string;
  lightIcon: string;
  models?: string[];
  /** Detected capabilities for local providers (Ollama /api/show); cloud providers use the static MODEL_CAPABILITIES map. */
  capabilities?: Record<string, LocalModelCapabilities>;
  /** opencode Zen: model ids that are free (cost-0). Drives the Free/Paid section split in the menu. */
  freeModels?: string[];
  /** Icon is a single-colour remote logo (models.dev) — render it on a chip. */
  remoteLogo?: boolean;
}

export const MODEL_PROVIDERS: ModelProvider[] = [
  {
    id: 'openai', name: 'Open AI', darkIcon: OpenAIWhite, lightIcon: OpenAIBlack,
    models: [
      'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
      'gpt-5.5', 'gpt-5.5-pro',
      'gpt-5.4', 'gpt-5.4-pro', 'gpt-5.4-mini', 'gpt-5.4-nano',
      'gpt-5.3-codex',
      'gpt-5', 'gpt-5-mini', 'gpt-5-nano',
    ],
  },
  {
    id: 'anthropic', name: 'Anthropic', darkIcon: Claude, lightIcon: Claude,
    models: [
      'claude-fable-5',
      'claude-opus-4-8',
      'claude-sonnet-5',
      'claude-opus-4-7',
      'claude-opus-4-6', 'claude-sonnet-4-6',
      'claude-opus-4-5', 'claude-sonnet-4-5', 'claude-haiku-4-5',
      'claude-opus-4-1',
      'claude-sonnet-4-0', 'claude-opus-4-0',
    ],
  },
  {
    id: 'google', name: 'Google', darkIcon: Gemini, lightIcon: Gemini,
    models: [
      'gemini-3.5-flash',
      'gemini-3.1-pro-preview', 'gemini-3-flash-preview',
      'gemini-3.1-flash-lite',
    ],
  },
  {
    id: 'xai', name: 'Grok', darkIcon: GrokWhite, lightIcon: GrokBlack,
    models: [
      'grok-4.5',
      'grok-4.3', 'grok-build-0.1',
      'grok-4.20', 'grok-4.20-multi-agent',
      'grok-4', 'grok-3-mini',
    ],
  },
  {
    id: 'openrouter', name: 'OpenRouter', darkIcon: OpenRouterWhite, lightIcon: OpenRouterBlack,
    models: [
      'openrouter/fusion',
      'openai/gpt-5.6-sol', 'openai/gpt-5.6-sol-pro',
      'openai/gpt-5.6-terra', 'openai/gpt-5.6-terra-pro',
      'openai/gpt-5.6-luna', 'openai/gpt-5.6-luna-pro',
      'openai/gpt-5.5-pro', 'openai/gpt-5.5',
      'openai/gpt-5.4-pro', 'openai/gpt-5.4', 'openai/gpt-5.4-mini', 'openai/gpt-5.4-nano',
      'openai/gpt-5.3-codex', 'openai/gpt-5.3-chat',
      'openai/gpt-5.2-chat',
      'openai/gpt-5', 'openai/gpt-5-mini', 'openai/gpt-5-nano',
      'google/gemini-3.5-flash',
      'google/gemini-3.1-flash-lite', 'google/gemini-3.1-pro-preview', 'google/gemini-3-flash-preview',
      'anthropic/claude-fable-5',
      'anthropic/claude-opus-4.8', 'anthropic/claude-opus-4.8-fast',
      'anthropic/claude-sonnet-5',
      'anthropic/claude-opus-4.7', 'anthropic/claude-opus-4.7-fast',
      'anthropic/claude-sonnet-4.6', 'anthropic/claude-opus-4.6', 'anthropic/claude-opus-4.5',
      'anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.5',
      'x-ai/grok-4.5', 'x-ai/grok-4.3', 'x-ai/grok-build-0.1', 'x-ai/grok-4.20', 'x-ai/grok-4.20-multi-agent', 'x-ai/grok-4',
      'deepseek/deepseek-v4-pro', 'deepseek/deepseek-v4-flash', 'deepseek/deepseek-v3.2',
      'z-ai/glm-5.2', 'z-ai/glm-5.1', 'z-ai/glm-5v-turbo', 'z-ai/glm-5-turbo', 'z-ai/glm-5', 'z-ai/glm-4.7',
      'moonshotai/kimi-k2.7-code', 'moonshotai/kimi-k2.6', 'moonshotai/kimi-k2.5', 'moonshotai/kimi-k2-thinking',
      'qwen/qwen3.7-max', 'qwen/qwen3.6-max-preview', 'qwen/qwen3.6-plus', 'qwen/qwen3.6-flash',
      'qwen/qwen3.6-27b', 'qwen/qwen3.6-35b-a3b',
      'qwen/qwen3.5-9b', 'qwen/qwen3.5-35b-a3b', 'qwen/qwen3.5-27b',
      'qwen/qwen3.5-122b-a10b', 'qwen/qwen3.5-plus-02-15', 'qwen/qwen3.5-397b-a17b',
      'minimax/minimax-m3', 'minimax/minimax-m2.7', 'minimax/minimax-m2.5',
    ],
  },
];

import type { SelectedModel } from '../../types/workspace';


export interface ImageGenOption {
  id: string;
  name: string;
  darkIcon: string;
  lightIcon: string;
  /** Any configured provider in this list unlocks the option. */
  requiredProviders: string[];
}

export const IMAGE_GEN_OPTIONS: ImageGenOption[] = [
  {
    id: 'gemini',
    name: 'Gemini Image Gen',
    darkIcon: Gemini,
    lightIcon: Gemini,
    requiredProviders: ['google', 'openrouter'],
  },
  {
    id: 'openai',
    name: 'OpenAI Image Gen',
    darkIcon: OpenAIWhite,
    lightIcon: OpenAIBlack,
    requiredProviders: ['openai', 'openrouter'],
  },
  {
    id: 'flux-klein',
    name: 'FLUX.2 Klein',
    darkIcon: BflWhite,
    lightIcon: BflBlack,
    requiredProviders: ['openrouter'],
  },
  {
    id: 'flux-max',
    name: 'FLUX.2 Max',
    darkIcon: BflWhite,
    lightIcon: BflBlack,
    requiredProviders: ['openrouter'],
  },
  {
    id: 'flux-flex',
    name: 'FLUX.2 Flex',
    darkIcon: BflWhite,
    lightIcon: BflBlack,
    requiredProviders: ['openrouter'],
  },
  {
    id: 'seedream',
    name: 'Seedream 4.5',
    darkIcon: Seedream,
    lightIcon: Seedream,
    requiredProviders: ['openrouter'],
  },
];

/** Returns only the image-generation options the user can actually run. */
export const getAvailableImageGenOptions = (providerIds: string[]): ImageGenOption[] =>
  IMAGE_GEN_OPTIONS.filter((opt) => opt.requiredProviders.some((p) => providerIds.includes(p)));

/** Normalizes provider-qualified model ids into shorter labels for the menu UI. */
export const displayModelName = (model: string): string => {
  let name = model;
  if (name.includes('/')) name = name.split('/').pop()!;
  if (name.endsWith(':free')) name = name.slice(0, -5);
  return name;
};

/** Human-readable labels for grouped provider prefixes such as OpenRouter sub-providers. */
export const GROUP_LABELS: Record<string, string> = {
  free: 'Free', paid: 'Paid',
  openai: 'OpenAI', google: 'Google', anthropic: 'Anthropic',
  'x-ai': 'Grok', deepseek: 'DeepSeek', 'z-ai': 'ZhipuAI',
  moonshotai: 'Moonshot', qwen: 'Qwen', minimax: 'MiniMax',
  'meta-llama': 'Meta Llama', mistralai: 'Mistral',
};

/** Returns the provider prefix from a model id when one is present. */
export const getModelGroup = (model: string): string | null =>
  model.includes('/') ? model.split('/')[0] : null;

// Section a model falls under within its provider's list. A provider carrying a
// `freeModels` list (opencode Zen) splits into Free vs Paid; everything else
// groups by the vendor prefix (OpenRouter's "vendor/model"). null = no header.
export const getModelSection = (provider: ModelProvider, model: string): string | null => {
  if (provider.freeModels && provider.freeModels.length) {
    return provider.freeModels.includes(model) ? 'free' : 'paid';
  }
  return getModelGroup(model);
};

/** Per-model capability flags based on official model documentation. */
export const MODEL_CAPABILITIES: Record<string, { reasoning?: true; vision?: true }> = {
  // OpenAI — GPT-5.x: adaptive reasoning + vision across the whole family
  // GPT-5.6 (Sol/Terra/Luna): three-tier family, all reasoning + image input.
  'gpt-5.6-sol': { reasoning: true, vision: true },
  'gpt-5.6-terra': { reasoning: true, vision: true },
  'gpt-5.6-luna': { reasoning: true, vision: true },
  'gpt-5.5': { reasoning: true, vision: true },
  'gpt-5.5-pro': { reasoning: true, vision: true },
  'gpt-5.4': { reasoning: true, vision: true },
  'gpt-5.4-pro': { reasoning: true, vision: true },
  'gpt-5.4-mini': { reasoning: true, vision: true },
  'gpt-5.4-nano': { reasoning: true, vision: true },
  'gpt-5.3-codex': { reasoning: true, vision: true },
  'gpt-5': { reasoning: true, vision: true },
  'gpt-5-mini': { reasoning: true, vision: true },
  'gpt-5-nano': { reasoning: true, vision: true },
  // Anthropic — all Claude 4.x support extended thinking + vision (Fable 5 / 4.8 / 4.7 use adaptive thinking only)
  'claude-fable-5': { reasoning: true, vision: true },
  'claude-opus-4-8': { reasoning: true, vision: true },
  'claude-sonnet-5': { reasoning: true, vision: true },
  'claude-opus-4-7': { reasoning: true, vision: true },
  'claude-opus-4-6': { reasoning: true, vision: true },
  'claude-sonnet-4-6': { reasoning: true, vision: true },
  'claude-opus-4-5': { reasoning: true, vision: true },
  'claude-sonnet-4-5': { reasoning: true, vision: true },
  'claude-haiku-4-5': { reasoning: true, vision: true },
  'claude-opus-4-1': { reasoning: true, vision: true },
  'claude-opus-4-0': { reasoning: true, vision: true },
  'claude-sonnet-4-0': { reasoning: true, vision: true },
  // Google — Gemini 3.x are thinking models with native multimodal input
  'gemini-3.5-flash': { reasoning: true, vision: true },
  'gemini-3.1-pro-preview': { reasoning: true, vision: true },
  'gemini-3.1-flash-lite': { reasoning: true, vision: true },
  'gemini-3-flash-preview': { reasoning: true, vision: true },
  // xAI Grok — all models have reasoning + vision
  // grok-4.3: always-on reasoning + native image/video input. grok-build-0.1: agentic coding model with image input.
  // grok-4.20: 2M context, text+image. grok-4.20-multi-agent: parallel-agent variant (effort maps to agent count).
  // grok-4.5: Opus-class flagship (500K context), text + image/PDF input.
  'grok-4.5': { reasoning: true, vision: true },
  'grok-4.3': { reasoning: true, vision: true },
  'grok-build-0.1': { reasoning: true, vision: true },
  'grok-4.20': { reasoning: true, vision: true },
  'grok-4.20-multi-agent': { reasoning: true, vision: true },
  'grok-4': { reasoning: true, vision: true },
  'grok-3-mini': { reasoning: true },
  // GitHub Copilot (subscription) — bare ids in dot notation, distinct from the
  // dash-form (claude-opus-4-8) and OpenRouter-prefixed (anthropic/…) keys above.
  // Claude 4.x + Gemini are reasoning+vision; gpt-4.1 is a non-reasoning vision model.
  'claude-sonnet-4.6': { reasoning: true, vision: true },
  'claude-sonnet-4.5': { reasoning: true, vision: true },
  'claude-sonnet-4': { reasoning: true, vision: true },
  'claude-opus-4.8': { reasoning: true, vision: true },
  'claude-opus-4.7': { reasoning: true, vision: true },
  'claude-opus-4.6': { reasoning: true, vision: true },
  'claude-opus-4.5': { reasoning: true, vision: true },
  'claude-haiku-4.5': { reasoning: true, vision: true },
  'gemini-2.5-pro': { reasoning: true, vision: true },
  'gpt-4.1': { vision: true },
  // OpenRouter — OpenAI (GPT-5.6 Pro = same model served with reasoning.mode=pro)
  'openai/gpt-5.6-sol': { reasoning: true, vision: true },
  'openai/gpt-5.6-sol-pro': { reasoning: true, vision: true },
  'openai/gpt-5.6-terra': { reasoning: true, vision: true },
  'openai/gpt-5.6-terra-pro': { reasoning: true, vision: true },
  'openai/gpt-5.6-luna': { reasoning: true, vision: true },
  'openai/gpt-5.6-luna-pro': { reasoning: true, vision: true },
  'openai/gpt-5.5-pro': { reasoning: true, vision: true },
  'openai/gpt-5.5': { reasoning: true, vision: true },
  'openai/gpt-5.4-pro': { reasoning: true, vision: true },
  'openai/gpt-5.4': { reasoning: true, vision: true },
  'openai/gpt-5.4-mini': { reasoning: true, vision: true },
  'openai/gpt-5.4-nano': { reasoning: true, vision: true },
  'openai/gpt-5.3-codex': { reasoning: true, vision: true },
  // gpt-5.3-chat / gpt-5.2-chat are non-reasoning chat models via OpenRouter (models.dev) — vision only.
  'openai/gpt-5.3-chat': { vision: true },
  'openai/gpt-5.2-chat': { vision: true },
  'openai/gpt-5': { reasoning: true, vision: true },
  'openai/gpt-5-mini': { reasoning: true, vision: true },
  'openai/gpt-5-nano': { reasoning: true, vision: true },
  // OpenRouter — Google
  'google/gemini-3.5-flash': { reasoning: true, vision: true },
  'google/gemini-3.1-pro-preview': { reasoning: true, vision: true },
  'google/gemini-3.1-flash-lite': { reasoning: true, vision: true },
  'google/gemini-3-flash-preview': { reasoning: true, vision: true },
  // OpenRouter — Anthropic (-fast = OpenRouter priority/throughput routing, same capabilities)
  'anthropic/claude-fable-5': { reasoning: true, vision: true },
  'anthropic/claude-opus-4.8': { reasoning: true, vision: true },
  'anthropic/claude-opus-4.8-fast': { reasoning: true, vision: true },
  'anthropic/claude-sonnet-5': { reasoning: true, vision: true },
  'anthropic/claude-opus-4.7': { reasoning: true, vision: true },
  'anthropic/claude-opus-4.7-fast': { reasoning: true, vision: true },
  'anthropic/claude-sonnet-4.6': { reasoning: true, vision: true },
  'anthropic/claude-opus-4.6': { reasoning: true, vision: true },
  'anthropic/claude-opus-4.5': { reasoning: true, vision: true },
  'anthropic/claude-haiku-4.5': { reasoning: true, vision: true },
  'anthropic/claude-sonnet-4.5': { reasoning: true, vision: true },
  // OpenRouter — xAI
  'x-ai/grok-4.5': { reasoning: true, vision: true },
  'x-ai/grok-4.3': { reasoning: true, vision: true },
  'x-ai/grok-build-0.1': { reasoning: true, vision: true },
  'x-ai/grok-4.20': { reasoning: true, vision: true },
  'x-ai/grok-4.20-multi-agent': { reasoning: true, vision: true },
  'x-ai/grok-4': { reasoning: true, vision: true },
  // OpenRouter — DeepSeek (V4 + V3.2 support thinking mode; text-only)
  'deepseek/deepseek-v4-pro': { reasoning: true },
  'deepseek/deepseek-v4-flash': { reasoning: true },
  'deepseek/deepseek-v3.2': { reasoning: true },
  // OpenRouter — ZhipuAI / Z.ai
  'z-ai/glm-5.2': { reasoning: true },
  'z-ai/glm-5.1': { reasoning: true },
  'z-ai/glm-5v-turbo': { reasoning: true, vision: true },
  'z-ai/glm-5-turbo': { reasoning: true },
  'z-ai/glm-5': { reasoning: true },
  'z-ai/glm-4.7': { reasoning: true },
  // OpenRouter — Moonshot (Kimi K2.7 Code / K2.6 / K2.5: natively multimodal with MoonViT vision encoder)
  'moonshotai/kimi-k2.7-code': { reasoning: true, vision: true },
  'moonshotai/kimi-k2.6': { reasoning: true, vision: true },
  'moonshotai/kimi-k2.5': { reasoning: true, vision: true },
  'moonshotai/kimi-k2-thinking': { reasoning: true },
  // OpenRouter — MiniMax (M3: natively multimodal — text/image/video input)
  'minimax/minimax-m3': { reasoning: true, vision: true },
  'minimax/minimax-m2.7': { reasoning: true },
  'minimax/minimax-m2.5': { reasoning: true },
  // OpenRouter — Qwen 3.7 / 3.6 (max tiers are text-only; flash/plus/dense are multimodal)
  'qwen/qwen3.7-max': { reasoning: true },
  'qwen/qwen3.6-max-preview': { reasoning: true },
  'qwen/qwen3.6-plus': { reasoning: true, vision: true },
  'qwen/qwen3.6-flash': { reasoning: true, vision: true },
  'qwen/qwen3.6-27b': { reasoning: true, vision: true },
  'qwen/qwen3.6-35b-a3b': { reasoning: true, vision: true },
  // OpenRouter — Qwen 3.5 (natively multimodal + reasoning by default)
  'qwen/qwen3.5-9b': { reasoning: true, vision: true },
  'qwen/qwen3.5-35b-a3b': { reasoning: true, vision: true },
  'qwen/qwen3.5-27b': { reasoning: true, vision: true },
  'qwen/qwen3.5-122b-a10b': { reasoning: true, vision: true },
  'qwen/qwen3.5-plus-02-15': { reasoning: true, vision: true },
  'qwen/qwen3.5-397b-a17b': { reasoning: true, vision: true },
};

// Local providers carry live-detected capabilities; cloud models fall back to
// the static map. `tools` is only meaningful for local models (cloud models in
// the picker all support tools, so no badge is shown for them).
export const resolveModelCapabilities = (
  provider: ModelProvider,
  model: string,
): { reasoning?: boolean; vision?: boolean; tools?: boolean } => {
  const detected = provider.capabilities?.[model];
  if (detected) {
    return { reasoning: detected.thinking, vision: detected.vision, tools: detected.tools };
  }
  return getModelCapabilities(model);
};

export const getModelCapabilities = (model: string): { reasoning?: true; vision?: true } =>
  MODEL_CAPABILITIES[model] ?? {};

// Vision capability for a model. Dynamic providers (local Ollama, opencode,
// Copilot) carry detected per-model caps; everything else uses the static map.
// `detectedCaps` is the provider's modelCapabilities entry when present.
export const modelSupportsVision = (model: string, detectedCaps?: LocalModelCapabilities): boolean =>
  detectedCaps ? !!detectedCaps.vision : !!getModelCapabilities(model).vision;

// ── Reasoning effort levels ──

export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const REASONING_EFFORT_LABELS: Record<ReasoningEffort, string> = {
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
};

interface ReasoningEffortConfig {
  levels: ReasoningEffort[];
  default: ReasoningEffort;
}

/** Per-model reasoning effort / variant support across all providers. */
export const MODEL_REASONING_EFFORTS: Record<string, ReasoningEffortConfig> = {
  // ── OpenAI (direct) ── (effort values per models.dev: 5.4/5.5 tiers use 'none', the 5.0 tier uses 'minimal')
  // GPT-5.6 exposes six effort levels; the new 'max' tier is Sol-only (Terra/Luna cap at 'xhigh').
  'gpt-5.6-sol':         { levels: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' },
  'gpt-5.6-terra':       { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'gpt-5.6-luna':        { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'low' },
  'gpt-5.5':             { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'gpt-5.5-pro':         { levels: ['medium', 'high', 'xhigh'], default: 'high' },
  'gpt-5.4':             { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'gpt-5.4-pro':         { levels: ['medium', 'high', 'xhigh'], default: 'high' },
  'gpt-5.4-mini':        { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'gpt-5.4-nano':        { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'low' },
  'gpt-5.3-codex':       { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'gpt-5':               { levels: ['minimal', 'low', 'medium', 'high'], default: 'medium' },
  'gpt-5-mini':          { levels: ['minimal', 'low', 'medium', 'high'], default: 'medium' },
  'gpt-5-nano':          { levels: ['minimal', 'low', 'medium', 'high'], default: 'minimal' },

  // ── Anthropic (direct) ── (effort values per models.dev. Opus 4.5–4.8 expose an effort
  // enum; 4.5-era Sonnet/Haiku and the 4.0/4.1 models reason via budget_tokens only — no
  // effort enum, so they keep the reasoning badge but get no effort selector.)
  'claude-fable-5':      { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'claude-opus-4-8':     { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'claude-sonnet-5':     { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'claude-opus-4-7':     { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'claude-opus-4-6':     { levels: ['low', 'medium', 'high', 'max'], default: 'high' },
  'claude-sonnet-4-6':   { levels: ['low', 'medium', 'high', 'max'], default: 'high' },
  'claude-opus-4-5':     { levels: ['low', 'medium', 'high'], default: 'high' },

  // ── xAI (direct) ── (grok-4.20-multi-agent: effort maps to agent count. grok-4 / grok-4.20 /
  // grok-build-0.1 / grok-3-mini have no effort enum in the catalog → no selector.)
  'grok-4.5':                  { levels: ['none', 'low', 'medium', 'high'], default: 'high' },
  'grok-4.3':                  { levels: ['none', 'low', 'medium', 'high'], default: 'high' },
  'grok-4.20-multi-agent':     { levels: ['low', 'medium', 'high', 'xhigh'], default: 'low' },

  // ── Google (direct) ── (effort values from models.dev: flash tiers accept 'minimal', pro does not)
  'gemini-3.5-flash':              { levels: ['minimal', 'low', 'medium', 'high'], default: 'high' },
  'gemini-3.1-pro-preview':        { levels: ['low', 'medium', 'high'], default: 'high' },
  'gemini-3-flash-preview':        { levels: ['minimal', 'low', 'medium', 'high'], default: 'high' },
  'gemini-3.1-flash-lite':         { levels: ['minimal', 'low', 'medium', 'high'], default: 'minimal' },

  // ── OpenRouter — OpenAI ── (gpt-5.3-chat / gpt-5.2-chat are non-reasoning via OpenRouter → no effort)
  // GPT-5.6 Pro slugs preset a high reasoning.mode, so their floor starts at 'medium'.
  'openai/gpt-5.6-sol':       { levels: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' },
  'openai/gpt-5.6-sol-pro':   { levels: ['medium', 'high', 'xhigh', 'max'], default: 'high' },
  'openai/gpt-5.6-terra':     { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'openai/gpt-5.6-terra-pro': { levels: ['medium', 'high', 'xhigh'], default: 'high' },
  'openai/gpt-5.6-luna':      { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'low' },
  'openai/gpt-5.6-luna-pro':  { levels: ['medium', 'high', 'xhigh'], default: 'high' },
  'openai/gpt-5.5-pro':       { levels: ['medium', 'high', 'xhigh'], default: 'high' },
  'openai/gpt-5.5':           { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'openai/gpt-5.4-pro':       { levels: ['medium', 'high', 'xhigh'], default: 'high' },
  'openai/gpt-5.4':           { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'openai/gpt-5.4-mini':      { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'openai/gpt-5.4-nano':      { levels: ['none', 'low', 'medium', 'high', 'xhigh'], default: 'low' },
  'openai/gpt-5.3-codex':     { levels: ['low', 'medium', 'high', 'xhigh'], default: 'medium' },
  'openai/gpt-5':             { levels: ['minimal', 'low', 'medium', 'high'], default: 'medium' },
  'openai/gpt-5-mini':        { levels: ['minimal', 'low', 'medium', 'high'], default: 'medium' },
  'openai/gpt-5-nano':        { levels: ['minimal', 'low', 'medium', 'high'], default: 'minimal' },

  // ── OpenRouter — Anthropic ── (claude-sonnet-4.5 / claude-haiku-4.5 reason via budget_tokens only → no effort)
  'anthropic/claude-fable-5':       { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'anthropic/claude-opus-4.8':      { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'anthropic/claude-opus-4.8-fast': { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'anthropic/claude-sonnet-5':      { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'anthropic/claude-opus-4.7':      { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'anthropic/claude-opus-4.7-fast': { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' },
  'anthropic/claude-sonnet-4.6': { levels: ['low', 'medium', 'high', 'max'], default: 'high' },
  'anthropic/claude-opus-4.6':   { levels: ['low', 'medium', 'high', 'max'], default: 'high' },
  'anthropic/claude-opus-4.5':   { levels: ['low', 'medium', 'high'], default: 'high' },

  // ── OpenRouter — Google ──
  'google/gemini-3.5-flash':              { levels: ['minimal', 'low', 'medium', 'high'], default: 'high' },
  'google/gemini-3.1-pro-preview':        { levels: ['low', 'medium', 'high'], default: 'high' },
  'google/gemini-3-flash-preview':        { levels: ['minimal', 'low', 'medium', 'high'], default: 'high' },
  'google/gemini-3.1-flash-lite':         { levels: ['minimal', 'low', 'medium', 'high'], default: 'minimal' },

  // ── OpenRouter — xAI ── (only grok-4.5 + grok-4.3 + grok-4.20-multi-agent expose an effort enum via OpenRouter)
  'x-ai/grok-4.5':              { levels: ['none', 'low', 'medium', 'high'], default: 'high' },
  'x-ai/grok-4.3':              { levels: ['none', 'low', 'medium', 'high'], default: 'high' },
  'x-ai/grok-4.20-multi-agent': { levels: ['low', 'high'], default: 'low' },
};

/** Returns reasoning effort config for a model, or null if not supported. */
export const getReasoningEfforts = (model: string): ReasoningEffortConfig | null =>
  MODEL_REASONING_EFFORTS[model] ?? null;

const VALID_EFFORTS = Object.keys(REASONING_EFFORT_LABELS) as ReasoningEffort[];

/** Picks a default from a dynamic level list — flagship convention prefers 'high'. */
const pickEffortDefault = (levels: ReasoningEffort[]): ReasoningEffort =>
  (['high', 'medium', 'low'] as ReasoningEffort[]).find((effort) => levels.includes(effort)) ?? levels[0];

// Dynamic providers (opencode Zen/Go, GitHub Copilot) ship their effort levels
// per model from the backend (models.dev); static/cloud models fall back to the
// MODEL_REASONING_EFFORTS map keyed by model id.
export const resolveReasoningEfforts = (
  dynamicLevels: string[] | undefined,
  model: string,
): ReasoningEffortConfig | null => {
  if (dynamicLevels?.length) {
    const levels = dynamicLevels.filter((effort): effort is ReasoningEffort => VALID_EFFORTS.includes(effort as ReasoningEffort));
    if (levels.length) return { levels, default: pickEffortDefault(levels) };
  }
  return getReasoningEfforts(model);
};

/** Returns the opacity class for the brain icon based on effort level. */
export const getEffortOpacity = (effort: ReasoningEffort): number => {
  switch (effort) {
    case 'none': return 0.2;
    case 'minimal': return 0.3;
    case 'low': return 0.4;
    case 'medium': return 0.6;
    case 'high': return 0.8;
    case 'xhigh': return 1.0;
    case 'max': return 1.0;
  }
};

export const BrainIcon = memo(() => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 508.675 508.675" className="w-3 h-3 shrink-0" fill="#ec4899">
    <path d="m476.33 166.83c-15.447-21.298-45.169-49.85-60.004-62.549-82.334-66.862-174.068-69.959-269.878-25.452-51.92 8.307-88.371 34.517-108.41 77.952-44.501 51.517-53.483 104.823-7.967 157.266 22.655 40.711 60.4 47.48 103.857 28.254 17.786 32.721 50.421 50.922 106.622 38.699 14.118 17.883 39.704 20.286 55.381 20.498l47.589 52.79c3.034 3.366 7.353 5.287 11.884 5.287h33.519c10.321 0 17.968-9.654 15.562-19.721l-4.344-18.167c80.224-16.865 123.049-88.791 87.503-130.539 32.828-39.658 25.838-87.707-11.314-124.318zm-22.622 113.467c-8.05 7.153-6.885 20.129 2.419 25.692 34.233 20.465-8.188 79.883-77.139 86.609-9.666.943-16.261 10.216-14.008 19.646l3.665 15.33h-6.124l-47.605-52.808c-3.036-3.368-7.355-5.287-11.884-5.287-12.829 0-35.21.116-39.304-12.041-2.707-8.044-11.224-12.568-19.408-10.322-33.556 9.232-65.278 10.857-82.042-19.625 25.313-16.866 36.12-42.278 27.032-65.934-3.169-8.249-12.423-12.37-20.674-9.198-8.249 3.169-12.367 12.425-9.198 20.673 5.315 13.837-11.465 26.171-21.898 31.889-2.307 1.264-37.199 21.412-56.815 14.354-9.099-3.274-20.953-19.389-25.49-25.066-21.025-23.7-29.532-48.311-18.004-77.55 11.059 27.946 36.149 44.674 65.11 44.674 8.836 0 16-7.163 16-16s-7.164-16-16-16c-31.114 0-45.076-32.794-35.846-57.815 15.486-34.623 43.573-54.653 85.817-61.209 15.109.379 19.057 7.957 24.898 16.334 5.023 7.215 14.987 9.062 22.273 3.989 7.252-5.049 9.038-15.021 3.989-22.272-2.65-3.805-5.635-8.637-10.697-13.765 38.551-13.147 74.861-16.7 109.156-10.596-21.549 21.817-30.656 51.397-26.483 87.187.95 8.148 7.864 14.148 15.873 14.148 9.61 0 17.019-8.365 15.912-17.855-3.922-33.628 6.371-56.872 32.304-72.602 17.54 7.123 34.528 17.017 51.001 29.677-1.914 10.064-7.123 16.848-16.313 21.508-7.881 3.996-11.03 13.625-7.034 21.506 4.016 7.921 13.662 11.013 21.506 7.035 12.635-6.407 21.965-15.696 27.75-27.443 12.01 11.774 23.737 25.123 35.196 40.059 3.132 4.084 25.591 22.364 24.998 49.8-.331 15.273-8.262 30.237-22.933 43.278z"/>
    <path d="m358.633 278.057c12.369-33.343 7.406-70.82-23.468-87.202-7.808-4.143-17.492-1.171-21.633 6.635-4.142 7.806-1.171 17.491 6.635 21.633 15.175 8.052 14.542 29.122 9.177 45.7-34.94-10.244-65.919-.665-79.923 25.198-4.208 7.771-1.319 17.48 6.452 21.688 7.771 4.204 17.48 1.319 21.688-6.452 17.291-31.941 93.227 3.629 87.619 35.145-1.74 9.772 5.763 18.807 15.771 18.807 7.608 0 14.354-5.447 15.734-13.199 4.889-27.472-13.261-52.298-38.052-67.953z"/>
    <path d="m265.007 229.091c8.045-3.654 11.605-13.139 7.952-21.184-3.653-8.046-13.137-11.607-21.184-7.953-6.697 3.042-14.871-3.167-20.678-11.741 8.104-11.337 10.648-24.621 6.496-37.716-2.671-8.424-11.663-13.084-20.088-10.416-8.423 2.672-13.086 11.665-10.415 20.088 3.194 10.072-12.72 18.436-14.544 19.356-13.853 6.987-28.452 6.347-32.25 1.107-5.186-7.155-15.19-8.749-22.345-3.565-7.155 5.187-8.75 15.19-3.564 22.345 15.659 21.604 47.856 20.83 71.84 9.04 14.541 19.862 36.936 30.556 58.78 20.639z"/>
    <path d="m429.604 218.124-25.318 4.926c-8.674 1.688-14.338 10.087-12.649 18.761 1.692 8.7 10.115 14.334 18.761 12.649l25.318-4.926c8.674-1.688 14.338-10.087 12.649-18.761-1.688-8.674-10.091-14.34-18.761-12.649z"/>
  </svg>
));

// Agentic = the model acts on your behalf / drives tools autonomously. A robot
// head is the cross-industry convention for "agent" (Material smart_toy, Lucide
// bot, Phosphor robot). Square eyes (not round) keep it distinct from the
// vision eye badge. Amber matches the "Agentic" accent.
export const AgenticIcon = memo(() => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="w-3 h-3 shrink-0" fill="#f59e0b" fillRule="evenodd">
    <path d="M11 1.5a1 1 0 0 1 2 0V4h1.5A5.5 5.5 0 0 1 20 9.5v6a5.5 5.5 0 0 1-5.5 5.5h-5A5.5 5.5 0 0 1 4 15.5v-6A5.5 5.5 0 0 1 9.5 4H11V1.5zM8.4 10.5a1 1 0 0 0-1 1v1.2a1 1 0 0 0 1 1h1.1a1 1 0 0 0 1-1v-1.2a1 1 0 0 0-1-1zm6.1 0a1 1 0 0 0-1 1v1.2a1 1 0 0 0 1 1h1.1a1 1 0 0 0 1-1v-1.2a1 1 0 0 0-1-1z" />
  </svg>
));

// Chat = plain conversational model (no tools/vision/reasoning). A speech
// bubble, muted gray to match the neutral "Chat" treatment. Shown only for
// local models that have no other capability badge.
export const ChatIcon = memo(() => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="w-3 h-3 shrink-0" fill="#9ca3af">
    <path d="M12 3C6.5 3 2 6.58 2 11c0 2.05.97 3.92 2.57 5.33-.13 1.1-.55 2.1-1.2 2.92-.27.34-.03.84.4.8 1.6-.13 3.06-.66 4.28-1.5 1.2.42 2.53.65 3.95.65 5.5 0 10-3.58 10-8s-4.5-8-10-8zm-4 9a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4zm4 0a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4zm4 0a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4z"/>
  </svg>
));

export const EyeIcon = memo(() => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" className="w-3 h-3 shrink-0" fill="#a855f7">
    <path clipRule="evenodd" fillRule="evenodd" d="m460.465 264.803c-41.315 74.193-119.667 120.282-204.438 120.282-84.826 0-163.177-46.089-204.493-120.282-3.182-5.761-3.182-11.851 0-17.607 41.316-74.192 119.667-120.276 204.493-120.276 84.771 0 163.122 46.084 204.438 120.276 3.238 5.756 3.238 11.846 0 17.607zm26.392-32.317c-46.638-83.767-135.085-135.798-230.83-135.798-95.8 0-184.247 52.031-230.885 135.798-8.34 14.946-8.34 32.081 0 47.016 46.638 83.767 135.085 135.809 230.885 135.809 95.745 0 184.192-52.042 230.83-135.809 8.34-14.934 8.34-32.07 0-47.016zm-230.83 85.528c34.183 0 62.001-27.818 62.001-62.017s-27.818-62.017-62.001-62.017c-34.238 0-62.056 27.818-62.056 62.017s27.819 62.017 62.056 62.017zm0-154.266c-50.918 0-92.288 41.387-92.288 92.25 0 50.874 41.371 92.244 92.288 92.244 50.863 0 92.233-41.371 92.233-92.244 0-50.863-41.37-92.25-92.233-92.25z"/>
  </svg>
));

interface ModelSelectMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectModel: (selection: SelectedModel) => void;
  selectedModel?: SelectedModel | null;
  availableProviderIds?: string[];
  /** Dynamic providers from saved local endpoints (Ollama etc.) — appended after cloud providers. */
  localProviders?: ModelProvider[];
  selectedImageModel?: string | null;
  onSelectImageModel?: (imageModelId: string) => void;
}

const ModelSelectMenu = ({ isOpen, onClose, onSelectModel, selectedModel, availableProviderIds, localProviders, selectedImageModel, onSelectImageModel }: ModelSelectMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isMobile = useIsMobile();
  const menuRef = useRef<HTMLDivElement>(null);
  const [hoveredProvider, setHoveredProvider] = useState<string | null>(null);
  const [activeProvider, setActiveProvider] = useState<string | null>(null);
  const [subMenuStyle, setSubMenuStyle] = useState<React.CSSProperties>({});
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverWithDelay = useCallback(() => {
    hoverTimeoutRef.current = setTimeout(() => setHoveredProvider(null), 100);
  }, []);

  const keepHover = useCallback((providerId: string) => {
    if (hoverTimeoutRef.current) { clearTimeout(hoverTimeoutRef.current); hoverTimeoutRef.current = null; }
    setHoveredProvider(providerId);
  }, []);

  // Position desktop hover menus in viewport coordinates so they are not clipped by parent overflow.
  const handleProviderHover = useCallback((providerId: string, e: React.MouseEvent<HTMLDivElement>) => {
    if (hoverTimeoutRef.current) { clearTimeout(hoverTimeoutRef.current); hoverTimeoutRef.current = null; }
    setHoveredProvider(providerId);
    const menuRect = menuRef.current?.getBoundingClientRect();
    const rowRect = e.currentTarget.getBoundingClientRect();
    if (!menuRect) return;

    const gap = 4;
    const edgePad = 8;

    const style: React.CSSProperties = {
      position: 'fixed',
      width: 208,
      zIndex: 9999,
    };

    const spaceRight = window.innerWidth - menuRect.right;
    if (spaceRight >= 208 + gap) {
      style.left = menuRect.right + gap;
    } else {
      style.left = Math.max(edgePad, menuRect.left - 208 - gap);
    }

    const titleBarHeight = 40;
    const bottomVal = window.innerHeight - rowRect.bottom;
    const availableHeight = window.innerHeight - bottomVal - titleBarHeight;
    if (availableHeight >= 80) {
      style.bottom = bottomVal;
      style.maxHeight = Math.min(288, availableHeight);
    } else {
      style.top = Math.max(titleBarHeight, rowRect.top);
      style.maxHeight = Math.min(288, window.innerHeight - rowRect.top - edgePad);
    }

    setSubMenuStyle(style);
  }, []);

  // The submenu lives in a portal, so outside-click detection has to account for both roots.
  useEffect(() => {
    if (!isOpen || isMobile) return;

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) {
        const closest = (e.target as HTMLElement).closest?.('[data-model-submenu]');
        if (!closest) onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, isMobile, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setHoveredProvider(null);
      setActiveProvider(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]/10' : 'border-[#C0B6B6]/10';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-accent-dark-tint' : 'hover:bg-accent-tint';
  const hoverBg = isDark ? 'bg-accent-dark-surface' : 'bg-accent-tint';

  // Featured cloud providers now arrive pre-built in localProviders (enriched from
  // the backend models.dev catalog: full model list + capability badges), so render
  // that list directly. We no longer filter the static MODEL_PROVIDERS here — that
  // only carried the old hardcoded subset. availableProviderIds is kept solely for
  // image-gen gating below. When nothing is configured localProviders is empty, so
  // the "Add an API key in Settings" empty state still renders correctly.
  const filteredProviders = [...(localProviders ?? [])];

  const imageGenOptions = getAvailableImageGenOptions(availableProviderIds || []);
  const showImageGenSelector = imageGenOptions.length >= 2 && !!onSelectImageModel;

  if (filteredProviders.length === 0) {
    if (isMobile) {
      return (
        <>
          <div className="fixed inset-0 bg-black/50 z-70" onClick={onClose} />
          <div className={`
            fixed bottom-0 left-0 right-0 z-75 rounded-t-2xl overflow-hidden
            ${containerBg} border-t-[0.5px] ${borderColor} animate-slide-up
          `}>
            <div className="flex justify-center pt-3 pb-1">
              <div className={`w-10 h-1 rounded-full ${isDark ? 'bg-white/20' : 'bg-black/20'}`} />
            </div>
            <div className="px-4 py-6 pb-10">
              <p className={`text-sm font-family-satoshi text-center ${textColor} opacity-60`}>
                Add an API key in Settings to select a model
              </p>
            </div>
          </div>
        </>
      );
    }

    return (
      <div ref={menuRef} className={`
        absolute bottom-15 right-0 w-52 z-50 rounded-xl overflow-visible
        flex flex-col shadow-lg border-[0.5px] p-4
        ${containerBg} ${borderColor}
      `}>
        <p className={`text-xs font-family-satoshi text-center ${textColor} opacity-60`}>
          Add an API key in Settings to select a model
        </p>
      </div>
    );
  }

  // Mobile collapses provider and model selection into a two-step bottom sheet.
  if (isMobile) {
    const singleProvider = filteredProviders.length === 1 ? filteredProviders[0] : null;

    const isImageGenView = activeProvider === '__image_gen__';
    const currentProvider = (activeProvider && !isImageGenView)
      ? filteredProviders.find(p => p.id === activeProvider) || null
      : singleProvider;

    const showModels = !isImageGenView && currentProvider && currentProvider.models && currentProvider.models.length > 0;
    const showProviders = !showModels && !isImageGenView;

    return (
      <>
        <div className="fixed inset-0 bg-black/50 z-70" onClick={onClose} />

        <div className={`
          fixed bottom-0 left-0 right-0 z-75 rounded-t-2xl overflow-hidden
          ${containerBg} border-t-[0.5px] ${borderColor} animate-slide-up
        `}>
          <div className="flex justify-center pt-3 pb-1">
            <div className={`w-10 h-1 rounded-full ${isDark ? 'bg-white/20' : 'bg-black/20'}`} />
          </div>

          <div className="flex items-center justify-between px-4 pb-2">
            <div className="flex items-center gap-2">
              {(showModels || isImageGenView) && !singleProvider && (
                <button
                  onClick={() => setActiveProvider(null)}
                  className="p-1 cursor-pointer opacity-60 hover:opacity-100 transition-opacity"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" className={textColor}>
                    <path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
              {showModels && (
                <img
                  src={isDark ? currentProvider!.darkIcon : currentProvider!.lightIcon}
                  alt=""
                  className={currentProvider!.id.startsWith('opencode') ? 'w-4 h-4' : 'w-5 h-5'}
                />
              )}
              {isImageGenView && (
                <img
                  src={isDark ? ImageGenWhite : ImageGenBlack}
                  alt=""
                  className="w-5 h-5"
                />
              )}
              <span className={`text-sm font-medium font-family-satoshi ${textColor}`}>
                {isImageGenView ? 'Image Gen' : showModels ? currentProvider!.name : 'Select Provider'}
              </span>
            </div>
            <button onClick={onClose} className="p-1 cursor-pointer opacity-60 hover:opacity-100 transition-opacity">
              <svg width="16" height="16" viewBox="0 0 16 16" className={textColor}>
                <line stroke="currentColor" strokeWidth="1.5" x1="2" y1="2" x2="14" y2="14" />
                <line stroke="currentColor" strokeWidth="1.5" x1="14" y1="2" x2="2" y2="14" />
              </svg>
            </button>
          </div>

          <div className={`border-b-[0.5px] ${borderColor}`} />

          <div className="max-h-[60vh] overflow-y-auto custom-scrollbar pb-6">
            {isImageGenView ? (
              imageGenOptions.map((opt) => {
                const isSelected = selectedImageModel === opt.id;
                const icon = isDark ? opt.darkIcon : opt.lightIcon;
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      onSelectImageModel?.(opt.id);
                      onClose();
                    }}
                    className={`
                      w-full px-4 py-3 rounded-lg flex items-center gap-3 text-left text-sm font-family-satoshi transition-colors cursor-pointer
                      ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                    `}
                  >
                    <img src={icon} alt={opt.name} className="w-5 h-5" />
                    <span>{opt.name}</span>
                  </button>
                );
              })
            ) : showProviders ? (
              <>
                {filteredProviders.map((provider) => {
                  const icon = isDark ? provider.darkIcon : provider.lightIcon;
                  const hasModels = provider.models && provider.models.length > 0;

                  return (
                    <button
                      key={provider.id}
                      onClick={() => {
                        if (hasModels) {
                          setActiveProvider(provider.id);
                        } else {
                          onSelectModel({ providerId: provider.id, modelName: provider.name });
                          onClose();
                        }
                      }}
                      className={`
                        w-full px-4 py-3 rounded-lg flex items-center gap-3 transition-colors text-sm font-family-satoshi
                        ${textColor} ${hoverColor} cursor-pointer
                      `}
                    >
                      {/* opencode's glyph has no internal padding, so it reads larger
                          than the other provider icons at the same box — nudge it down. */}
                      <img src={icon} alt={provider.name} className={provider.id.startsWith('opencode') ? 'w-4 h-4' : 'w-5 h-5'} />
                      <span className="flex-1 text-left">{provider.name}</span>
                      {hasModels && (
                        <svg className="w-4 h-4 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                      )}
                    </button>
                  );
                })}

                {showImageGenSelector && (
                  <>
                    <button
                      onClick={() => setActiveProvider('__image_gen__')}
                      className={`
                        w-full px-4 py-3 rounded-lg flex items-center gap-3 transition-colors text-sm font-family-satoshi
                        ${textColor} ${hoverColor} cursor-pointer
                      `}
                    >
                      <img src={isDark ? ImageGenWhite : ImageGenBlack} alt="Image Gen" className="w-5 h-5" />
                      <span className="flex-1 text-left">Image Gen</span>
                      <svg className="w-4 h-4 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  </>
                )}
              </>
            ) : (
              (() => {
                let lastGroup: string | null | undefined = undefined;
                return currentProvider!.models!.map((model) => {
                  const isSelected = selectedModel?.providerId === currentProvider!.id && selectedModel?.modelName === model;
                  const group = getModelSection(currentProvider!, model);
                  const showHeader = group !== null && group !== lastGroup;
                  lastGroup = group;
                  const caps = resolveModelCapabilities(currentProvider!, model);

                  return (
                    <div key={model}>
                      {showHeader && (
                        <div className={`px-4 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider font-family-satoshi ${textColor} opacity-40`}>
                          {GROUP_LABELS[group!] || group}
                        </div>
                      )}
                      <button
                        onClick={() => {
                          onSelectModel({ providerId: currentProvider!.id, modelName: model });
                          onClose();
                        }}
                        className={`
                          w-full px-4 py-3 rounded-lg text-left text-sm font-family-satoshi transition-colors cursor-pointer flex items-center gap-1.5
                          ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                        `}
                      >
                        <FadeClip className="flex-1 min-w-0">{displayModelName(model)}</FadeClip>
                        {isPlainLocalChat(currentProvider!, model, caps) && <ChatIcon />}
                        {caps.tools && <AgenticIcon />}
                        {caps.reasoning && <BrainIcon />}
                        {caps.vision && <EyeIcon />}
                      </button>
                    </div>
                  );
                });
              })()
            )}
          </div>
        </div>
      </>
    );
  }

  // Desktop keeps providers in the root menu and uses hover submenus for model lists.
  const providerCount = filteredProviders.length;
  const singleProvider = providerCount === 1 ? filteredProviders[0] : null;

  if (singleProvider && singleProvider.models && singleProvider.models.length > 0) {
    let lastGroupSingle: string | null | undefined = undefined;
    return (
      <div ref={menuRef} className={`
        absolute bottom-15 right-0 w-52 z-50 rounded-xl overflow-hidden overflow-y-auto max-h-72 custom-scrollbar
        flex flex-col py-1.5 px-1.5 shadow-lg border-[0.5px]
        ${containerBg} ${borderColor}
      `}>
        {singleProvider.models.map((model) => {
          const isSelected = selectedModel?.providerId === singleProvider.id && selectedModel?.modelName === model;
          const group = getModelSection(singleProvider, model);
          const showHeader = group !== null && group !== lastGroupSingle;
          lastGroupSingle = group;
          const caps = resolveModelCapabilities(singleProvider, model);

          return (
            <div key={model}>
              {showHeader && (
                <div className={`px-2 pt-2.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider font-family-satoshi ${textColor} opacity-40`}>
                  {GROUP_LABELS[group!] || group}
                </div>
              )}
              <button
                onClick={() => {
                  onSelectModel({ providerId: singleProvider.id, modelName: model });
                  onClose();
                }}
                className={`
                  w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer flex items-center gap-1
                  ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                `}
                title={model}
              >
                <FadeClip className="flex-1 min-w-0">{displayModelName(model)}</FadeClip>
                {isPlainLocalChat(singleProvider, model, caps) && <ChatIcon />}
                {caps.tools && <AgenticIcon />}
                {caps.reasoning && <BrainIcon />}
                {caps.vision && <EyeIcon />}
              </button>
            </div>
          );
        })}
      </div>
    );
  }

  // Render hover submenus in a portal so parent overflow never clips them.
  const isHoveringImageGen = hoveredProvider === '__image_gen__';
  const hoveredProviderData = (hoveredProvider && !isHoveringImageGen)
    ? filteredProviders.find(p => p.id === hoveredProvider)
    : null;
  const showSubMenu = hoveredProviderData?.models && hoveredProviderData.models.length > 0;

  const subMenuPortal = (showSubMenu || isHoveringImageGen) ? createPortal(
    <div
      data-model-submenu
      style={subMenuStyle}
      className={`
        rounded-xl overflow-hidden overflow-y-auto flex flex-col py-1.5 px-1.5 shadow-lg border-[0.5px] custom-scrollbar
        ${containerBg} ${borderColor}
      `}
      onMouseEnter={() => keepHover(isHoveringImageGen ? '__image_gen__' : hoveredProviderData!.id)}
      onMouseLeave={clearHoverWithDelay}
    >
      {isHoveringImageGen ? (
        imageGenOptions.map((opt) => {
          const isSelected = selectedImageModel === opt.id;
          const optIcon = isDark ? opt.darkIcon : opt.lightIcon;
          return (
            <button
              key={opt.id}
              onClick={() => {
                onSelectImageModel?.(opt.id);
                onClose();
              }}
              className={`
                w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 text-left text-xs font-family-satoshi transition-colors cursor-pointer
                ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
              `}
            >
              <img src={optIcon} alt={opt.name} className="w-4 h-4 shrink-0" />
              <FadeClip className="flex-1 min-w-0">{opt.name}</FadeClip>
            </button>
          );
        })
      ) : (
        (() => {
          let lastGroupHover: string | null | undefined = undefined;
          return hoveredProviderData!.models!.map((model) => {
            const isSelected = selectedModel?.providerId === hoveredProviderData!.id && selectedModel?.modelName === model;
            const group = getModelSection(hoveredProviderData!, model);
            const showHeader = group !== null && group !== lastGroupHover;
            lastGroupHover = group;
            const caps = resolveModelCapabilities(hoveredProviderData!, model);

            return (
              <div key={model}>
                {showHeader && (
                  <div className={`px-2 pt-2.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider font-family-satoshi ${textColor} opacity-40`}>
                    {GROUP_LABELS[group!] || group}
                  </div>
                )}
                <button
                  onClick={() => {
                    onSelectModel({ providerId: hoveredProviderData!.id, modelName: model });
                    onClose();
                  }}
                  className={`
                    w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer flex items-center gap-1
                    ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                  `}
                  title={model}
                >
                  <FadeClip className="flex-1 min-w-0">{displayModelName(model)}</FadeClip>
                  {isPlainLocalChat(hoveredProviderData!, model, caps) && <ChatIcon />}
                  {caps.tools && <AgenticIcon />}
                  {caps.reasoning && <BrainIcon />}
                  {caps.vision && <EyeIcon />}
                </button>
              </div>
            );
          });
        })()
      )}
    </div>,
    document.body,
  ) : null;

  return (
    <>
      <div ref={menuRef} className={`
        absolute bottom-15 right-0 w-44 z-50 rounded-xl overflow-y-auto max-h-72 custom-scrollbar
        flex flex-col py-1.5 px-1.5 shadow-lg border-[0.5px]
        ${containerBg} ${borderColor}
      `}>
        {filteredProviders.map((provider) => {
          const icon = isDark ? provider.darkIcon : provider.lightIcon;
          const hasModels = provider.models && provider.models.length > 0;
          return (
            <div
              key={provider.id}
              className="relative"
              onMouseEnter={(e) => hasModels ? handleProviderHover(provider.id, e) : keepHover(provider.id)}
              onMouseLeave={clearHoverWithDelay}
            >
              <button
                onClick={() => {
                  if (!hasModels) {
                    onSelectModel({ providerId: provider.id, modelName: provider.name });
                    onClose();
                  }
                }}
                className={`
                  w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
                  ${textColor} ${hoverColor} cursor-pointer
                `}
              >
                {/* opencode's glyph has no internal padding, so it reads larger
                    than the other provider icons at the same box — nudge it down. */}
                <img src={icon} alt={provider.name} className={provider.id.startsWith('opencode') ? 'w-3 h-3' : 'w-4 h-4'} />
                <span className="flex-1 text-left">{provider.name}</span>
                {hasModels && (
                  <svg className="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                )}
              </button>
            </div>
          );
        })}

        {showImageGenSelector && (
          <>
            <div
              className="relative"
              onMouseEnter={(e) => handleProviderHover('__image_gen__', e)}
              onMouseLeave={clearHoverWithDelay}
            >
              <button
                className={`
                  w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
                  ${textColor} ${hoverColor} cursor-pointer
                `}
              >
                <img src={isDark ? ImageGenWhite : ImageGenBlack} alt="Image Gen" className="w-4 h-4" />
                <span className="flex-1 text-left">Image Gen</span>
                <svg className="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </>
        )}
      </div>
      {subMenuPortal}
    </>
  );
};

export default memo(ModelSelectMenu);
