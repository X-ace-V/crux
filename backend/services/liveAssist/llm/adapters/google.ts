// services/liveAssist/llm/adapters/google.ts
// Gemini streaming via :streamGenerateContent (SSE). Default cheap model
// is gemini-2.5-flash-lite — vision-capable, ~$0.10/1M in / $0.40/1M out.
//
// Wire format (Server-Sent Events, alt=sse):
//   data: { "candidates":[{"content":{"parts":[{"text":"hi"}]}}], "usageMetadata":{...}}
//   data: { "candidates":[{"content":{"parts":[{"text":" there"}]}}] }
//   data: { "candidates":[{"finishReason":"STOP"}], "usageMetadata":{"promptTokenCount":..,"candidatesTokenCount":..}}
//
// Unlike OpenAI/Anthropic, Gemini SSE does NOT use [DONE] sentinels and may
// chunk a single JSON across multiple `data:` lines if the JSON is large.
// We accumulate complete JSON objects by line-buffering and trying to parse
// each candidate after every newline.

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
import { makeError, LiveAssistError } from '../../errors.js';
import { createLogger } from '../../../../utils/logger.js';

const log = createLogger('LLM-GOOGLE');

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const REQUEST_TIMEOUT_MS = 30_000;

const buildUserText = (lines: TranscriptLine[], reason: string): string => {
  const transcript = lines
    .map((l) => `[${l.stream === 'mic' ? 'USER' : 'OTHER'}]: ${l.text}`)
    .join('\n');
  return `${transcript}\n\n(Trigger: ${reason})`;
};

// Which thinkingConfig shape a model accepts is learned on first contact and
// cached, so later calls skip the probing 400 round-trip. thinkingBudget: 0 is
// TRUE zero thinking and is tried first everywhere (thinkingLevel: 'low' still
// pays thinking latency on every turn); gemini-3 models that reject the budget
// field fall back to the level, then to no config at all.
const acceptedThinkingConfig = new Map<string, Record<string, unknown> | null>();

const thinkingConfigCandidates = (modelId: string): (Record<string, unknown> | null)[] => {
  if (acceptedThinkingConfig.has(modelId)) return [acceptedThinkingConfig.get(modelId) ?? null];
  return /gemini-3/i.test(modelId)
    ? [{ thinkingBudget: 0 }, { thinkingLevel: 'low' }, null]
    : [{ thinkingBudget: 0 }, null];
};

