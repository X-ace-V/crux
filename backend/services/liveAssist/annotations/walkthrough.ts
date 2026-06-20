// services/liveAssist/annotations/walkthrough.ts
// Step 2 of the synced walkthrough: turn the parsed narration segments into a
// playable timeline. Every inline mark's target is grounded in ONE vision call
// (reusing the accurate Gemini grounding path), then synthesized into the same
// primitives the overlay already renders. The result is an ordered list of
// {text, primitives} the renderer plays segment by segment, in lockstep with
// the spoken audio. Pure orchestration — no I/O beyond the grounding call.

import { groundTargets, type GroundTarget, type LlmUsage } from './grounding.js';
import { synthesizeAction } from './synthesize.js';
import type { AnnotateAction, AnnotationPrimitive, NormBox } from './types.js';
import type { NarrationSegment } from './markStream.js';
import type { ResolvedProvider } from '../llm/index.js';

export interface TimelineSegment {
  /** Spoken text for this step; the mark (if any) fires once it finishes. */
  text: string;
  /** Rendered primitives for this step's mark — empty when the step has no
   *  mark or grounding couldn't locate the target (better nothing than wrong). */
  primitives: AnnotationPrimitive[];
}

export interface WalkthroughTimeline {
  segments: TimelineSegment[];
  usage: LlmUsage | null;
}

export const buildWalkthroughTimeline = async (
  resolved: ResolvedProvider,
  frameJpegBase64: string,
  segments: NarrationSegment[],
): Promise<WalkthroughTimeline> => {
  // Flatten every segment's mark into one numbered grounding batch.
  const targets: GroundTarget[] = [];
  const segmentMarkId: (number | null)[] = [];
  let nextId = 1;
  for (const seg of segments) {
    if (seg.mark) {
      targets.push({ id: nextId, description: seg.mark.target });
      segmentMarkId.push(nextId);
      nextId += 1;
    } else {
      segmentMarkId.push(null);
    }
  }

  if (targets.length === 0) {
    return { segments: segments.map((s) => ({ text: s.text, primitives: [] })), usage: null };
  }

  const { boxes, usage } = await groundTargets(resolved, frameJpegBase64, targets);

  const out: TimelineSegment[] = segments.map((seg, i) => {
    const markId = segmentMarkId[i];
    const box: NormBox | undefined = markId != null ? boxes.get(markId) : undefined;
    if (!seg.mark || !box) return { text: seg.text, primitives: [] };
    const action: AnnotateAction = {
      action: seg.mark.shape,
      target: seg.mark.target,
      ...(seg.mark.label ? { label: seg.mark.label } : {}),
    };
    return { text: seg.text, primitives: synthesizeAction(action, [box]) };
  });

  return { segments: out, usage };
};
