// config/modelConfig.ts
// Model-specific configurations to prevent empty responses from thinking models

import { listLocalEndpoints } from '../services/storage/localEndpoints.js';
import { LOCAL_MODEL_DEFAULT_CONTEXT, LOCAL_MODEL_DEFAULT_OUTPUT } from '../services/providers/localModels.js';

export interface ModelOptions {
  thinkingBudget?: number;      // Gemini 2.5 models (token count)
  thinkingLevel?: string;       // Gemini 3 models ('low' | 'medium' | 'high')
  thinking?: {                  // Anthropic Claude models
    type: 'enabled' | 'disabled';
    budgetTokens?: number;
  };
  [key: string]: any;           // Allow other provider-specific options
}

export interface ModelConfig {
  options: ModelOptions;
  // SDK-level model metadata (for providers without built-in definitions)
  tool_call?: boolean;
  reasoning?: boolean;
  attachment?: boolean;
  temperature?: boolean;
  limit?: { context: number; output: number };
}

// Thinking/reasoning options removed — now controlled per-request via the
// `variant` field in session.prompt() (set by the frontend reasoning effort selector).
//
// Models NOT in the OpenCode SDK's built-in list MUST have an entry here,
// otherwise the SDK throws ProviderModelNotFoundError.
const MODEL_CONFIGS: Record<string, ModelConfig> = {
  // OpenAI GPT-5.6 (Sol/Terra/Luna, Jul 9 2026) — brand new, so not yet in the
  // live models.dev catalog the SDK resolves against; declare explicitly (native +
  // OpenRouter, incl. the -pro reasoning-mode slugs) to avoid ProviderModelNotFoundError.
  // 1.05M context / 128K output; reasoning models that reject sampling params, so
  // temperature is disabled. Text + image input (attachment).
  'gpt-5.6-sol': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'gpt-5.6-terra': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'gpt-5.6-luna': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'openai/gpt-5.6-sol': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'openai/gpt-5.6-sol-pro': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'openai/gpt-5.6-terra': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'openai/gpt-5.6-terra-pro': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'openai/gpt-5.6-luna': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  'openai/gpt-5.6-luna-pro': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: false,
    limit: { context: 1050000, output: 131072 },
  },
  // xAI Grok 4.5 (Jul 8 2026) — Opus-class flagship, 500K context, text + image/PDF
  // input. Brand new → declare explicitly (native + OpenRouter). Grok accepts
  // sampling params, so temperature is enabled.
  'grok-4.5': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: true,
    limit: { context: 500000, output: 65536 },
  },
  'x-ai/grok-4.5': {
    options: {}, tool_call: true, reasoning: true, attachment: true, temperature: true,
    limit: { context: 500000, output: 65536 },
  },
  // xAI Grok Build 0.1 — agentic coding model (May 2026), not yet in the SDK's
  // built-in list. 256K context, accepts text + image input. Listed for both the
  // native xAI provider and the OpenRouter passthrough.
  'grok-build-0.1': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 262144, output: 131072 },
  },
  'x-ai/grok-build-0.1': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 262144, output: 131072 },
  },
  // xAI Grok 4.20 multi-agent — parallel-agent variant (2M context). Effort maps to
  // agent count (low/med = 4, high/xhigh = 16). Listed native + OpenRouter.
  'grok-4.20-multi-agent': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 2097152, output: 65536 },
  },
  'x-ai/grok-4.20-multi-agent': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 2097152, output: 65536 },
  },
  // Moonshot Kimi K2 Thinking — dedicated reasoning model (256K context).
  'moonshotai/kimi-k2-thinking': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  // Moonshot Kimi K2.7 Code — coding-focused (256K context). Per the OpenRouter
  // model card: text+image input, tool calling + reasoning, temperature.
  'moonshotai/kimi-k2.7-code': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  // OpenRouter Fusion — multi-model deliberation router (1M context). Text-only
  // and advertises no sampling/tool params, so temperature + tools are disabled
  // (sending them errors): it answers/deliberates, it does not drive tools.
  'openrouter/fusion': {
    options: {},
    tool_call: false,
    reasoning: false,
    attachment: false,
    temperature: false,
    limit: { context: 1000000, output: 32768 },
  },
  // entry. Adaptive-thinking only and rejects sampling params, so temperature
  // is disabled (same request surface as Opus 4.7/4.8).
  // Anthropic Opus -fast — OpenRouter priority/throughput routing variants of the
  // base Opus models (same 1M-context capabilities), not in the SDK's built-in list.
  // Opus 4.7+ rejects non-default temperature, so temperature is disabled.
  'anthropic/claude-opus-4.8-fast': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 65536 },
  },
  // Claude Fable 5 — Anthropic's newest flagship (Mythos-class, a tier above Opus).
  // Brand new, so not in the bundled opencode's built-in catalog; declare it
  // explicitly (native + OpenRouter) to avoid ProviderModelNotFoundError. Same
  // 1M-context / 64k-output surface as Opus 4.8; adaptive-thinking only and rejects
  // sampling params (same request surface as Opus 4.7/4.8), so temperature is disabled.
  'claude-fable-5': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 65536 },
  },
  'anthropic/claude-fable-5': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 65536 },
  },
  // Claude Sonnet 5 (launched Jun 30 2026) — brand-new flagship Sonnet, may not
  // yet be in the bundled opencode's built-in catalog, so declare it explicitly
  // (native + OpenRouter) to avoid ProviderModelNotFoundError. 1M context, 128k
  // output; adaptive-thinking only and rejects sampling params (same request
  // surface as Opus 4.7/4.8), so temperature is disabled.
  'claude-sonnet-5': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 131072 },
  },
  'anthropic/claude-sonnet-5': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 131072 },
  },
  'anthropic/claude-opus-4.7-fast': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 65536 },
  },
  // Qwen 3.7 / 3.6 family (Apr–May 2026). Mirrors the qwen3.5 entries below;
  // max tiers are 1M / text-focused, dense + flash/plus tiers are multimodal.
  'qwen/qwen3.7-max': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 1048576, output: 32768 },
  },
  'qwen/qwen3.6-max-preview': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.6-plus': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 1048576, output: 32768 },
  },
  'qwen/qwen3.6-flash': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 1048576, output: 32768 },
  },
  'qwen/qwen3.6-27b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.6-35b-a3b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-9b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-27b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-35b-a3b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-122b-a10b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  // Zhipu/Z.ai GLM 5.2 — flagship reasoning model, not yet in the SDK's
  // built-in list. Text in, tool calling + reasoning, temperature.
  'z-ai/glm-5.2': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 202752, output: 131072 },
  },
  'z-ai/glm-5v-turbo': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 202752, output: 131072 },
  },
};

