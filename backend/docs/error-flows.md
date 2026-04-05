# Error Flows: Provider Error & Fetch Failed

This document explains the two most critical runtime errors in the chat pipeline —
**Provider Error** and **Fetch Failed / Network Interrupted** — covering what causes them,
how they travel through the stack, how they were fixed, and what error codes they produce.

---

## System Architecture

Before diving into the errors, understand the three layers every prompt crosses:

```
┌─────────────────────────────────────────────────────────────────────┐
│  FRONTEND  (React)                                                  │
│                                                                     │
│  ChatPage → POST /api/chat ──────────────────────► Prompt request  │
│           ← SSE /api/events ◄──────────────────── Streaming events │
└───────────────────────┬──────────────────▲──────────────────────────┘
                        │ HTTP             │ SSE events
┌───────────────────────▼──────────────────┴──────────────────────────┐
│  BACKEND  (Fastify / Node.js)                                       │
│                                                                     │
│  chat.ts          — receives prompt, fires to OpenCode              │
│  listeners/       — receives streamed events from OpenCode          │
│  messageHandlers  — routes parts (text/tool/reasoning) to SSE       │
│  sessionHandlers  — handles session.idle, persists to DB            │
└───────────────────────┬──────────────────▲──────────────────────────┘
                        │ HTTP (localhost)  │ Event stream (localhost)
┌───────────────────────▼──────────────────┴──────────────────────────┐
│  OPENCODE SUBPROCESS  (port 4000–4004, one per session)             │
│                                                                     │
│  Receives prompts → calls AI provider → streams events back         │
└───────────────────────┬──────────────────────────────────────────────┘
                        │ HTTPS (internet)
┌───────────────────────▼──────────────────────────────────────────────┐
│  AI PROVIDER  (Anthropic / OpenAI / Google / etc.)                  │
└──────────────────────────────────────────────────────────────────────┘
```

There are **two separate connections** between Backend and OpenCode:

| Connection | Direction | Purpose |
|---|---|---|
| **Prompt HTTP** | Backend → OpenCode | Sends the user's message |
| **Event Listener stream** | OpenCode → Backend | Streams back parts in real-time |

These two connections are **independent**. This is critical for understanding both error types.

---

## Error 1: Provider Error

### What it is

A **Provider Error** is returned by the AI provider (Anthropic, OpenAI, Google, etc.) inside
the OpenCode subprocess. OpenCode receives the error from the provider and emits it back via
the event stream as a `message.updated` event with an `error` field.

### Flow Diagram

```
User sends message
        │
        ▼
Backend → POST to OpenCode (prompt HTTP)
        │
        ▼
OpenCode sends request to AI Provider
        │
        ▼
AI Provider returns an error response:
  • 401 Unauthorized (bad API key)
  • 429 Rate limited
  • 413 Request too large
  • 503 Overloaded
  • etc.
        │
        ▼
OpenCode wraps the error into a message.updated event:
  {
    type: "message.updated",
    info: {
      id: "msg_...",
      error: {
        name: "APIError",
        data: {
          message: "Rate limit exceeded",
          statusCode: 429
        }
      }
    }
  }
        │
        ▼
Backend event listener receives message.updated
        │
        ▼
messageHandlers.ts → handleMessageUpdated()
        │
        ├─ Checks: is this an abort from user cancel? (wasCancelled flag)
        │     YES → suppress silently, no SSE event sent            ← FIXED
        │     NO  → classify the error with classifyProviderError()
        │
        ▼
providerErrors.ts → classifyProviderError()
  Checks statusCode (fast lookup) then pattern matches message text:
  • 401               → API_KEY_INVALID
  • 403               → ACCESS_DENIED
  • 429               → RATE_LIMIT
  • 413               → REQUEST_TOO_LARGE
  • "rate limit"      → RATE_LIMIT
  • "unauthorized"    → API_KEY_INVALID
  • "not found"       → MODEL_NOT_FOUND
  • "content filter"  → CONTENT_FILTERED
  • "overloaded"      → PROVIDER_OVERLOADED
  • "context length"  → CONTEXT_TOO_LONG
  • 5xx status        → PROVIDER_OVERLOADED
  • anything else     → PROVIDER_ERROR
        │
        ▼
Backend sends SSE to frontend:
  sendSSE('error', { sessionId, code, message, provider, model })
        │
        ▼
Frontend shows structured error banner with friendly message
```

