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
import { synthesizePlan, synthesizeAction, type AnnotationCheck } from './synthesize.js';
import type { DrawBlock } from './fenceFilter.js';
import { matchTargetsViaAx } from '../ax/axGrounding.js';

// 0 = marks are persistent. They go away only when the user erases them,
// asks the assistant to clear, new marks replace them, or the screen
// underneath visibly changes — NOT on a timer and NOT on every new turn
// (follow-up questions about a drawn diagram must keep it on screen).
export const ANNOTATION_TTL_MS = 0;
// How long grounding waits for the renderer's full-resolution capture before
// falling back to the (blurrier) cached stream frame.
export const GROUND_FRAME_TIMEOUT_MS = 5_000;
// Short grace the coarse pass gives the prefetched HD frame to land before
// falling back to the stream frame. The prefetch starts when the ```annotate
// fence OPENS, so the HD frame has usually arrived by the time the block closes
// and this adds nothing; it only bites when a capture is slow — and a sharp
// coarse box is worth ~1s there, since a wildly-off coarse box makes the zoom
// crop miss the target entirely.
export const COARSE_HD_WAIT_MS = 1_200;
// How long verification waits for the renderer's composited screenshot.
export const VERIFY_FRAME_TIMEOUT_MS = 10_000;
// One verification pass. With a grounding-trained model (Gemini) the coarse +
// refine boxes already land, so extra rounds mostly re-send marks that shift on
// screen mid-explanation and reload the renderer that's playing audio (stutter).
// Kept at 1 as a single safety-net correction; raise only for weak grounders.
export const MAX_VERIFY_ROUNDS = 1;

// Guide-cursor pacing: estimate how long the turn's narration takes to speak so
// the renderer can spread the cursor walk across it (instead of zipping through
// the marks in a few seconds while the voice is still on step one). ~15 chars/s
// is a typical TTS rate; clamped so a one-liner still gets a calm walk and a
// wall of text doesn't strand the cursor forever.
const SPEECH_MS_PER_CHAR = 65;
const PACE_MIN_MS = 2_000;
const PACE_MAX_MS = 30_000;
const estimateSpeechMs = (text: string): number => {
  const chars = text.trim().length;
  if (chars === 0) return 0;
  return Math.min(PACE_MAX_MS, Math.max(PACE_MIN_MS, Math.round(chars * SPEECH_MS_PER_CHAR)));
};


/** A frame the renderer sent in response to a backend request. */
export interface ClientFrame {
  jpegBase64: string;
  displayId?: string;
}

/** The subset of LiveAssistOutbound this runner emits (kept local to avoid a
 *  runtime import cycle with index.ts). */
type RunnerOutbound =
  | { type: 'annotations'; turnId: string; displayId?: string; items: AnnotationPrimitive[]; ttlMs: number; guide?: boolean; paceTotalMs?: number }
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
  /** The turn's visible (spoken) text so far — used to pace the guide cursor. */
  getNarration: () => string;
  isClosed: () => boolean;
  log: { info: (msg: string) => void; warn: (msg: string, err?: unknown) => void };
}

