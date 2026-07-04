// services/ai/llmClient.ts
// Shared backend LLM transport for lightweight, non-streaming utility calls
// (session titles, live-assist user profiling, etc). Provider-agnostic: routes
// to Anthropic's Messages API or any OpenAI-compatible chat/completions
// endpoint, applies a fixed key from storage, and records analytics for every
// backend-initiated model call.

import axios from 'axios';
import { getProviderKey } from '../storage/apiKeys.js';
import { getLocalEndpoint } from '../storage/localEndpoints.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { event } from '../analytics/index.js';

const log = createLogger('LLM_CLIENT');

// ── Limits ──

const DEFAULT_MAX_TOKENS = 1024;
const MAX_ERROR_LOG_CHARS = 500;

// ── Provider Configuration ──

export const PROVIDER_ENDPOINTS: Record<string, string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages',
  xai: 'https://api.x.ai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  // opencode Zen — OpenAI-compatible gateway, authed with the stored opencode key
  // (one key covers Zen + Go). Lets keyless chats (subscriptions, opencode) get a
  // real generated title without an API key for one of the direct providers.
  opencode: 'https://opencode.ai/zen/v1/chat/completions',
};

// Cheap fallback models used only when a caller does NOT pin an exact model
// (useExactModel = false). Callers that need a specific model pass it directly.
const FALLBACK_MODELS: Record<string, string> = {
  google: 'gemini-3.5-flash',
  openai: 'gpt-5-nano',
  anthropic: 'claude-haiku-4-5-20251001',
  xai: 'grok-build-0.1',
  openrouter: 'google/gemini-3.1-flash-lite',
};

// ── LLM Helpers ──

const getAxiosErrorPreview = (error: unknown): { status: number | string; responseBody: string } => {
  if (!axios.isAxiosError(error)) {
    return {
      status: 'unknown',
      responseBody: String(error),
    };
  }

  const status = error.response?.status ?? 'unknown';
  const responseData = typeof error.response?.data === 'string'
    ? error.response.data
    : JSON.stringify(error.response?.data ?? '');

  return {
    status,
    responseBody: responseData.slice(0, MAX_ERROR_LOG_CHARS),
  };
};

const callOpenAICompatibleProvider = async (
  endpoint: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userContent: string,
  maxTokens: number = DEFAULT_MAX_TOKENS,
): Promise<string | null> => {
  try {
    // OpenAI's gpt-5 / o-series reasoning models reject the classic chat params:
    // `max_tokens` must be `max_completion_tokens`, and `temperature` only
    // accepts the default (1) — sending 0.3 returns a 400. They also burn tokens
    // on hidden reasoning before emitting any content, so a tight budget leaves
    // `message.content` empty. Branch on those models: switch the token param,
    // drop the custom temperature, and floor the budget so a title survives.
    const isOpenAIReasoning = /^(gpt-5|o\d)/.test(model);
    const tokenParams = isOpenAIReasoning
      ? { max_completion_tokens: Math.max(maxTokens, 256) }
      : { max_tokens: maxTokens, temperature: 0.3 };
    log.debug(`Calling: ${endpoint} model=${model} ${JSON.stringify(tokenParams)}`);
    const { data: responseData } = await axios.post(endpoint, {
      model,
      ...tokenParams,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    }, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 30000,
    });

    const generatedContent = responseData?.choices?.[0]?.message?.content?.trim() || null;
    if (!generatedContent) {
      log.warn(`Empty content. choices[0]: ${JSON.stringify(responseData?.choices?.[0]).slice(0, MAX_ERROR_LOG_CHARS)}`);
    }
    return generatedContent;
  } catch (error: unknown) {
    const { status, responseBody } = getAxiosErrorPreview(error);
    log.error(`LLM call failed (${status}): ${responseBody}`);
    return null;
  }
};

const callAnthropic = async (
  apiKey: string,
  model: string,
  systemPrompt: string,
  userContent: string,
  maxTokens: number = DEFAULT_MAX_TOKENS,
): Promise<string | null> => {
  try {
    log.debug(`Calling Anthropic model=${model} max_tokens=${maxTokens}`);
    const { data: responseData } = await axios.post(PROVIDER_ENDPOINTS.anthropic, {
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: userContent }],
    }, {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      timeout: 30000,
    });

    const textBlock = responseData?.content?.find((block: any) => block.type === 'text');
    return textBlock?.text?.trim() || null;
  } catch (error: unknown) {
    const { status, responseBody } = getAxiosErrorPreview(error);
    log.error(`Anthropic call failed (${status}): ${responseBody}`);
    return null;
  }
};

const resolveModel = (provider: string, sessionModel: string): string => {
  return FALLBACK_MODELS[provider] || sessionModel;
};

export const callLLM = async (
  provider: string,
  sessionModel: string,
  systemPrompt: string,
  userContent: string,
  maxTokens: number = DEFAULT_MAX_TOKENS,
  username?: string | null,
  // When true, `sessionModel` is used as-is instead of being overridden to a
  // cheap fallback model. Title generation needs this because TITLE_MODELS picks
  // non-thinking models that fit inside a tight token budget.
  useExactModel: boolean = false,
): Promise<string | null> => {
  // Local endpoints (Ollama/LM Studio) have no API key and serve an
  // OpenAI-compatible /v1/chat/completions on the user's machine. The active
  // model is always used as-is — there's no cheap-fallback substitute for it.
  const localEndpoint = getLocalEndpoint(provider, username || undefined);

  const apiKey = localEndpoint ? '' : (getProviderKey(provider, username || undefined) ?? '');
  if (!localEndpoint && !apiKey) {
    log.warn(`No API key for provider "${provider}"`);
    return null;
  }

  const model = (localEndpoint || useExactModel) ? sessionModel : resolveModel(provider, sessionModel);
  if (model !== sessionModel) {
    log.debug(`Using fallback model "${model}" instead of session model "${sessionModel}"`);
  }

  // Analytics: track every backend-initiated model API call. Captures provider, model,
  // duration, success/failure. No prompt/response content (PII risk + size).
  const startedAt = Date.now();
  let result: string | null = null;
  try {
    if (!localEndpoint && provider === 'anthropic') {
      result = await callAnthropic(apiKey, model, systemPrompt, userContent, maxTokens);
    } else {
      const endpoint = localEndpoint
        ? `${localEndpoint.baseUrl}/v1/chat/completions`
        : PROVIDER_ENDPOINTS[provider];
      if (!endpoint) {
        log.warn(`Unknown provider "${provider}"`);
        return null;
      }
      result = await callOpenAICompatibleProvider(endpoint, apiKey, model, systemPrompt, userContent, maxTokens);
    }

    const duration_ms = Date.now() - startedAt;
    if (result === null) {
      // The provider call returned null — already logged inside the helper. Record as failure.
      event.record('model.api_failed', {
        provider,
        model,
        duration_ms,
        reason: 'null_response',
      }, { level: 'warn' });
    } else {
      event.record('model.api_called', {
        provider,
        model,
        duration_ms,
        response_chars: result.length,
      });
    }
    return result;
  } catch (error: unknown) {
    event.record('model.api_failed', {
      provider,
      model,
      duration_ms: Date.now() - startedAt,
      error: errMsg(error),
    }, { level: 'error' });
    throw error;
  }
};