### The Cancel/Abort Problem (Fixed)

Before the fix, cancelling a generation produced a spurious provider error on the frontend:

```
┌─────────────────────────────────────────────────────────────────┐
│ BEFORE FIX                                                      │
│                                                                 │
│  User clicks Cancel                                             │
│       │                                                         │
│       ▼                                                         │
│  cancelRoute() → calls session.abort() on OpenCode             │
│                                                                 │
│  OpenCode aborts mid-stream                                     │
│       │                                                         │
│       ▼                                                         │
│  message.updated fires with:                                    │
│    error: { name: "AbortError", data: { message: "aborted" } } │
│                                                                 │
│  handleMessageUpdated() doesn't know it was intentional        │
│       │                                                         │
│       ▼                                                         │
│  classifyProviderError() → PROVIDER_ERROR                      │
│       │                                                         │
│       ▼                                                         │
│  Frontend shows: "Provider error" banner  ← WRONG              │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│ AFTER FIX                                                       │
│                                                                 │
│  User clicks Cancel                                             │
│       │                                                         │
│       ▼                                                         │
│  cancelRoute() → sets sessionState.wasCancelled = true         │
│               → calls session.abort()                          │
│                                                                 │
│  message.updated fires with AbortError                         │
│       │                                                         │
│       ▼                                                         │
│  handleMessageUpdated() checks wasCancelled AND error name:    │
│    wasCancelled=true + "aborted" message → suppress silently   │
│                                                                 │
│  Frontend shows nothing  ← CORRECT                             │
│                                                                 │
│  wasCancelled resets to false on next session.idle             │
└─────────────────────────────────────────────────────────────────┘
```

### Provider Error Codes Reference

| Code | HTTP Status / Pattern | Meaning |
|---|---|---|
| `API_KEY_INVALID` | 401, "unauthorized", "invalid key" | API key rejected by provider |
| `ACCESS_DENIED` | 403, "forbidden" | Account lacks access to model |
| `RATE_LIMIT` | 429, "rate limit", "too many requests" | Per-minute token or request quota hit |
| `REQUEST_TOO_LARGE` | 413, "request too large" | Single request exceeds provider's size limit |
| `MODEL_NOT_FOUND` | "not found", "ModelNotFound" | Model ID doesn't exist or isn't available |
| `CONTENT_FILTERED` | "content filter", "safety", "blocked" | Response blocked by provider safety system |
| `PROVIDER_OVERLOADED` | 5xx, "overloaded", "capacity" | Provider is under load — retry later |
| `CONTEXT_TOO_LONG` | "context length", "max tokens exceeded" | Conversation history exceeds model's context window |
| `PROVIDER_ERROR` | anything else | Generic provider-side error |

**Source files:**
- Classification: `utils/errors/providerErrors.ts`
- Error codes: `utils/errors/codes.ts`
- Handler: `listeners/messageHandlers.ts:handleMessageUpdated()`
- Cancel flag: `routes/sessions/chat.ts:cancelRoute()`

---

## Error 2: Fetch Failed / Network Interrupted

### What it is

**Fetch Failed** is a TCP-level connection drop on the **Prompt HTTP** connection —
the one Backend uses to send a message to OpenCode. The Node.js `fetch` API throws a
`TypeError: fetch failed` when the TCP connection breaks before the HTTP response arrives.

This is **not** a provider error. OpenCode may still be running fine, actively processing
the request and streaming events back on the separate **Event Listener** connection.

### Why It's Dangerous

