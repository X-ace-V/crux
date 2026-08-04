// services/liveAssist/annotations/fenceFilter.ts
// Streaming filter that strips ```draw and ```annotate fenced blocks out of
// the LLM token stream so the user never sees raw drawing JSON, while letting
// every other token (including normal code fences) through untouched.
//
// The hard part: fence markers can be split across arbitrary chunk
// boundaries ("``" in one chunk, "`draw\n" in the next). The filter keeps a
// small pending buffer and only withholds text that could still turn out to
// be a drawing fence; everything provably ordinary is emitted immediately so
// streaming latency is unaffected.

export interface DrawBlock {
  tag: 'draw' | 'annotate' | 'control';
  content: string;
}

export interface FenceFilterHooks {
  /** Fires the moment a draw/annotate fence OPENS — before its content has
   *  streamed. Lets the caller prefetch (e.g. the grounding frame) while the
   *  model is still emitting the block's JSON. */
  onBlockStart?: (tag: DrawBlock['tag']) => void;
  /** Fires when a block completes (mid-stream or at flush). */
  onBlock?: (block: DrawBlock) => void;
}

const TAGS = ['annotate', 'draw', 'control'] as const;
// Longest thing we might be mid-way through matching: "```annotate"
const MAX_HOLDBACK = 3 + 8;

export class StreamFenceFilter {
  private hooks: FenceFilterHooks;

  constructor(hooks: FenceFilterHooks = {}) {
    this.hooks = hooks;
  }
  private pending = '';
  private inside: DrawBlock['tag'] | null = null;
  /** True while we're swallowing the rest of the opening fence line. */
  private skippingFenceLine = false;
  /** True when a closing fence ended exactly at a chunk boundary — its
   *  trailing newline arrives in the NEXT chunk and must still be eaten. */
  private swallowNextNewline = false;
  private blockBuf = '';
  private blocks: DrawBlock[] = [];

  /** Feed a stream chunk; returns the text that is now safe to show. */
  feed(chunk: string): string {
    this.pending += chunk;
    if (this.swallowNextNewline && this.pending.length > 0) {
      this.swallowNextNewline = false;
      if (this.pending.startsWith('\r\n')) this.pending = this.pending.slice(2);
      else if (this.pending.startsWith('\n')) this.pending = this.pending.slice(1);
    }
    let out = '';

    // Loop until pending can't be reduced further this round.
    for (;;) {
      if (this.inside) {
        if (this.skippingFenceLine) {
          const nl = this.pending.indexOf('\n');
          if (nl === -1) { this.pending = ''; return out; } // discard partial fence line
          this.pending = this.pending.slice(nl + 1);
          this.skippingFenceLine = false;
        }
        // Look for a closing ``` at the start of a line.
        const close = this.findLineStartFence(this.pending);
        if (close === -1) {
          // Keep a tail that could become "\n```" once more arrives.
          const keep = Math.min(this.pending.length, 4);
          this.blockBuf += this.pending.slice(0, this.pending.length - keep);
          this.pending = this.pending.slice(this.pending.length - keep);
          return out;
        }
        this.blockBuf += this.pending.slice(0, close);
        this.finishBlock();
        // Skip the closing fence and one trailing newline if present. When
        // the chunk ends exactly at the fence, the newline hasn't arrived
        // yet — flag it so the next feed() eats it.
        let rest = this.pending.slice(close + 3);
        if (rest.startsWith('\r\n')) rest = rest.slice(2);
        else if (rest.startsWith('\n')) rest = rest.slice(1);
        else if (rest.length === 0) this.swallowNextNewline = true;
        this.pending = rest;
        continue;
      }

      const idx = this.pending.indexOf('```');
      if (idx === -1) {
        // Emit everything except a suffix that could be the start of a fence.
        const hold = this.holdbackLen(this.pending);
        out += this.pending.slice(0, this.pending.length - hold);
        this.pending = this.pending.slice(this.pending.length - hold);
        return out;
      }

      const after = this.pending.slice(idx + 3);
      const match = this.matchTag(after);
      if (match === 'incomplete') {
        // Can't disambiguate yet — emit text before the fence, wait for more.
        out += this.pending.slice(0, idx);
        this.pending = this.pending.slice(idx);
        return out;
      }
      if (match === null) {
        // Ordinary fence (```python, closing ```, …) — pass it through and
        // keep scanning after it.
        out += this.pending.slice(0, idx + 3);
        this.pending = this.pending.slice(idx + 3);
        continue;
      }
      // It's one of ours — drop the fence and swallow the rest of its line.
      // Text before the fence is legit and still gets emitted.
      out += this.pending.slice(0, idx);
      this.inside = match;
      this.blockBuf = '';
      this.pending = this.pending.slice(idx + 3 + match.length);
      this.skippingFenceLine = true;
      try { this.hooks.onBlockStart?.(match); } catch { /* hook errors never break the stream */ }
    }
  }

  /** Call once after the stream ends. Returns any trailing visible text. */
  flush(): string {
    if (this.inside) {
      // Unterminated block — the model forgot the closing fence. Salvage it.
      this.blockBuf += this.pending;
      this.pending = '';
      this.finishBlock();
      return '';
    }
    const out = this.pending;
    this.pending = '';
    return out;
  }

  getBlocks(): DrawBlock[] {
    return this.blocks;
  }

  private finishBlock(): void {
    const tag = this.inside;
    this.inside = null;
    this.skippingFenceLine = false;
    const content = this.blockBuf.trim();
    this.blockBuf = '';
    if (tag && content) {
      const block: DrawBlock = { tag, content };
      this.blocks.push(block);
      try { this.hooks.onBlock?.(block); } catch { /* hook errors never break the stream */ }
    }
  }

  /** Index of a ``` that sits at the start of a line (or of the buffer). */
  private findLineStartFence(s: string): number {
    let from = 0;
    for (;;) {
      const i = s.indexOf('```', from);
      if (i === -1) return -1;
      if (i === 0 || s[i - 1] === '\n') return i;
      from = i + 1;
    }
  }

  /**
   * Given the text right after "```", decide whether this is a draw/annotate
   * fence. Returns the tag, null for "ordinary fence", or 'incomplete' when
   * more text is needed to tell (e.g. buffer ends at "```dra").
   */
  private matchTag(after: string): DrawBlock['tag'] | null | 'incomplete' {
    for (const tag of TAGS) {
      if (after.startsWith(tag)) {
        // Need one more char to rule out e.g. "```drawing".
        if (after.length === tag.length) return 'incomplete';
        const next = after[tag.length];
        if (!/[a-zA-Z0-9_-]/.test(next)) return tag;
      } else if (tag.startsWith(after)) {
        // after is a strict prefix of the tag — undecidable yet.
        return 'incomplete';
      }
    }
    return null;
  }

  /** Longest suffix of s that could still become one of our opening fences. */
  private holdbackLen(s: string): number {
    const max = Math.min(s.length, MAX_HOLDBACK);
    for (let len = max; len > 0; len--) {
      const suffix = s.slice(s.length - len);
      if (TAGS.some((tag) => ('```' + tag).startsWith(suffix))) return len;
    }
    return 0;
  }
}
