// services/liveAssist/annotations/turnRunner.ts
// Per-turn annotation orchestrator. Built for ALIGNMENT with the text answer:
// blocks are handed in the moment the fence filter completes them mid-stream
// (not after the reply finishes), the full-res grounding frame is prefetched
// the instant an ```annotate fence OPENS, and each block draws as soon as its
// own grounding lands — so marks appear while the text is still streaming
// instead of seconds after it.
//
// Verification stays a single end-of-turn round across all grounded marks:
// it's a corrector, not a gate, so it never delays anything visible.

import type { CachedFrame } from '../frameStore.js';
import type { ResolvedProvider } from '../llm/index.js';
import {
  parsePrimitives,
  parseActions,
  MAX_ACTIONS,
  MAX_PRIMITIVES,
  type AnnotationPrimitive,
  type AnnotateAction,
  type NormBox,
} from './types.js';
import {
  groundTargets,
  refineTargets,
  verifyAnnotations,
  type GroundTarget,
  type LlmUsage,
} from './grounding.js';
import { synthesizePlan } from './synthesize.js';
import type { DrawBlock } from './fenceFilter.js';

// 0 = marks are persistent. They go away only when the user erases them,
// asks the assistant to clear, new marks replace them, or the screen
// underneath visibly changes — NOT on a timer and NOT on every new turn
// (follow-up questions about a drawn diagram must keep it on screen).
export const ANNOTATION_TTL_MS = 0;
// How long grounding waits for the renderer's full-resolution capture before
// falling back to the (blurrier) cached stream frame.
export const GROUND_FRAME_TIMEOUT_MS = 5_000;
// How long verification waits for the renderer's composited screenshot.
export const VERIFY_FRAME_TIMEOUT_MS = 10_000;

/** A frame the renderer sent in response to a backend request. */
export interface ClientFrame {
  jpegBase64: string;
  displayId?: string;
}

/** The subset of LiveAssistOutbound this runner emits (kept local to avoid a
 *  runtime import cycle with index.ts). */
type RunnerOutbound =
  | { type: 'annotations'; turnId: string; displayId?: string; items: AnnotationPrimitive[]; ttlMs: number }
  | { type: 'annotations-clear' }
  | { type: 'verify-request'; turnId: string }
  | { type: 'ground-frame-request'; turnId: string }
  | { type: 'annotation-status'; turnId: string; phase: 'grounding' | 'drawn' | 'verifying' | 'verified' | 'corrected' | 'failed' };

export interface AnnotationTurnDeps {
  turnId: string;
  /** Cached stream frame at dispatch time (sensitivity gate + fallback image). */
  frame: CachedFrame | null;
  /** Provider/model used for grounding + verification calls. */
  groundingResolved: ResolvedProvider;
  send: (msg: RunnerOutbound) => void;
  /** Session helper: wait for the renderer to answer a frame request. */
  waitForClientFrame: (key: string, timeoutMs: number) => Promise<ClientFrame | null>;
  /** Session helper: meter an LLM call into session + lifetime cost. */
  addCost: (resolved: ResolvedProvider, usage: LlmUsage | null) => void;
  isClosed: () => boolean;
  log: { info: (msg: string) => void; warn: (msg: string, err?: unknown) => void };
}

interface AnnoSlot {
  items: AnnotationPrimitive[];
  /** Grounded-slot bookkeeping, used by the correction round. */
  actions?: AnnotateAction[];
  boxesByAction?: (NormBox | undefined)[][];
  checks?: { id: number; target: string; markDescription: string }[];
}

export class AnnotationTurnRunner {
  private deps: AnnotationTurnDeps;
  private slots: AnnoSlot[] = [];
  private pipelines: Promise<void>[] = [];
  private groundFramePromise: Promise<ClientFrame | null> | null = null;
  /** Resolved HD frame once it lands — lets the coarse pass use it for free
   *  when the round-trip beat the block close (the usual case). */
  private hdFrame: ClientFrame | null = null;
  private displayId: string | undefined;
  private finished = false;

  constructor(deps: AnnotationTurnDeps) {
    this.deps = deps;
    this.displayId = deps.frame?.displayId;
  }