```
┌──────────────────────────────────────────────────────────────────────┐
│ THE PROBLEM                                                          │
│                                                                      │
│  Two independent connections to the same OpenCode subprocess:        │
│                                                                      │
│  Backend ──[Prompt HTTP]──► OpenCode ──► AI Provider                │
│  Backend ◄─[Event Stream]── OpenCode                                │
│                                                                      │
│  If Prompt HTTP drops (fetch failed):                                │
│    • The .catch() on the prompt fires                                │
│    • But the Event Stream may still be alive                         │
│    • OpenCode may still complete the request and stream events       │
│                                                                      │
│  Naively treating "fetch failed" as a hard error would:              │
│    • Show an error to the user                                       │
│    • But then events continue arriving and streaming text starts     │
│    • Frontend is in a confused state                                 │
│                                                                      │
│  And if OpenCode also fails and sends nothing:                       │
│    • No error event ever arrives                                     │
│    • session.idle never fires                                        │
│    • Frontend loading spinner hangs forever          ← SILENT HANG  │
└──────────────────────────────────────────────────────────────────────┘
```

### Common Causes

| Cause | Description |
|---|---|
| **Undici connection pool timeout** | Node.js HTTP client (undici) recycles idle TCP connections; if the connection was reused after idling, the server-side reset causes `fetch failed` |
| **OS TCP keepalive** | OS kills idle TCP connections after a period (common on Windows or corporate networks) |
| **OpenCode subprocess crash** | The child process died between receiving the prompt and sending the HTTP response |
| **Slow startup** | Session was just created and OpenCode isn't fully ready when the first prompt arrives |

### The Watchdog Fix

The fix does **not** immediately surface `fetch failed` as a user-facing error.
Instead it starts a 90-second watchdog timer. The real state of the session is
determined by whether `session.idle` eventually arrives via the event stream.

```
User sends message
        │
        ▼
Backend fires prompt (non-awaited .then/.catch):
  activeState.client.session.prompt(...).then(...).catch(...)
        │
        ├──── [Event Stream] OpenCode streams events back in parallel
        │
        ▼  ← this is the .catch() branch
TypeError: fetch failed
        │
        ▼
Is it "fetch failed" specifically?
  YES:
    log.warn('Prompt connection lost — starting watchdog')
    Set fetchFailedWatchdog = setTimeout(90s, ...)
    Return (do NOT show error to user yet)
  NO:
    log.error + sendSSE('error', ...)  ← other errors shown immediately
        │
        │ Meanwhile, on the Event Stream connection...
        │
        ├── Scenario A: OpenCode is still running
        │       │
        │       ▼
        │   Events continue to arrive (text, tool, etc.)
        │       │
        │       ▼
        │   session.idle fires eventually
        │       │
        │       ▼
        │   sessionHandlers.handleSessionIdle() called
        │       │
        │       ▼
        │   Resets wasCancelled=false, clears fetchFailedWatchdog  ← cancel watchdog
        │       │
        │       ▼
        │   Normal idle path: DB persist, SSE 'session_idle'
        │   User sees: response appears normally, no error        ✓
        │
        └── Scenario B: OpenCode is also dead / frozen
                │
                │  No events arrive for 90 seconds...
                │
                ▼
            WATCHDOG fires (fetchFailedWatchdog timeout)
                │
                ▼
            Check: does the session still have pending message IDs?
              NO  → went idle naturally, watchdog is late → skip
              YES → session is genuinely hung
                │
                ▼
            Force call handleSessionIdle(sessionState)
                │
                ▼
            sendSSE('error', { code: 'NETWORK_INTERRUPTED' })
                │
                ▼
            Frontend shows: "Connection interrupted — please try again"  ✓
```

### Full Timeline Diagram

```
t=0ms     User sends message
          │
          ├─ Backend sends prompt to OpenCode via HTTP
          │
          ├─ Backend returns HTTP 200 { status: 'processing' } to frontend immediately
          │  (prompt is fire-and-forget on the backend)
          │
t=~Xms    fetch failed throws in .catch()
          │
          ├─ Watchdog timer starts (90s)
          │
          └─ ...waiting...

          ┌── If events arrive ──────────────────────────────────────────────┐
          │   OpenCode streams text/tool parts via event stream              │
          │   Frontend receives agent_stream SSE events, shows text          │
          │   session.idle fires                                              │
          │   handleSessionIdle() cancels the watchdog timer                 │
          │   Normal completion — user never knew about the fetch failure    │
          └──────────────────────────────────────────────────────────────────┘

          ┌── If events go silent ───────────────────────────────────────────┐
          │                                                                  │
t=90s     Watchdog fires                                                    │
          │   handleSessionIdle() force-called                              │
          │   SSE 'error' → code: NETWORK_INTERRUPTED                       │
          │   Frontend shows: "Connection interrupted — please try again"   │
          └──────────────────────────────────────────────────────────────────┘
```

