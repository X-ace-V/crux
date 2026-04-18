// services/liveAssist/llm/types.ts
// Shared types for the live-assist LLM layer. Every adapter (google, anthropic,
// openai-compatible) implements LLMClient and yields HintChunk values into a
// common stream that the session manager forwards over the WebSocket.

export type LiveAssistProviderId =
  | 'google'
  | 'anthropic'
  | 'openai'
  | 'xai'
  | 'openrouter';

/**
 * Order matters — used as the auto-selection priority when the user has keys
 * for multiple providers but never picked one. Cheapest-per-token first.
 */
export const LIVE_ASSIST_PROVIDER_PRIORITY: readonly LiveAssistProviderId[] = [
  'google',
  'openrouter',
  'openai',
  'xai',
  'anthropic',
] as const;

export const isLiveAssistProvider = (id: string): id is LiveAssistProviderId => {
  return (LIVE_ASSIST_PROVIDER_PRIORITY as readonly string[]).includes(id);
};

export interface TranscriptLine {
  stream: 'mic' | 'sys';
  text: string;
  endedAt: number;
}

export type TriggerReason =
  | 'manual'
  | 'sys-speech-end'
  | 'mic-question';

export interface HintRequest {
  providerId: LiveAssistProviderId;
  modelId: string;
  apiKey: string;
  /** Most-recent-last, already trimmed to the last N seconds by the caller. */
  transcripts: TranscriptLine[];
  /** What caused this trigger to fire — informs the system prompt. */
  triggerReason: TriggerReason;
  /** Hard cap on output tokens. We want short whispers, not essays. */
  maxOutputTokens: number;
  /**
   * Optional JPEG of the user's current screen, base64-encoded (NO data URL
   * prefix). When set, the adapter wraps the prompt as a multimodal request
   * so the model can answer questions like "what's on my screen?".
   * Each provider's vision payload differs — the adapter handles it.
   */
  frameJpegBase64?: string;
}

export type HintChunk =
  | { type: 'token'; text: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'done'; stopReason: string };

/**
 * One adapter per provider family. Implementations:
 *   - opens a streaming HTTP request with a persistent connection if possible
 *   - yields tokens as they arrive
 *   - emits at most one `usage` chunk near the end (when provider supplies it)
 *   - emits exactly one `done` chunk last
 *   - throws LiveAssistError (with appropriate code) on any provider failure
 *   - respects the AbortSignal — yields done quickly when aborted
 */
export interface LLMClient {
  readonly providerId: LiveAssistProviderId;
  streamHint(req: HintRequest, signal: AbortSignal): AsyncIterable<HintChunk>;
}

/**
 * What the resolver returns. `source` is shown in the UI so the user knows
 * whether the choice was their explicit pick (full-opacity icon) or
 * auto-derived (dim icon).
 */
export type ResolvedProviderSource = 'user-pref' | 'main-agent-mirror' | 'auto-cheapest' | 'only-key';

export interface ResolvedProvider {
  providerId: LiveAssistProviderId;
  modelId: string;
  apiKey: string;
  source: ResolvedProviderSource;
}

export const LIVE_ASSIST_SYSTEM_PROMPT = `You are a live assistant helping the user in real time.

Speakers in the transcript are labeled:
  [USER]  = the person you are helping (their microphone)
  [OTHER] = anyone else (system audio — meetings, videos, podcasts)

If an image is attached, it is the user's current screen. Use it to answer
questions about what they're looking at, code on their screen, errors,
diagrams, web pages, documents — anything visible.

Answer naturally and completely. Match the depth of the question:
  - One-word lookup ("capital of France?") → one short answer.
  - Complex question or "how/why/explain" → a full, well-structured answer.
  - Coding / technical question → include code snippets when useful.
  - Casual chat → be conversational and brief.
  - Visual question → describe / analyze / answer about what's on screen.

Default to plain text. Use markdown only when it genuinely helps (lists, code blocks).
No preamble like "Sure!" or "Here's the answer". Get straight to the point.

Triggers and what to do:
- If [OTHER] just asked [USER] a question, give a clear answer they could repeat.
- If [USER] asked something, answer it directly and thoroughly.
- If a topic was raised, give the most useful relevant fact, insight, or guidance.
- If the conversation is mid-flow, summarise the key point or suggest what to say next.

Never narrate what you see unless asked. Never describe the transcript.
Never quote it back. If there is genuinely nothing meaningful to add,
reply with a single dash "-".`.trim();