interface AnnoSlot {
  items: AnnotationPrimitive[];
  /** Grounded-slot bookkeeping, used by the correction round. */
  actions?: AnnotateAction[];
  boxesByAction?: (NormBox | undefined)[][];
  checks?: AnnotationCheck[];
  /** Action indexes in the order they FIRST produced marks — items are emitted
   *  in this order on every wave so already-shown marks keep their positions
   *  (the renderer merges waves by index; see rebuildSlotItems). */
  actionOrder?: number[];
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
    void this.groundFramePromise.then((f) => this.acceptHdFrame(f));
  }

  /** The turn's display is PINNED to the stream frame's display — every box
   *  (AX, coarse, refine) is geometry for that screen. HD captures follow the
   *  cursor, so one taken after the cursor moved to another monitor shows a
   *  different screen entirely; accepting it would mix two displays' geometry
   *  into one mark set. Fail closed: reject it and stay on the stream frame. */
  private acceptHdFrame(f: ClientFrame | null): void {
    if (!f) return;
    if (f.displayId && this.displayId && f.displayId !== this.displayId) {
      this.deps.log.info(`[annotate] HD frame from display ${f.displayId} != turn display ${this.displayId} - rejected (cursor moved mid-turn)`);
      return;
    }
    this.hdFrame = f;
    if (f.displayId) this.displayId = f.displayId;
  }

  /** Hand over a completed block — processing starts immediately, mid-stream. */
  addBlock(block: DrawBlock): void {
    if (this.deps.isClosed() || this.finished) return;
    // ```control blocks are executed by the session (Tier 1 hook), never drawn.
    if (block.tag === 'control') return;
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

  /** Rebuild a grounded slot's items with wave-stable ordering: an action's
   *  marks keep the position they got from the wave that FIRST grounded them,
   *  and newly grounded actions append. Plain synthesizePlan re-emits in action
   *  order, which shifted every index when an earlier action landed in a later
   *  wave — the renderer merges waves by index, so that restarted the reveal
   *  walk and re-animated marks the user was already looking at. */
  private rebuildSlotItems(slot: AnnoSlot): void {
    const actions = slot.actions ?? [];
    const boxesByAction = slot.boxesByAction ?? [];
    const perAction = actions.map((action, i) => synthesizeAction(action, boxesByAction[i] ?? []));
    const order = (slot.actionOrder ??= []);
    perAction.forEach((prims, i) => {
      if (prims.length > 0 && !order.includes(i)) order.push(i);
    });
    slot.items = order.flatMap((i) => perAction[i]);
  }

  /** Re-send the full current mark set (replace semantics on the client). */
  private sendCurrent(): void {
    if (this.deps.isClosed()) return;
    const items = this.slots.flatMap((s) => s.items).slice(0, MAX_PRIMITIVES);
    if (items.length === 0) return;
    // Grounded `annotate` slots carry `actions`; those marks land on real UI
    // targets, so the renderer drives the step-by-step guide cursor over them.
    // Free-form `draw` slots have no actions → no cursor.
    const guide = this.slots.some((s) => (s.actions?.length ?? 0) > 0);
    const paceTotalMs = guide ? estimateSpeechMs(this.deps.getNarration()) : 0;
    this.deps.send({
      type: 'annotations',
      turnId: this.deps.turnId,
      displayId: this.displayId,
      items,
      ttlMs: ANNOTATION_TTL_MS,
      guide,
      ...(paceTotalMs > 0 ? { paceTotalMs } : {}),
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

    this.prefetchGroundFrame();

    // Flatten every action's target(s) into one numbered list. Targets whose
    // action carries a planner-supplied inline box are already located — they
    // skip the vision call entirely, so those marks draw the instant the block
    // closes; only the rest go through grounding.
    const targets: GroundTarget[] = [];
    const actionTargetIds: number[][] = [];
    const boxes = new Map<number, NormBox>();
    let nextId = 1;
    for (const a of actions) {
      const descs = a.action === 'path' ? a.waypoints : [a.target];
      actionTargetIds.push(descs.map((d) => {
        targets.push({ id: nextId, description: d });
        return nextId++;
      }));
    }

    // Start the HD-frame grace race NOW so it counts down WHILE AX matching
    // runs — they are independent (AX reads the accessibility tree, the HD
    // wait is a renderer round-trip), and serializing them stacked the AX
    // helper's spawn time on top of the capture wait every annotated turn.
    const hdGraceRace: Promise<ClientFrame | null> = (!this.hdFrame && this.groundFramePromise)
      ? Promise.race([
          this.groundFramePromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), COARSE_HD_WAIT_MS)),
        ])
      : Promise.resolve(null);

    // Accessibility-tree grounding first: a confident text match against the
    // frontmost app's real elements is pixel-exact and beats any vision call.
    // AX-grounded targets skip refine entirely - there is nothing more
    // accurate to correct with. Everything else waits for real vision
    // grounding: a mark is drawn only from a measured box, never a guess.
    const axIds = new Set<number>();
    try {
      const axBoxes = await matchTargetsViaAx(targets, this.displayId);
      for (const [id, box] of axBoxes) {
        boxes.set(id, box);
        axIds.add(id);
      }
    } catch (err) {
      this.deps.log.warn('[annotate] ax grounding failed', err);
    }

    const ungrounded = targets.filter((t) => !boxes.has(t.id));

    const slot = this.slots[slotIdx];
    slot.actions = actions;

    const applyBoxes = (drawnHow: string): void => {
      const boxesByAction = actionTargetIds.map((ids) => ids.map((id) => boxes.get(id)));
      slot.boxesByAction = boxesByAction;
      slot.checks = synthesizePlan(actions, boxesByAction).checks;
      this.rebuildSlotItems(slot);
      if (slot.items.length > 0) {
        // Marks go on screen NOW, from coarse boxes — alignment beats
        // perfection; the refine pass nudges them right afterwards.
        this.sendCurrent();
        this.deps.send({ type: 'annotation-status', turnId, phase: 'drawn' });
        this.deps.log.info(`[annotate] drawn turn=${turnId} slot=${slotIdx} items=${slot.items.length} (${drawnHow})`);
      }
    };

    // AX-exact marks are visible immediately; vision-grounded ones follow as
    // their measured boxes land.
    if (boxes.size > 0) applyBoxes('ax');

    if (ungrounded.length > 0) {
      this.deps.send({ type: 'annotation-status', turnId, phase: 'grounding' });
      // Prefer the sharp HD frame for coarse grounding, but bound the wait:
      // the grace race has been counting down since before AX ran, so by now
      // it usually resolved for free. A slow capture still can't stall the
      // first marks; the full prefetch promise resolves later for zoom-refine.
      const hd = await hdGraceRace;
      if (hd?.jpegBase64) this.acceptHdFrame(hd);
      if (this.deps.isClosed()) return;
      // Fallback prefers the mark-free stream frame: the 1fps loop bakes
      // visible marks into jpegBase64 for the conversational model, and a
      // grounder shown those marks happily grounds onto them.
      const coarseJpeg = this.hdFrame?.jpegBase64 ?? frame.cleanJpegBase64 ?? frame.jpegBase64;
      this.deps.log.info(`[annotate] coarse grounding ${ungrounded.length}/${targets.length} targets on ${this.hdFrame ? 'full-res' : 'stream'} frame via ${groundingResolved.modelId}`);
      try {
        const res = await groundTargets(groundingResolved, coarseJpeg, ungrounded);
        this.deps.addCost(groundingResolved, res.usage);
        for (const [id, box] of res.boxes) boxes.set(id, box);
        applyBoxes('coarse');
      } catch (err) {
        this.deps.log.warn('[annotate] grounding failed', err);
        // Inline-boxed marks (if any) stay on screen; only the vision-call
        // targets are lost this turn.
        if (boxes.size === 0) return;
      }
    }

    // ── background zoom refinement (marks already visible) ──
    if (boxes.size === 0) return;
    // Await the prefetch, then use the ACCEPTED frame only — a raw promise
    // result can be a rejected cross-display capture (see acceptHdFrame).
    if (this.groundFramePromise) await this.groundFramePromise;
    const hd = this.hdFrame;
    if (!hd || this.deps.isClosed()) return; // no full-res frame → nothing sharper to refine against
    try {
      // AX-grounded targets are exact by construction - refining them against
      // a vision model could only make them worse.
      const refinable = targets.filter((t) => !axIds.has(t.id));
      if (refinable.length === 0) return;
      const ref = await refineTargets(groundingResolved, hd.jpegBase64, refinable, boxes);
      this.deps.addCost(groundingResolved, ref.usage);
      if (!ref.changed || this.deps.isClosed()) return;
      slot.boxesByAction = actionTargetIds.map((ids) => ids.map((id) => ref.boxes.get(id)));
      this.rebuildSlotItems(slot);
      this.sendCurrent();
      this.deps.log.info(`[annotate] refined turn=${turnId} slot=${slotIdx}`);
    } catch (err) {
      this.deps.log.warn('[annotate] refinement failed', err);
    }
  }

  private async verifyAndCorrect(): Promise<void> {
    const { turnId, groundingResolved } = this.deps;
    type Check = { slotIdx: number } & AnnotationCheck;
    let pending: Check[] = [];
    this.slots.forEach((slot, slotIdx) => {
      slot.checks?.forEach((c) => pending.push({ slotIdx, ...c }));
    });
    if (pending.length === 0) return;

    this.deps.send({ type: 'annotation-status', turnId, phase: 'verifying' });
    let totalFixed = 0;

    // Each round verifies only the marks still in question on a fresh composite,
    // applies corrections, and re-checks the corrected ones next round. Marks the
    // checker confirmed drop out of `pending`, so the work shrinks toward zero.
    for (let round = 0; round < MAX_VERIFY_ROUNDS && pending.length > 0; round++) {
      if (this.deps.isClosed()) return;
      this.deps.send({ type: 'verify-request', turnId });
      const composite = await this.deps.waitForClientFrame(`v:${turnId}`, VERIFY_FRAME_TIMEOUT_MS);
      if (!composite || this.deps.isClosed()) return;
      // The verify capture follows the cursor. If it shows a DIFFERENT display
      // than the marks were drawn on, the verifier would compare screen B
      // against screen A's marks, fail everything, and emit a wave of bogus
      // "corrections" — fail closed and keep the marks as they are.
      if (composite.displayId && this.displayId && composite.displayId !== this.displayId) {
        this.deps.log.info(`[annotate] verify frame from display ${composite.displayId} != turn display ${this.displayId} - skipping verification`);
        this.deps.send({ type: 'annotation-status', turnId, phase: 'verified' });
        return;
      }

      let failures: Awaited<ReturnType<typeof verifyAnnotations>>['verdicts'];
      try {
        const res = await verifyAnnotations(
          groundingResolved,
          composite.jpegBase64,
          pending.map((p, i) => ({ id: i + 1, target: p.target, markDescription: p.markDescription })),
        );
        this.deps.addCost(groundingResolved, res.usage);
        failures = res.verdicts.filter((v) => !v.ok);
      } catch (err) {
        this.deps.log.warn('[annotate] verification failed', err);
        break;
      }
      if (failures.length === 0) break; // every pending mark now lands

      // A failure WITH a corrected box re-grounds the mark (re-checked next
      // round); one WITHOUT means the target isn't visible — set [undefined] so
      // synthesize emits nothing and the misleading mark disappears.
      const changedSlots = new Set<number>();
      const reverify: Check[] = [];
      for (const f of failures) {
        const entry = pending[f.id - 1];
        if (!entry) continue;
        const slot = this.slots[entry.slotIdx];
        if (!slot.boxesByAction || entry.actionIdx < 0 || entry.actionIdx >= (slot.actions?.length ?? 0)) continue;
        if (entry.waypointIdx != null) {
          // Path waypoint: replace just that point's box, leaving the rest of
          // the route intact. A null correction drops only that waypoint.
          const boxes = slot.boxesByAction[entry.actionIdx];
          if (!boxes || entry.waypointIdx < 0 || entry.waypointIdx >= boxes.length) continue;
          boxes[entry.waypointIdx] = f.correctedBox;
        } else {
          slot.boxesByAction[entry.actionIdx] = [f.correctedBox];
        }
        changedSlots.add(entry.slotIdx);
        if (f.correctedBox) reverify.push(entry);
      }
      if (changedSlots.size === 0) break;
      for (const slotIdx of changedSlots) {
        this.rebuildSlotItems(this.slots[slotIdx]);
      }
      if (this.deps.isClosed()) return;
      this.sendCurrent();
      totalFixed += failures.length;
      pending = reverify;
    }

    this.deps.send({ type: 'annotation-status', turnId, phase: totalFixed > 0 ? 'corrected' : 'verified' });
    if (totalFixed > 0) this.deps.log.info(`[annotate] corrected turn=${turnId} fixed=${totalFixed}`);
  }
}
