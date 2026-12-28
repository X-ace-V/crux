// services/liveAssist/llm/adapters/openaiCompatible.ts
// One adapter, three providers — they all speak the OpenAI Chat Completions
// dialect. Only the base URL and (for OpenRouter) extra headers differ.
//
//   openai     → https://api.openai.com/v1/chat/completions
//   xai        → https://api.x.ai/v1/chat/completions
//   openrouter → https://openrouter.ai/api/v1/chat/completions
//
// Streaming format (SSE):
//   data: {"choices":[{"delta":{"content":"hi"}}]}
//   data: {"choices":[{"delta":{"content":" there"}}]}
//   data: {"choices":[{"delta":{},"finish_reason":"stop"}], "usage":{...}}
//   data: [DONE]

import axios from 'axios';
import type { AxiosResponse } from 'axios';
import {
  buildSystemPrompt,
  type HintChunk,
  type HintRequest,
  type LLMClient,
  type LiveAssistProviderId,
  type TranscriptLine,
} from '../types.js';
import { mapProviderError } from '../errorMapper.js';
import { LiveAssistError } from '../../errors.js';
import { createLogger } from '../../../../utils/logger.js';

type OpenAICompatVariant = 'openai' | 'xai' | 'openrouter' | 'opencode';

interface VariantConfig {
  url: string;
  extraHeaders?: (apiKey: string) => Record<string, string>;
}

const VARIANTS: Record<OpenAICompatVariant, VariantConfig> = {
  openai: {
    url: 'https://api.openai.com/v1/chat/completions',
  },
  xai: {
    url: 'https://api.x.ai/v1/chat/completions',
  },
  openrouter: {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    // OpenRouter recommends these for free-tier ranking + analytics; harmless
    // on paid tier. URL is a public marker, not a secret.
    extraHeaders: () => ({
      'HTTP-Referer': 'https://github.com/X-ace-V/crux',
      'X-Title': 'Crux Live Assist',
    }),
  },
  // opencode Zen/Go gateway — OpenAI-compatible. One endpoint serves Free, Zen
  // and Go (the model id routes). FREE models work KEYLESS, so when apiKey is
  // empty we send NO Authorization header (a blank/bogus Bearer would AuthError).
  opencode: {
    url: 'https://opencode.ai/zen/v1/chat/completions',
  },
};

const REQUEST_TIMEOUT_MS = 30_000;

const buildUserText = (lines: TranscriptLine[], reason: string): string =>
  lines.map((l) => `[${l.stream === 'mic' ? 'USER' : 'OTHER'}]: ${l.text}`).join('\n')
  + `\n\n(Trigger: ${reason})`;

export class OpenAICompatibleAdapter implements LLMClient {
  readonly providerId: LiveAssistProviderId;
  private variant: OpenAICompatVariant;
  private log = createLogger('LLM-OAI-COMPAT');

  constructor(variant: OpenAICompatVariant) {
    this.variant = variant;
    this.providerId = variant;
  }

  async *streamHint(req: HintRequest, signal: AbortSignal): AsyncIterable<HintChunk> {
    const cfg = VARIANTS[this.variant];

    // Vision: OpenAI-compat (incl. xAI Grok and OpenRouter) takes images as
    // image_url content blocks alongside text. We pass the JPEG as a data URL
    // since base64 is the most universally accepted form. detail=auto lets
    // each provider's vision pipeline pick the right downsampling.
    const userText = req.rawUserText ?? buildUserText(req.transcripts, req.triggerReason);
    const userContent: any = req.frameJpegBase64
      ? [
          { type: 'text', text: userText },
          {
            type: 'image_url',
            image_url: {
              url: `data:image/jpeg;base64,${req.frameJpegBase64}`,
              detail: 'auto',
            },
          },
        ]
      : userText;

    // GPT-5 family (and other OpenAI reasoning models) reject any temperature
    // that isn't 1 AND strictly reject `max_tokens` — they require
    // `max_completion_tokens`. They also consume output-token budget on
    // reasoning before emitting content, so we pin reasoning_effort to
    // 'minimal' to keep live-assist responses snappy and non-empty.
    // xAI / OpenRouter still accept the legacy `max_tokens` + custom
    // temperature, so we only special-case the direct OpenAI variant.
    const isOpenAI = this.variant === 'openai';
    const body: Record<string, unknown> = {
      model: req.modelId,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        { role: 'system', content: req.systemPromptOverride ?? buildSystemPrompt(req.customPersona, req.userAbout, { providerId: this.providerId, modelId: req.modelId }) },
        { role: 'user', content: userContent },
      ],
    };
    if (isOpenAI) {
      body.max_completion_tokens = req.maxOutputTokens;
      body.reasoning_effort = 'minimal';
    } else {
      body.max_tokens = req.maxOutputTokens;
      body.max_completion_tokens = req.maxOutputTokens;
      body.temperature = 0.7;
    }
    // Latency-critical calls (annotation grounding): ask OpenRouter to route
    // with minimal reasoning via its unified `reasoning` param. Removed on a
    // 400 retry below if a model rejects it.
    const useReasoningParam = this.variant === 'openrouter' && req.minimizeLatency === true;
    if (useReasoningParam) {
      body.reasoning = { effort: 'low' };
    }

