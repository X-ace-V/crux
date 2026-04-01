# CLAUDE.md — Code Refactoring Instructions

## Core Philosophy

**Clean code should speak for itself.**
The goal is not to eliminate all comments — it is to eliminate comments that exist only because the code is unclear. When you feel the urge to write a comment explaining *what* the code does, that is a signal to refactor instead. Comments should be reserved for *why* decisions were made, file-level context, and critical guardrails — not as a substitute for readable code.

---

## Rules

### 1. Extract Complex Conditions into Named Variables

When a boolean condition requires mental parsing, extract each logical piece into a well-named `const`. The variable name becomes the explanation.

**Before:**
```js
if (currentHour >= OPENING_HOUR && currentHour < CLOSING_HOUR && currentDay !== SATURDAY && currentDay !== SUNDAY && !isHoliday) {
  showOpenBanner();
}
```

**After:**
```js
const isBusinessHour = currentHour >= OPENING_HOUR && currentHour < CLOSING_HOUR;
const isBusinessDay = currentDay !== SATURDAY && currentDay !== SUNDAY && !isHoliday;
const isStoreOpen = isBusinessHour && isBusinessDay;

if (isStoreOpen) {
  showOpenBanner();
}
```

---

### 2. Extract Logic Blocks into Descriptive Functions

If a block of logic is answering one question, it belongs in a function. The function name becomes the documentation.

**Before:**
```js
// Check if the store is currently open
const isBusinessHour = ...;
const isBusinessDay = ...;
const isStoreOpen = isBusinessHour && isBusinessDay;

if (isStoreOpen) {
  showOpenBanner();
}
```

**After:**
```js
function checkIsStoreOpen() {
  const isBusinessHour = currentHour >= OPENING_HOUR && currentHour < CLOSING_HOUR;
  const isBusinessDay = currentDay !== SATURDAY && currentDay !== SUNDAY && !isHoliday;
  return isBusinessHour && isBusinessDay;
}

if (checkIsStoreOpen()) {
  showOpenBanner();
}
```

---

### 3. Use Meaningful Variable Names

Single-letter or abbreviated names shift the burden of understanding onto comments. A well-chosen name eliminates that need entirely. This applies to **all** variables — including short-lived locals, loop variables, and destructured results. If a variable is used more than once, it must have a descriptive name. Single-letter names are only acceptable for trivial loop indices (`i`, `j`) over simple arrays.

**Before:**
```js
const s = streams.get(sessionId);
if (s?.typingInterval) clearInterval(s.typingInterval);
const ch = getChannel(sessionId);
if (ch) ch.adapter.sendTypingIndicator(ch.userId);
```

**After:**
```js
const streamState = streams.get(sessionId);
if (streamState?.typingInterval) clearInterval(streamState.typingInterval);
const channel = getChannel(sessionId);
if (channel) channel.adapter.sendTypingIndicator(channel.userId);
```

Domain-specific variables (like `adapters`) that aren't self-evident from their type alone should have a brief inline comment on declaration explaining what they hold:
```js
// Platform connectors (WhatsApp, Telegram, Discord) — registered by channelRouter
let adapters: Map<ChannelType, ChannelAdapter>;
```

---

### 4. Replace Magic Numbers with Named Constants

Raw numbers in code rarely explain their purpose. A named constant ties the meaning directly to the value.

**Before:**
```js
// Set timeout for one day
setTimeout(logoutUser, 86400000);
```

**After:**
```js
const ONE_DAY_IN_MS = 86400000;
setTimeout(logoutUser, ONE_DAY_IN_MS);
```

---

### 5. Fix Misleading or Stale Comments

A comment that contradicts the code is worse than no comment. If code is updated but the comment is not, it becomes misinformation. Replace with named constants and self-documenting logic.

---

### 5b. Flag Dead Code — Don't Auto-Remove

Unused imports, variables, and local functions that are clearly dead (typos, leftovers from a deleted feature) should be removed. But **exported functions, types, and utilities must never be auto-deleted** — they may be intentional APIs, planned features, or used by external consumers not visible in the codebase.

**Safe to remove without asking:**
- Imports that nothing in the file uses
- Local variables declared but never read
- Private/unexported functions never called within the file

**Flag but do NOT remove — ask first:**
- Exported functions with zero current callers
- Exported types/interfaces with zero current references
- `_` prefixed parameters (may be required by interface contracts)

---

## When Comments ARE Acceptable

- **File-level context** — what this module does and why it exists (keep file path comments like `// auth/auth.ts`)
- **Guardrail warnings** — e.g., "Do not change this value without updating the DB migration"
- **Non-obvious external constraints** — API rate limits, browser quirks, regulatory requirements
- **Links to references** — specs, RFCs, tickets explaining business rules
- **TODO / FIXME** — tracked, time-bound notes with context
- **Architectural branch comments** — e.g., `// ── Bootstrap mode ──`

### 6. Comments Must Communicate the Crux

When a comment is warranted, it must capture the **single most important insight** about the code — the thing a developer would otherwise have to reverse-engineer. A comment that doesn't accelerate understanding is noise.

**The crux test:** If a new developer reads *only* the comment and skips the code, do they walk away with the essential mental model? If not, rewrite it.

**Before:**
```js
// Hash the password
const { hashPassword } = await import("better-auth/crypto");
return hashPassword(password);
```

**After (comment earns its place by explaining the non-obvious constraint):**
```js
// better-auth calls hash() on both sign-up AND sign-in — strength validation must live elsewhere
const { hashPassword } = await import("better-auth/crypto");
return hashPassword(password);
```

**Guidelines:**
- Lead with the **constraint, gotcha, or design decision** — not a restatement of the code
- One comment should cover **one insight** — if you need two, the code may need splitting
- If the comment only says what the next line does, delete it — the code is the comment
- Prefer the format: `// <non-obvious fact> — <consequence or action>`

### 7. Use Lightweight Section Headers

Use `// ── Section Name ──` for both constant groups and code sections. One line, no decoration. Never use multi-line box dividers.

**Before:**
```js
// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Session resolution
// ---------------------------------------------------------------------------
```

**After:**
```js
// ── Public API ──

// ── Session Resolution ──
```

This also applies to grouping constants at the top of a file:
```js
// ── Timing ──
const TEXT_STREAM_INTERVAL_MS = 1500;
const STATUS_DEBOUNCE_MS = 2000;

// ── Limits ──
const MAX_RETRIES = 3;
const TIMEOUT_MS = 30000;
```

---

## Refactoring Checklist

Before committing, verify:

- [ ] Every variable name tells you **what it holds**
- [ ] Every function name tells you **what it does or answers**
- [ ] All magic numbers replaced with **named constants**
- [ ] Complex `if` conditions **extracted into named variables or functions**
- [ ] Every comment explains **why**, not **what**
- [ ] Every existing comment still **accurate** after changes
- [ ] No comment could be **deleted** by simply renaming something
- [ ] Section headers use **`// ── Name ──`** format — no multi-line box dividers
- [ ] No **dead imports or unused local variables** — safe to remove. **Exported** unused items: flag, don't auto-delete

---

## Critical Constraint

**No functional changes.** All refactoring must preserve exact runtime behavior. After every change, run `npx tsc --noEmit` to verify type safety. If any file outside the assigned folder is affected by a rename/extract, update it too.

---

## Workflow

1. Read all files in the assigned folder
2. Apply rules above — naming, constants, condition extraction, comment cleanup
3. After first pass, audit again for: repeated patterns, flag/check extraction, if/else → map conversions
4. Run `npx tsc --noEmit` to verify
5. Report what was changed and why