export const PROVIDER_MODEL_MAP: Record<string, string[]> = {
  google: [
    'gemini-3.5-flash',
    'gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite',
  ],
  anthropic: [
    'claude-fable-5',
    'claude-opus-4-8',
    'claude-sonnet-5',
    'claude-opus-4-7',
    'claude-opus-4-6', 'claude-sonnet-4-6',
    'claude-opus-4-5', 'claude-sonnet-4-5', 'claude-haiku-4-5',
    'claude-opus-4-1',
    'claude-sonnet-4-0', 'claude-opus-4-0',
  ],
  openai: [
    'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
    'gpt-5.5', 'gpt-5.5-pro',
    'gpt-5.4', 'gpt-5.4-pro', 'gpt-5.4-mini', 'gpt-5.4-nano',
    'gpt-5.3-codex',
    'gpt-5', 'gpt-5-mini', 'gpt-5-nano',
  ],
  xai: [
    'grok-4.5', 'grok-4.3', 'grok-build-0.1',
    'grok-4.20', 'grok-4.20-multi-agent',
    'grok-4', 'grok-3-mini',
  ],
  // GitHub Copilot subscription (OAuth). opencode's Copilot catalog is DYNAMIC
  // (fetched from the Copilot API post-auth): the models appear in /config/providers
  // but opencode throws ProviderModelNotFoundError when you PROMPT them unless they
  // are explicitly declared in the session config. So unlike openai/xai (static,
  // built-in models that resolve without declaring), Copilot's models MUST be
  // listed here AND emitted into the provider config (see buildProviderModelConfig).
  // These ids are read from the live Copilot catalog; keep in sync with the
  // frontend SUB_STATIC_MODELS fallback.
  'github-copilot': [
    'claude-sonnet-4.6', 'claude-sonnet-4.5', 'claude-sonnet-4',
    'claude-opus-4.8', 'claude-opus-4.7', 'claude-opus-4.6', 'claude-opus-4.5',
    'claude-haiku-4.5',
    'gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5-mini', 'gpt-4.1',
    'gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-3.5-flash',
  ],
  openrouter: [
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
};

interface ProviderConfigEntry {
  models: Record<string, any>;
  npm?: string;
  name?: string;
  options?: Record<string, unknown>;
}

// Ollama serves models at a 4096-token context by default and its OpenAI-compat
// /v1 endpoint ignores every num_ctx override — the agent harness alone fills
// that, generation gets cut off mid-answer. The native-API provider package
// (ollama-ai-provider-v2, auto-installed by the opencode binary on first use)
// honors per-request `options.num_ctx`, so Ollama endpoints route through it.
// Ceiling keeps KV-cache RAM bounded on big models; floor covers models whose
// context introspection failed.
const OLLAMA_NUM_CTX_CEILING = 16384;
const OLLAMA_NUM_CTX_FALLBACK = 8192;

// Saved local endpoints become custom opencode providers. Ollama gets the
// native provider (for num_ctx); LM Studio/llama.cpp manage their context
// server-side, so plain @ai-sdk/openai-compatible suffices there.
const buildLocalProviderConfig = (username?: string): Record<string, ProviderConfigEntry> => {
  if (!username) return {};

  const config: Record<string, ProviderConfigEntry> = {};
  for (const endpoint of listLocalEndpoints(username)) {
    const isOllama = endpoint.kind === 'ollama';
    const models: Record<string, any> = {};
    for (const model of endpoint.models) {
      const ollamaNumCtx = Math.min(model.contextLength ?? OLLAMA_NUM_CTX_FALLBACK, OLLAMA_NUM_CTX_CEILING);
      models[model.id] = {
        name: model.id,
        // Capability flags come from Ollama /api/show `capabilities` (ground
        // truth, detected at scan time). opencode gates behavior on them:
        // attachment=false rejects image parts, tool_call=false strips tools.
        tool_call: model.toolCall,
        attachment: model.vision,
        reasoning: model.thinking,
        temperature: true,
        limit: {
          context: isOllama ? ollamaNumCtx : (model.contextLength ?? LOCAL_MODEL_DEFAULT_CONTEXT),
          output: LOCAL_MODEL_DEFAULT_OUTPUT,
        },
        // Nested `options` is deliberate: opencode forwards model options to the
        // provider, and ollama-ai-provider-v2 maps its `options` field onto the
        // native API request options (verified: model loads at num_ctx).
        options: isOllama ? { options: { num_ctx: ollamaNumCtx } } : {},
      };
    }
    config[endpoint.id] = {
      npm: isOllama ? 'ollama-ai-provider-v2' : '@ai-sdk/openai-compatible',
      name: endpoint.name,
      options: { baseURL: isOllama ? `${endpoint.baseUrl}/api` : `${endpoint.baseUrl}/v1` },
      models,
    };
  }
  return config;
};

// Output lands under the `provider` key in OPENCODE_CONFIG_CONTENT — the SDK merges it with built-in definitions.
// Always includes every provider from PROVIDER_MODEL_MAP so the SDK recognizes them as allowed connectors.
// Pass the username to additionally include that user's saved local endpoints as providers.
export const buildProviderModelConfig = (username?: string) => {
  const config: Record<string, ProviderConfigEntry> = {};

  for (const [providerId, modelIds] of Object.entries(PROVIDER_MODEL_MAP)) {
    const models: Record<string, any> = {};
    for (const modelId of modelIds) {
      const configEntry = MODEL_CONFIGS[modelId];
      if (configEntry) {
        const { options, ...sdkFields } = configEntry;
        models[modelId] = { ...sdkFields, options };
      } else if (providerId === 'github-copilot') {
        // Copilot's dynamic models aren't in MODEL_CONFIGS and aren't in opencode's
        // static built-in list, so they must be DECLARED here or prompting throws
        // ProviderModelNotFoundError. We deliberately DON'T set `limit` — that field
        // is a hard ceiling and would cap models that support far more (e.g. Gemini's
        // ~1M context). Omitting it lets opencode use each model's real catalog limit.
        models[modelId] = {
          name: modelId,
          tool_call: true,
          attachment: true,
          reasoning: true,
          temperature: true,
        };
      }
      // else: other providers' built-in models resolve without declaration — skip.
    }
    config[providerId] = { models };
  }

  Object.assign(config, buildLocalProviderConfig(username));

  return config;
};

export const getDefaultModelForProvider = (providerId: string): string | null => {
  const models = PROVIDER_MODEL_MAP[providerId];
  if (!models || models.length === 0) return null;
  return models[0];
};

// Is this provider usable for chat (i.e. it has models in PROVIDER_MODEL_MAP)?
// Keys like `deepgram` (speech-to-text) are stored for transcription, not chat,
// and must never be picked as a chat default.
export const isChatProvider = (providerId: string | undefined | null): boolean =>
  !!providerId && (PROVIDER_MODEL_MAP[providerId]?.length ?? 0) > 0;

// A saved CHAT-capable key wins; without one, the first keyless opencode Free
// model (from getOpencodeFreeModels) if given. Returns undefined for both fields
// when neither exists — callers must handle that. Skips non-chat keys (e.g.
// deepgram) so a user who only has google + deepgram gets google.
export const getDynamicDefaults = (
  getConfiguredProviders: () => { id: string }[],
  freeModels: string[] = [],
): { provider: string | undefined; model: string | undefined } => {
  const keys = getConfiguredProviders();
  const chatKey = keys.find((k) => isChatProvider(k.id));
  if (!chatKey) return freeModels[0] ? { provider: 'opencode', model: freeModels[0] } : { provider: undefined, model: undefined };

  const provider = chatKey.id;
  const model = getDefaultModelForProvider(provider) ?? undefined;
  return { provider, model };
};

// Shown only when no saved chat key AND no opencode Free model could be resolved.
export const NO_CHAT_PROVIDER_HELP =
  'No AI chat provider is available for this chat right now.\n\n' +
  'To start chatting:\n' +
  '• Add a provider key (Google, Anthropic, OpenAI…) in Crux → Settings → Keys, then send /provider here to pick it\n' +
  '• Or send /provider and pick opencode to use a free model\n' +
  '• /help — list all commands';