  /**
   * Kick the full-res frame round-trip NOW (called the moment an ```annotate
   * fence opens) so the capture + upload overlap with the model still
   * emitting the block's JSON. Idempotent.
   */
  prefetchGroundFrame(): void {
    if (this.groundFramePromise) return;
    const { frame, turnId } = this.deps;
    if (!frame || frame.sensitive) return;
    this.deps.send({ type: 'ground-frame-request', turnId });
    this.groundFramePromise = this.deps.waitForClientFrame(`g:${turnId}`, GROUND_FRAME_TIMEOUT_MS);
    void this.groundFramePromise.then((f) => {
      this.hdFrame = f;
      if (f?.displayId) this.displayId = f.displayId;
    });
  }

  /** Hand over a completed block — processing starts immediately, mid-stream. */
  addBlock(block: DrawBlock): void {
    if (this.deps.isClosed() || this.finished) return;
    const slotIdx = this.slots.length;
    this.slots.push({ items: [] });
    const run = block.tag === 'draw'
      ? this.runDrawBlock(slotIdx, block.content)
      : this.runAnnotateBlock(slotIdx, block.content);
    this.pipelines.push(run.catch((err) => this.deps.log.warn('[annotate] block pipeline failed', err)));
  }

  /** True if any block was handed in. */
  hasWork(): boolean {
    return this.slots.length > 0;
  }

