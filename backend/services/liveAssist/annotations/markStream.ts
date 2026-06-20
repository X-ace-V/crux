// services/liveAssist/annotations/markStream.ts
// Streaming parser for the synced-walkthrough format: the model weaves inline
// [MARK: target | shape | label] tags into its narration, in the order it
// mentions each element. This splits the visible narration into an ordered
// timeline of segments — each carrying the spoken text that PRECEDES a mark,
// then the mark fired once that text has been spoken — so the renderer can move
// the cursor and draw the annotation exactly when the narration reaches it.
//
// Like StreamFenceFilter, tag markers can straddle chunk boundaries, so text
// that could still be the start of "[MARK:" is held back; everything provably
// ordinary is emitted immediately for the live text bubble.

export type MarkShape = 'circle' | 'box' | 'arrow' | 'point' | 'underline';

const MARK_SHAPES: readonly MarkShape[] = ['circle', 'box', 'arrow', 'point', 'underline'];

/** A grounded mark requested inline in the narration. */
export interface InlineMark {
  /** Natural-language description of the on-screen element to ground + outline. */
  target: string;
  shape: MarkShape;
  label?: string;
}

/** One timeline step: text spoken first, then `mark` (if any) fires. */
export interface NarrationSegment {
  text: string;
  mark?: InlineMark;
}

const TAG_OPEN = '[MARK:';
const MAX_TARGET_LEN = 200;
const MAX_LABEL_LEN = 80;

export class MarkStreamParser {
  private pending = '';
  /** Narration accumulated since the last mark — becomes the next segment's text. */
  private currentText = '';
  private segments: NarrationSegment[] = [];

  /** Feed a stream chunk; returns the narration text now safe to show (tags stripped). */
  feed(chunk: string): string {
    this.pending += chunk;
    let visible = '';

    for (;;) {
      const open = this.pending.indexOf(TAG_OPEN);
      if (open === -1) {
        // Emit everything except a suffix that could be the start of "[MARK:".
        const hold = this.holdbackLen(this.pending);
        const emit = this.pending.slice(0, this.pending.length - hold);
        visible += emit;
        this.currentText += emit;
        this.pending = this.pending.slice(this.pending.length - hold);
        return visible;
      }

      // Text before the tag is ordinary narration.
      const before = this.pending.slice(0, open);
      visible += before;
      this.currentText += before;

      const close = this.pending.indexOf(']', open + TAG_OPEN.length);
      if (close === -1) {
        // Tag opened but not closed yet — wait for the rest.
        this.pending = this.pending.slice(open);
        return visible;
      }

      const mark = this.parseMark(this.pending.slice(open + TAG_OPEN.length, close));
      // A malformed tag is dropped (no segment break) rather than shown raw.
      if (mark) {
        this.segments.push({ text: this.currentText, mark });
        this.currentText = '';
      }
      this.pending = this.pending.slice(close + 1);
    }
  }

  /** Call once after the stream ends; returns any trailing visible text. */
  flush(): string {
    const tail = this.pending;
    this.pending = '';
    this.currentText += tail;
    if (this.currentText.length > 0) {
      this.segments.push({ text: this.currentText });
      this.currentText = '';
    }
    return tail;
  }

  getSegments(): NarrationSegment[] {
    return this.segments;
  }

  /** True if the model used any inline marks (i.e. this is a guided walkthrough). */
  hasMarks(): boolean {
    return this.segments.some((s) => s.mark);
  }

  /** Longest suffix of s that could still become "[MARK:". */
  private holdbackLen(s: string): number {
    const max = Math.min(s.length, TAG_OPEN.length - 1);
    for (let len = max; len > 0; len--) {
      if (TAG_OPEN.startsWith(s.slice(s.length - len))) return len;
    }
    return 0;
  }

  private parseMark(raw: string): InlineMark | null {
    const parts = raw.split('|').map((p) => p.trim());
    const target = (parts[0] ?? '').slice(0, MAX_TARGET_LEN);
    if (!target) return null;
    const shape = MARK_SHAPES.includes(parts[1] as MarkShape) ? (parts[1] as MarkShape) : 'point';
    const label = (parts[2] ?? '').slice(0, MAX_LABEL_LEN) || undefined;
    return { target, shape, ...(label ? { label } : {}) };
  }
}