interface GeminiCandidate {
  content?: { parts?: { text?: string; thought?: boolean }[] };
  finishReason?: string;
}
interface GeminiSseEvent {
  candidates?: GeminiCandidate[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

export class GoogleAdapter implements LLMClient {
  readonly providerId: LiveAssistProviderId = 'google';

  async *streamHint(req: HintRequest, signal: AbortSignal): AsyncIterable<HintChunk> {
    const url = `${BASE}/models/${encodeURIComponent(req.modelId)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(req.apiKey)}`;

    // Vision: Gemini takes inline image bytes via inlineData parts. The image
    // and text live in the SAME parts array (one user turn). ~258 tokens per
    // image regardless of size, so the cost is fixed.
    const userParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
      { text: req.rawUserText ?? buildUserText(req.transcripts, req.triggerReason) },
    ];
    if (req.frameJpegBase64) {
      userParts.push({ inlineData: { mimeType: 'image/jpeg', data: req.frameJpegBase64 } });
    }

    // Latency-critical calls suppress thinking — it adds seconds and these
    // turns are conversation/perception, not deep reasoning. The accepted
    // config shape varies across Gemini generations, so candidates are probed
    // in order (see thinkingConfigCandidates) and the winner is cached.
    const makeBody = (thinkingConfig: Record<string, unknown> | null) => ({
      systemInstruction: { parts: [{ text: req.systemPromptOverride ?? buildSystemPrompt(req.customPersona, req.userAbout, { providerId: this.providerId, modelId: req.modelId }) }] },
      contents: [{ role: 'user', parts: userParts }],
      generationConfig: {
        maxOutputTokens: req.maxOutputTokens,
        temperature: 0.7,
        ...(thinkingConfig ? { thinkingConfig } : {}),
      },
    });

    const post = async (b: unknown): Promise<AxiosResponse<NodeJS.ReadableStream>> => {
      return axios.post(url, b, {
        responseType: 'stream',
        timeout: REQUEST_TIMEOUT_MS,
        signal,
        validateStatus: () => true,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const candidates = req.minimizeLatency ? thinkingConfigCandidates(req.modelId) : [null];
    let res!: AxiosResponse<NodeJS.ReadableStream>;
    let bodyText = '';
    for (let ci = 0; ci < candidates.length; ci++) {
      const thinkingConfig = candidates[ci];
      try {
        res = await post(makeBody(thinkingConfig));
      } catch (err) {
        throw mapProviderError('google', err);
      }
      if (res.status >= 200 && res.status < 300) {
        if (req.minimizeLatency) acceptedThinkingConfig.set(req.modelId, thinkingConfig);
        break;
      }
      bodyText = await readAll(res.data).catch(() => '');
      // A thinking-shaped 400 means THIS config shape is wrong for the model —
      // fall through to the next candidate. Any other failure is terminal.
      if (res.status === 400 && thinkingConfig && /think/i.test(bodyText) && ci < candidates.length - 1) {
        log.warn(`thinkingConfig ${JSON.stringify(thinkingConfig)} rejected by ${req.modelId}, trying next shape`);
        continue;
      }
      break;
    }
    if (res.status < 200 || res.status >= 300) {
      log.warn(`HTTP ${res.status} body: ${bodyText.slice(0, 500)}`);
      let parsed: unknown = bodyText;
      try { parsed = JSON.parse(bodyText); } catch { /* keep raw */ }
      throw mapProviderError('google', new Error(`HTTP ${res.status}`), res.status, parsed);
    }
    yield { type: 'alive' };

    let usage: { inputTokens: number; outputTokens: number } | null = null;
    let stopReason = 'STOP';
    let eventCount = 0;
    let textCount = 0;

    try {
      for await (const event of parseGeminiSse(res.data, signal)) {
        if (signal.aborted) break;
        eventCount++;
        // Surface unexpected event shapes so empty-response failures are debuggable.
        if (eventCount === 1) {
          log.info(`first SSE event: ${JSON.stringify(event).slice(0, 400)}`);
        }
        // Gemini error responses come as a top-level "error" key
        const anyEv = event as any;
        if (anyEv.error) {
          log.warn(`SSE error event: ${JSON.stringify(anyEv.error).slice(0, 300)}`);
          throw mapProviderError('google', new Error(anyEv.error.message || 'Gemini error'), 200, anyEv);
        }
        for (const cand of event.candidates ?? []) {
          // Detect blocked / filtered responses (finishReason SAFETY/RECITATION/OTHER).
          if (cand.finishReason && cand.finishReason !== 'STOP' && cand.finishReason !== 'MAX_TOKENS') {
            log.warn(`Gemini finishReason=${cand.finishReason} (likely blocked)`);
          }
          for (const part of cand.content?.parts ?? []) {
            // Thought-summary parts are reasoning, never answer text.
            if (part.thought) {
              yield { type: 'reasoning' };
            } else if (typeof part.text === 'string' && part.text.length > 0) {
              textCount++;
              yield { type: 'token', text: part.text };
            }
          }
          if (cand.finishReason) stopReason = cand.finishReason;
        }
        if (event.usageMetadata) {
          usage = {
            inputTokens: event.usageMetadata.promptTokenCount ?? 0,
            outputTokens: event.usageMetadata.candidatesTokenCount ?? 0,
          };
        }
      }
      log.info(`stream done: ${eventCount} events, ${textCount} text chunks, finish=${stopReason}`);
    } catch (err) {
      if (signal.aborted) {
        yield { type: 'done', stopReason: 'CANCELLED' };
        return;
      }
      if (err instanceof LiveAssistError) throw err;
      log.warn('SSE stream error', err);
      throw mapProviderError('google', err);
    }

    if (usage) yield { type: 'usage', ...usage };
    yield { type: 'done', stopReason };
  }
}

const readAll = async (stream: NodeJS.ReadableStream): Promise<string> => {
  let acc = '';
  for await (const chunk of stream) acc += chunk.toString('utf8');
  return acc;
};

/**
 * Yields parsed SSE event objects from a Gemini :streamGenerateContent response.
 * Gemini's SSE stream uses `data: <json>` lines separated by blank lines, like
 * standard SSE. Some events span multiple lines if the JSON is large — we
 * accumulate per-event buffers via the blank-line delimiter.
 */
async function* parseGeminiSse(
  stream: NodeJS.ReadableStream,
  signal: AbortSignal,
): AsyncIterable<GeminiSseEvent> {
  // Gemini's SSE uses CRLF (\r\n\r\n) for event separators, not LF (\n\n).
  // We normalize CRLF → LF up-front so the rest of the parser is endings-agnostic.
  let buffer = '';
  let totalBytes = 0;
  let firstChunkLogged = false;

  const tryEmit = function* (raw: string): Iterable<GeminiSseEvent> {
    const dataLines = raw.split('\n').filter((l) => l.startsWith('data:'));
    if (dataLines.length === 0) {
      if (raw.trim().length > 0) log.warn(`SSE block with no data: ${raw.slice(0, 200)}`);
      return;
    }
    const json = dataLines.map((l) => l.slice(5).trim()).join('');
    if (!json) return;
    try {
      const parsed = JSON.parse(json) as GeminiSseEvent;
      yield parsed;
    } catch (err) {
      log.warn(`SSE JSON parse failed: ${(err as Error).message} body="${json.slice(0, 200)}"`);
    }
  };

  for await (const chunk of stream) {
    if (signal.aborted) return;
    const text = chunk.toString('utf8').replace(/\r\n/g, '\n');
    totalBytes += text.length;
    if (!firstChunkLogged) {
      log.info(`first raw chunk (${text.length} bytes): ${text.slice(0, 400)}`);
      firstChunkLogged = true;
    }
    buffer += text;
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const eventBlob = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      yield* tryEmit(eventBlob);
      idx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim().length > 0) yield* tryEmit(buffer);
  log.info(`stream closed (${totalBytes} total bytes, ${buffer.length} unparsed)`);
}

// Re-export so the index can construct without instantiating per call site.
export { makeError };