  /**
   * Await all block pipelines, then run ONE verification round over every
   * grounded mark of the turn. Call after the stream ends (fire-and-forget).
   */
  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    await Promise.all(this.pipelines);
    if (this.deps.isClosed()) return;
    if (this.slots.every((s) => s.items.length === 0)) {
      if (this.slots.length > 0) {
        this.deps.send({ type: 'annotation-status', turnId: this.deps.turnId, phase: 'failed' });
      }
      return;
    }
    await this.verifyAndCorrect();
  }

  /** Re-send the full current mark set (replace semantics on the client). */
  private sendCurrent(): void {
    if (this.deps.isClosed()) return;
    const items = this.slots.flatMap((s) => s.items).slice(0, MAX_PRIMITIVES);
    if (items.length === 0) return;
    this.deps.send({
      type: 'annotations',
      turnId: this.deps.turnId,
      displayId: this.displayId,
      items,
      ttlMs: ANNOTATION_TTL_MS,
    });
  }

  private async runDrawBlock(slotIdx: number, content: string): Promise<void> {
    const prims = parsePrimitives(content);
    if (prims.length === 0) return;
    this.slots[slotIdx].items = prims;
    this.sendCurrent();
    this.deps.send({ type: 'annotation-status', turnId: this.deps.turnId, phase: 'drawn' });
  }

  private async runAnnotateBlock(slotIdx: number, content: string): Promise<void> {
    const { frame, groundingResolved, turnId } = this.deps;
    const parsed = parseActions(content).slice(0, MAX_ACTIONS);
    // 'clear' is a lifecycle command — honor it before the frame gate (the
    // user can ask to wipe marks even when the screen isn't capturable).
    if (parsed.some((a) => a.action === 'clear')) {
      this.deps.send({ type: 'annotations-clear' });
      this.deps.log.info(`[annotate] cleared marks on request turn=${turnId}`);
    }
    const actions = parsed.filter(
      (a): a is Exclude<typeof a, { action: 'clear' }> => a.action !== 'clear',
    );
    if (actions.length === 0) return;
    if (!frame || frame.sensitive) {
      this.deps.log.info('[annotate] skipping grounded actions - no usable frame');
      return;
    }

    this.deps.send({ type: 'annotation-status', turnId, phase: 'grounding' });
    this.prefetchGroundFrame();
    // LATENCY RULE: never wait for the HD round-trip. Use the HD frame if it
    // already landed (prefetch usually beats the block close), otherwise
    // ground coarse on the cached stream frame — the zoom pass below fixes
    // precision afterwards, off the visible path.
    const coarseJpeg = this.hdFrame?.jpegBase64 ?? frame.jpegBase64;
    this.deps.log.info(`[annotate] coarse grounding on ${this.hdFrame ? 'full-res' : 'stream'} frame via ${groundingResolved.modelId}`);

    // Flatten every action's target(s) into one numbered list so a single
    // vision call grounds the whole block.
    const targets: GroundTarget[] = [];
    const actionTargetIds: number[][] = [];
    let nextId = 1;
    for (const a of actions) {
      const descs = a.action === 'path' ? a.waypoints : [a.target];
      actionTargetIds.push(descs.map((d) => {
        targets.push({ id: nextId, description: d });
        return nextId++;
      }));
    }

    const slot = this.slots[slotIdx];
    let boxes: Map<number, NormBox>;
    try {
      const res = await groundTargets(groundingResolved, coarseJpeg, targets);
      this.deps.addCost(groundingResolved, res.usage);
      boxes = res.boxes;
      const boxesByAction = actionTargetIds.map((ids) => ids.map((id) => boxes.get(id)));
      const plan = synthesizePlan(actions, boxesByAction);
      slot.actions = actions;
      slot.boxesByAction = boxesByAction;
      slot.checks = plan.checks;
      slot.items = plan.items;
      if (plan.items.length > 0) {
        // Marks go on screen NOW, from coarse boxes — alignment beats
        // perfection; the refine pass nudges them right afterwards.
        this.sendCurrent();
        this.deps.send({ type: 'annotation-status', turnId, phase: 'drawn' });
        this.deps.log.info(`[annotate] drawn turn=${turnId} slot=${slotIdx} items=${plan.items.length} (coarse)`);
      }
    } catch (err) {
      this.deps.log.warn('[annotate] grounding failed', err);
      return;
    }

    // ── background zoom refinement (marks already visible) ──
    if (boxes.size === 0) return;
    const hd = this.groundFramePromise ? await this.groundFramePromise : null;
    if (!hd || this.deps.isClosed()) return; // no full-res frame → nothing sharper to refine against
    try {
      const ref = await refineTargets(groundingResolved, hd.jpegBase64, targets, boxes);
      this.deps.addCost(groundingResolved, ref.usage);
      if (!ref.changed || this.deps.isClosed()) return;
      slot.boxesByAction = actionTargetIds.map((ids) => ids.map((id) => ref.boxes.get(id)));
      slot.items = synthesizePlan(actions, slot.boxesByAction).items;
      this.sendCurrent();
      this.deps.log.info(`[annotate] refined turn=${turnId} slot=${slotIdx}`);
    } catch (err) {
      this.deps.log.warn('[annotate] refinement failed', err);
    }
  }

  private async verifyAndCorrect(): Promise<void> {
    const { turnId, groundingResolved } = this.deps;
    // Flatten every slot's checks with globally unique ids for one verify call.
    const flat: { slotIdx: number; actionIdx: number; target: string; markDescription: string }[] = [];
    this.slots.forEach((slot, slotIdx) => {
      slot.checks?.forEach((c) => {
        // synthesizePlan's contract: local check id === action index + 1.
        flat.push({ slotIdx, actionIdx: c.id - 1, target: c.target, markDescription: c.markDescription });
      });
    });
    if (flat.length === 0) return;

    this.deps.send({ type: 'annotation-status', turnId, phase: 'verifying' });
    this.deps.send({ type: 'verify-request', turnId });
    const composite = await this.deps.waitForClientFrame(`v:${turnId}`, VERIFY_FRAME_TIMEOUT_MS);
    if (!composite || this.deps.isClosed()) return;

    try {
      const res = await verifyAnnotations(
        groundingResolved,
        composite.jpegBase64,
        flat.map((f, i) => ({ id: i + 1, target: f.target, markDescription: f.markDescription })),
      );
      this.deps.addCost(groundingResolved, res.usage);
      const failures = res.verdicts.filter((v) => !v.ok);
      if (failures.length === 0) {
        this.deps.send({ type: 'annotation-status', turnId, phase: 'verified' });
        return;
      }
      // A failure with a corrected box gets re-synthesized there; one without
      // means the target isn't visible — drop the mark rather than mislead.
      const changedSlots = new Set<number>();
      for (const f of failures) {
        const entry = flat[f.id - 1];
        if (!entry) continue;
        const slot = this.slots[entry.slotIdx];
        if (!slot.boxesByAction || entry.actionIdx < 0 || entry.actionIdx >= (slot.actions?.length ?? 0)) continue;
        slot.boxesByAction[entry.actionIdx] = [f.correctedBox];
        changedSlots.add(entry.slotIdx);
      }
      if (changedSlots.size === 0 || this.deps.isClosed()) return;
      for (const slotIdx of changedSlots) {
        const slot = this.slots[slotIdx];
        slot.items = synthesizePlan(slot.actions!, slot.boxesByAction!).items;
      }
      this.sendCurrent();
      this.deps.send({ type: 'annotation-status', turnId, phase: 'corrected' });
      this.deps.log.info(`[annotate] corrected turn=${turnId} fixed=${failures.length}`);
    } catch (err) {
      this.deps.log.warn('[annotate] verification failed', err);
    }
  }
}