    const post = async (b: Record<string, unknown>): Promise<AxiosResponse<NodeJS.ReadableStream>> => {
      return axios.post(cfg.url, b, {
        responseType: 'stream',
        timeout: REQUEST_TIMEOUT_MS,
        signal,
        validateStatus: () => true,
        headers: {
          'Content-Type': 'application/json',
          // opencode free models are keyless — an empty apiKey means "no auth
          // header" (a blank Bearer would AuthError). Paid Zen/Go pass the key.
          ...(req.apiKey ? { 'Authorization': `Bearer ${req.apiKey}` } : {}),
          ...(cfg.extraHeaders?.(req.apiKey) ?? {}),
        },
      });
    };

    let res: AxiosResponse<NodeJS.ReadableStream>;
    try {
      res = await post(body);
    } catch (err) {
      throw mapProviderError(this.providerId, err);
    }

    if (res.status < 200 || res.status >= 300) {
      let bodyText = await readAll(res.data).catch(() => '');
      if (res.status === 400 && useReasoningParam && /reasoning/i.test(bodyText)) {
        this.log.warn(`[${this.variant}] reasoning param rejected by ${req.modelId}, retrying without it`);
        const { reasoning: _drop, ...withoutReasoning } = body;
        try {
          res = await post(withoutReasoning);
        } catch (err) {
          throw mapProviderError(this.providerId, err);
        }
        bodyText = res.status >= 200 && res.status < 300 ? '' : await readAll(res.data).catch(() => '');
      }
      if (res.status < 200 || res.status >= 300) {
        let parsed: unknown = bodyText;
        try { parsed = JSON.parse(bodyText); } catch { /* keep raw */ }
        throw mapProviderError(this.providerId, new Error(`HTTP ${res.status}`), res.status, parsed);
      }
    }
    yield { type: 'alive' };

    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason = 'stop';

    try {
      for await (const json of parseDataLines(res.data, signal)) {
        if (signal.aborted) break;
        if (json === '[DONE]') break;
        let parsed: any;
        try { parsed = JSON.parse(json); } catch { continue; }

        // OpenRouter occasionally returns 200 with an error envelope mid-stream.
        if (parsed?.error) {
          throw mapProviderError(this.providerId, new Error(parsed.error.message || 'stream error'), 200, parsed);
        }

        const choice = parsed?.choices?.[0];
        const delta = choice?.delta;
        if (delta?.content && typeof delta.content === 'string' && delta.content.length > 0) {
          yield { type: 'token', text: delta.content };
        }
        // Reasoning models (openrouter/free routes to them) think for seconds before any content.
        if (delta?.reasoning || delta?.reasoning_content || delta?.reasoning_details?.length) {
          yield { type: 'reasoning' };
        }
        if (choice?.finish_reason) stopReason = choice.finish_reason;
        if (parsed?.usage) {
          inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
          outputTokens = parsed.usage.completion_tokens ?? outputTokens;
        }
      }
    } catch (err) {
      if (signal.aborted) {
        yield { type: 'done', stopReason: 'CANCELLED' };
        return;
      }
      if (err instanceof LiveAssistError) throw err;
      this.log.warn(`[${this.variant}] SSE stream error`, err);
      throw mapProviderError(this.providerId, err);
    }

    yield { type: 'usage', inputTokens, outputTokens };
    yield { type: 'done', stopReason };
  }
}

const readAll = async (stream: NodeJS.ReadableStream): Promise<string> => {
  let acc = '';
  for await (const chunk of stream) acc += chunk.toString('utf8');
  return acc;
};

/**
 * OpenAI-style SSE: each event is a single `data: <json>` line followed by a
 * blank line. We yield the JSON string (or `[DONE]`) for the caller to parse.
 */
async function* parseDataLines(
  stream: NodeJS.ReadableStream,
  signal: AbortSignal,
): AsyncIterable<string> {
  let buffer = '';
  for await (const chunk of stream) {
    if (signal.aborted) return;
    // Normalize CRLF → LF so a single \n splitter handles both line-ending styles.
    buffer += chunk.toString('utf8').replace(/\r\n/g, '\n');
    let idx = buffer.indexOf('\n');
    while (idx !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line.startsWith('data:')) {
        yield line.slice(5).trim();
      }
      idx = buffer.indexOf('\n');
    }
  }
  if (buffer.startsWith('data:')) {
    yield buffer.slice(5).trim();
  }
}