### Key Implementation Details

**The watchdog is idempotent.** If the watchdog fires but the session already went idle
naturally (via `session.idle` on the event stream), `pendingMessageIds.size === 0` at that
point, so the watchdog exits without doing anything:

```typescript
// routes/sessions/chat.ts
currentState.fetchFailedWatchdog = setTimeout(async () => {
  currentState.fetchFailedWatchdog = null;
  if (currentState.pendingMessageIds.size === 0) return; // Already went idle naturally
  // ... force idle
}, FETCH_FAILED_WATCHDOG_MS);
```

**The watchdog is cleared on normal idle.** `handleSessionIdle` in `sessionHandlers.ts`
always clears the watchdog at the start:

```typescript
// listeners/sessionHandlers.ts
export const handleSessionIdle = async (sessionState: SessionState): Promise<void> => {
  if (sessionState.fetchFailedWatchdog) {
    clearTimeout(sessionState.fetchFailedWatchdog);
    sessionState.fetchFailedWatchdog = null;
  }
  sessionState.wasCancelled = false;
  // ... normal idle handling
};
```

**Source files:**
- Watchdog setup: `routes/sessions/chat.ts` (`.catch()` on `session.prompt`)
- Watchdog cancel: `listeners/sessionHandlers.ts:handleSessionIdle()`
- Error code: `utils/errors/codes.ts` → `NETWORK.INTERRUPTED`
- Watchdog constant: `FETCH_FAILED_WATCHDOG_MS = 90_000`

---

## How Both Errors Surface on the Frontend

Both errors are sent via the same SSE `error` event:

```
sendSSE('error', {
  sessionId: string,
  code: string,      ← structured error code from codes.ts
  message?: string,  ← raw provider message (provider errors only)
  provider?: string, ← which provider was in use
  model?: string,
})
```

The frontend's error classifier maps these codes to friendly user messages:

| Code | User-visible message | Severity |
|---|---|---|
| `API_KEY_INVALID` | "Invalid API key — check your settings" | Error |
| `RATE_LIMIT` | "Rate limit hit — wait a moment and try again" | Warning |
| `REQUEST_TOO_LARGE` | "Message too large for this model" | Warning |
| `CONTEXT_TOO_LONG` | "Context window full — start a new chat" | Warning |
| `MODEL_NOT_FOUND` | "Model not available" | Error |
| `CONTENT_FILTERED` | "Response blocked by safety filter" | Warning |
| `PROVIDER_OVERLOADED` | "Provider is busy — retry shortly" | Warning |
| `PROVIDER_ERROR` | "Provider error — please try again" | Error |
| `NETWORK_INTERRUPTED` | "Connection interrupted — please try again" | Warning |

---

## Side-by-Side Comparison

| | Provider Error | Fetch Failed |
|---|---|---|
| **Origin** | AI provider (Anthropic, OpenAI, etc.) | TCP connection between Backend and OpenCode |
| **Path** | Provider → OpenCode → event stream → messageHandlers | prompt `.catch()` in chat.ts |
| **Immediate action** | Classify + send SSE error (unless cancelled) | Start 90s watchdog, swallow silently |
| **User sees** | Error banner with specific reason | Nothing initially; error only if session hangs |
| **OpenCode still running?** | Yes (usually) | Maybe — event stream may recover |
| **Recovery** | User retries with same or different model | Auto-recovers if events arrive; watchdog fires if silent |
| **Key constant** | — | `FETCH_FAILED_WATCHDOG_MS = 90_000` |
| **SSE event type** | `error` | `error` (only if watchdog fires) |
| **Error code** | Varies (see table above) | `NETWORK_INTERRUPTED` |
