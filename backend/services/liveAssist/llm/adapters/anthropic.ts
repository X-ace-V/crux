// services/liveAssist/llm/adapters/anthropic.ts
// Claude Haiku 4.5 streaming via /v1/messages with stream:true.
//
// Wire format (SSE):
//   event: message_start
//   data: {"type":"message_start","message":{"id":"...","usage":{"input_tokens":N,"output_tokens":1}}}
//
//   event: content_block_start
//   data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}
//
//   event: content_block_delta
//   data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}
//
//   event: message_delta
//   data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":N}}
//
//   event: message_stop
//   data: {"type":"message_stop"}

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

const log = createLogger('LLM-ANTHROPIC');
const URL = 'https://api.anthropic.com/v1/messages';
const REQUEST_TIMEOUT_MS = 30_000;
const ANTHROPIC_VERSION = '2023-06-01';

const buildUserText = (lines: TranscriptLine[], reason: string): string =>
  lines.map((l) => `[${l.stream === 'mic' ? 'USER' : 'OTHER'}]: ${l.text}`).join('\n')
  + `\n\n(Trigger: ${reason})`;

export class AnthropicAdapter implements LLMClient {
  readonly providerId: LiveAssistProviderId = 'anthropic';

  async *streamHint(req: HintRequest, signal: AbortSignal): AsyncIterable<HintChunk> {
    // Vision: Claude takes images as content blocks in a multimodal user
    // message. Order matters — image blocks first, text last is recommended.
    type AnthropicContentBlock =
      | { type: 'text'; text: string }
      | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };
    const userText = req.rawUserText ?? buildUserText(req.transcripts, req.triggerReason);
    const userContent: AnthropicContentBlock[] = req.frameJpegBase64
      ? [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: req.frameJpegBase64 } },
          { type: 'text', text: userText },
        ]
      : [
          { type: 'text', text: userText },
        ];

    const body = {
      model: req.modelId,
      max_tokens: req.maxOutputTokens,
      system: req.systemPromptOverride ?? buildSystemPrompt(req.customPersona, req.userAbout, { providerId: this.providerId, modelId: req.modelId }),
      stream: true,
      // No temperature: Opus 4.7+, Sonnet 5 and Fable 5 reject sampling params with a 400.
      messages: [
        { role: 'user', content: userContent },
      ],
    };

    let res: AxiosResponse<NodeJS.ReadableStream>;
    try {
      res = await axios.post(URL, body, {
        responseType: 'stream',
        timeout: REQUEST_TIMEOUT_MS,
        signal,
        validateStatus: () => true,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': req.apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
      });
    } catch (err) {
      throw mapProviderError('anthropic', err);
    }

    if (res.status < 200 || res.status >= 300) {
      const bodyText = await readAll(res.data).catch(() => '');
      let parsed: unknown = bodyText;
      try { parsed = JSON.parse(bodyText); } catch { /* keep raw */ }
      throw mapProviderError('anthropic', new Error(`HTTP ${res.status}`), res.status, parsed);
    }
    yield { type: 'alive' };

    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason = 'end_turn';

    try {
      for await (const ev of parseSseEvents(res.data, signal)) {
        if (signal.aborted) break;
        if (ev.type === 'message_start') {
          inputTokens = ev.data?.message?.usage?.input_tokens ?? 0;
          outputTokens = ev.data?.message?.usage?.output_tokens ?? 0;
        } else if (ev.type === 'content_block_start') {
          // With display omitted a thinking block streams only a signature_delta: its start is the reasoning signal.
          const t = ev.data?.content_block?.type;
          if (t === 'thinking' || t === 'redacted_thinking') yield { type: 'reasoning' };
        } else if (ev.type === 'content_block_delta') {
          const text = ev.data?.delta?.text;
          if (typeof text === 'string' && text.length > 0) {
            yield { type: 'token', text };
          }
          if (ev.data?.delta?.type === 'thinking_delta') yield { type: 'reasoning' };
        } else if (ev.type === 'message_delta') {
          if (ev.data?.delta?.stop_reason) stopReason = ev.data.delta.stop_reason;
          if (ev.data?.usage?.output_tokens) outputTokens = ev.data.usage.output_tokens;
        } else if (ev.type === 'message_stop') {
          break;
        } else if (ev.type === 'error') {
          throw mapProviderError('anthropic', new Error(ev.data?.error?.message || 'stream error'), 200, ev.data);
        }
      }
    } catch (err) {
      if (signal.aborted) {
        yield { type: 'done', stopReason: 'CANCELLED' };
        return;
      }
      if (err instanceof LiveAssistError) throw err;
      log.warn('SSE stream error', err);
      throw mapProviderError('anthropic', err);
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

interface SseEvent {
  type: string;
  data: any;
}

/**
 * Anthropic SSE has both `event:` and `data:` lines. Each event ends at a
 * blank line. We pair the event name with the JSON-parsed data payload.
 */
async function* parseSseEvents(
  stream: NodeJS.ReadableStream,
  signal: AbortSignal,
): AsyncIterable<SseEvent> {
  let buffer = '';
  const flush = function* (raw: string): Iterable<SseEvent> {
    let eventName = 'message';
    const dataParts: string[] = [];
    for (const line of raw.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataParts.push(line.slice(5).trim());
    }
    if (dataParts.length === 0) return;
    const json = dataParts.join('');
    if (!json) return;
    try {
      yield { type: eventName, data: JSON.parse(json) };
    } catch {
      // ignore malformed events
    }
  };

  for await (const chunk of stream) {
    if (signal.aborted) return;
    // Normalize CRLF → LF so the parser doesn't care which line endings the
    // provider uses. Gemini ships CRLF; Anthropic appears to as well in some
    // SDK versions.
    buffer += chunk.toString('utf8').replace(/\r\n/g, '\n');
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const blob = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      yield* flush(blob);
      idx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim().length > 0) yield* flush(buffer);
}
