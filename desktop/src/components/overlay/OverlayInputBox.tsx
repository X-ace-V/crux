import { useState, useRef, useCallback, useEffect, useMemo, memo} from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useLiveAssistContextOptional } from '../../context/LiveAssistContext';
import { useDraggable } from '../../hooks/useDraggable';
import { useIslandState } from '../../hooks/useIslandState';
import { useScreenStream } from '../../hooks/useScreenStream';
import { MODEL_PROVIDERS, resolveReasoningEfforts, getEffortOpacity, modelSupportsVision, REASONING_EFFORT_LABELS, type ReasoningEffort, type ModelProvider } from '../chat/ModelSelectMenu';
import {
  LIVE_ASSIST_AVAILABLE_MODELS,
  LIVE_ASSIST_DEFAULT_MODEL,
  PROVIDER_NAMES as LIVE_PROVIDER_NAMES,
  type LiveAssistProviderId,
} from '../../lib/liveAssistProviders';
import ReasoningEffortMenu from '../chat/ReasoningEffortMenu';
import BashModeMenu from '../chat/BashModeMenu';
import { uploadImage } from '../../api/workspaceApi';
import type { ChatImage } from '../../types/workspace';
import type { Attachment } from '../../types/chat';
import { getItem as getUserStorage, setItem as setUserStorage } from '../../utils/userStorage';
import FadeClip from '../common/FadeClip';

import { MCP_ICONS, crescentMask } from '../workspace/WorkspaceCapsule';
import { getToolDisplayLabel } from '../workspace/tools/getToolDisplayLabel';
import { disconnectMCP, connectMCP } from '../../api/workspaceApi';
import PlusWhite from '../../assets/plus-white.svg';
import ModelWhite from '../../assets/model-white.svg';
import OpenEyeWhite from '../../assets/open-eye-white.svg';
import OpencodeWhite from '../../assets/opencode-white.svg';
import OpencodeBlack from '../../assets/opencode-black.svg';
import { buildModelMenuProviders } from '../../lib/modelMenuProviders';
import { ModelHoverCard, findModelDetail } from '../chat/ModelDetailCard';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';
import SquareIcon from '../../assets/square.svg';
import EnterIcon from '../../assets/enter.svg';
import MicWhite from '../../assets/mic-white.svg';
import WatchIcon from '../../assets/watch.svg';
import OverlayPlusMenu from './OverlayPlusMenu';
import OverlayModelMenu from './OverlayModelMenu';
import OverlayFileMenu from './OverlayFileMenu';
import OverlaySettingsBar from './OverlaySettingsBar';
import AvatarBuddy from '../chat/AvatarBuddy';
import { getStoredAvatar, AVATAR_CHANGE_EVENT } from '../../utils/avatarRegistry';
import type { AvatarName, AvatarState } from '../../utils/avatarRegistry';

interface OverlayInputBoxProps {
  showResponseBox: boolean;
  onToggleResponseBox: () => void;
  onSwitchToDesktop: () => void;
  /** Phase 2: render in flow inside the content-sized control window (no fixed
   *  positioning; drag moves the OS window; menus open downward). */
  windowed?: boolean;
  /** Windowed drag (owned by OverlayRoot): current CSS translate offset, a ref
   *  registrar for the draggable element, and the mousedown handler. */
  dragOffset?: { x: number; y: number };
  registerDragEl?: (el: HTMLElement | null) => void;
  onBoxDragStart?: (e: React.MouseEvent) => void;
  /** Compact-island upward travel so it docks in the menu-bar/notch row. */
  compactRisePx?: number;
}

const MIN_BOX_H = 48;
const MAX_BOX_H = 200;

// ── Dynamic Island geometry ──
const PILL_WIDTH_PX = 520;
const COMPACT_WIDTH_PX = 320;
const COMPACT_HEIGHT_PX = 36;
// Body width is pinned so text never rewraps while the wrapper animates, the
// shrinking wrapper just clips it. Pill width minus the 1px border each side.
const EXPANDED_BODY_WIDTH_PX = PILL_WIDTH_PX - 2;
// Slightly past the 420ms open transition, after which the wrapper hands
// height back to the fast typing-growth transition.
const EXPAND_SETTLE_MS = 460;
// Tail of the streaming answer shown in the compact island when no
// tool/reasoning chip is available.
const COMPACT_TAIL_CHARS = 42;
// Interim speech hypothesis shown in the live status row - one line only.
const INTERIM_TAIL_CHARS = 56;
// Persona editor needs more vertical room — a 3000-char body can easily run
// 30+ lines. Capped separately from the normal input so we don't make every
// chat message box huge.
const PERSONA_MAX_BOX_H = 340;
// Textarea-specific minimum so the editor opens at a usable size even with
// empty content (the pill's total height = this + chrome).
const PERSONA_TEXTAREA_MIN_H = 80;
const PERSONA_MAX_CHARS = 3000;
const PERSONA_WARN_CHARS = 2800;

// Rotating status copy shown in the input pill while Live Assist is listening
// idle — each phrase answers "what's happening right now" in plain language
// so the user doesn't have to guess whether the mic is really live.
const LIVE_ROTATION = [
  'Listening. Just speak',
  'Mic is live',
  'Answers appear as you talk',
  'Ready when you are',
] as const;
const LIVE_ROTATION_INTERVAL_MS = 5000;

// Provider brand colors for the revolving arc
const PROVIDER_ARC_COLORS: Record<string, string | string[]> = {
  openai: '#FFFFFF',
  anthropic: '#D97757',
  google: ['#F14336', '#FBBB00', '#28B446', '#518EF8'],
  xai: '#736CD3',
  openrouter: '#7375f2',
};

function getArcBackground(providerId: string | undefined): string {
  const colors = providerId ? PROVIDER_ARC_COLORS[providerId] : undefined;
  if (!colors) {
    return `conic-gradient(from var(--arc-angle), transparent 0deg, transparent 260deg, rgba(255,255,255,0) 280deg, rgba(255,255,255,0.7) 310deg, rgba(255,255,255,0.9) 330deg, rgba(255,255,255,0.7) 350deg, transparent 360deg)`;
  }
  if (Array.isArray(colors)) {
    // Google: 4-color segments in the arc
    return `conic-gradient(from var(--arc-angle), transparent 0deg, transparent 260deg, ${colors[0]} 280deg, ${colors[1]} 300deg, ${colors[2]} 320deg, ${colors[3]} 340deg, transparent 360deg)`;
  }
  // Single color with opacity fade
  return `conic-gradient(from var(--arc-angle), transparent 0deg, transparent 260deg, ${colors}00 280deg, ${colors}B3 310deg, ${colors}E6 330deg, ${colors}B3 350deg, transparent 360deg)`;
}

// Static provider dot for compact-island moments when the arc is not spinning.
function getProviderDotColor(providerId: string | undefined): string {
  const colors = providerId ? PROVIDER_ARC_COLORS[providerId] : undefined;
  if (!colors) return 'rgba(255,255,255,0.85)';
  return Array.isArray(colors) ? colors[0] : colors;
}

// Live Assist uses a fixed amber arc — same pale amber the old halo glow
// used (hsl(40 80% 80%)). Stays consistent regardless of which LLM the
// resolver picks, so the visual signature "this is Live Assist listening"
// doesn't shift mid-session. Same opacity fade pattern as the provider
// single-color arcs for visual consistency.
const LIVE_ASSIST_ARC_BACKGROUND =
  `conic-gradient(from var(--arc-angle), transparent 0deg, transparent 260deg, hsl(40 80% 80% / 0) 280deg, hsl(40 80% 80% / 0.7) 310deg, hsl(40 80% 80% / 0.95) 330deg, hsl(40 80% 80% / 0.7) 350deg, transparent 360deg)`;
// Same amber signature for the compact island's static dot.
const LIVE_ASSIST_DOT_COLOR = 'hsl(40 80% 80%)';

/**
 * Floating draggable input pill for overlay mode. Supports text input, file
 * attachments, and screen viewing with continuous capture. Position-aware:
 * menus and settings bar render above or below the pill depending on which
 * screen half it occupies.
 */
const OverlayInputBox = ({ showResponseBox, onToggleResponseBox, onSwitchToDesktop, windowed = false, dragOffset, registerDragEl, onBoxDragStart, compactRisePx = 0 }: OverlayInputBoxProps) => {
  // `isLoading` from useWorkspace() is intentionally NOT destructured: it
  // fires during the brief DB fetch when the overlay mounts / switches
  // session, which is not the same as "agent is producing a response"
  // (that's `isAgentWorking`). Including it caused the arc to flash
  // every time the user switched into overlay mode.
  const {
    isAgentWorking,
    isCancelling,
    thinkingSteps,
    toolEvents,
    sendMessage,
    cancelGeneration,
    selectedModel,
    setSelectedModel,
    selectedImageModel,
    setSelectedImageModel,
    availableProviders,
    selectedMcpIds,
    toggleSelectedMcp,
    sessionId,
    messages,
    runtime,
    refreshProviders,
    bashMode,
    setBashMode,
    bashApproval: rawBashApproval,
    respondBashApproval,
  } = useWorkspace();

  const [inputText, setInputText] = useState('');
  // Persona editor draft — separate from inputText so the chat draft isn't
  // clobbered while the user is defining the agent's persona. Seeded from
  // currentPersona when the editor opens; discarded on cancel (per spec:
  // nothing is saved unless the user clicks Save).
  const [personaDraft, setPersonaDraft] = useState('');
  const [isPersonaSaving, setIsPersonaSaving] = useState(false);
  const personaTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [isEffortMenuOpen, setIsEffortMenuOpen] = useState(false);
  const effortBtnRef = useRef<HTMLButtonElement>(null);
  const [isBashMenuOpen, setIsBashMenuOpen] = useState(false);
  const bashBtnRef = useRef<HTMLButtonElement>(null);
  const [reasoningEffort, setReasoningEffortRaw] = useState<ReasoningEffort>('none');
  const [isHovered, setIsHovered] = useState(false);
  const dialogOpenRef = useRef(false);
  const [boxHeight, setBoxHeight] = useState(MIN_BOX_H);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusBtnRef = useRef<HTMLButtonElement>(null);
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<Attachment[]>([]);
  const [isFileMenuOpen, setIsFileMenuOpen] = useState(false);
  const fileIndicatorRef = useRef<HTMLDivElement>(null);
  const [isSending, setIsSending] = useState(false);
  // Message count captured at send time, so the isSending fallback below reacts
  // only to a NEW finalized agent reply — not a leftover from the previous turn.
  const sendBaselineLenRef = useRef(0);
  const messagesLenRef = useRef(0);
  messagesLenRef.current = messages.length;
  const [folderStatus, setFolderStatus] = useState<string | null>(null);
  const [isScreenViewing, setIsScreenViewing] = useState(false);

  const [selectedAvatar, setSelectedAvatar] = useState<AvatarName | null>(() => getStoredAvatar());
  const [isTyping, setIsTypingState] = useState(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avatarState: AvatarState = isAgentWorking ? 'working' : (isTyping ? 'typing' : 'idle');

  // The overlay window is pre-created before login, so the initial read may run before
  // user-scoped storage is ready. Re-read when auth signals ready and when the user
  // picks a different avatar from settings in the main window.
  useEffect(() => {
    const sync = () => setSelectedAvatar(getStoredAvatar());
    sync();
    window.addEventListener('user-storage-ready', sync);
    window.addEventListener(AVATAR_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('user-storage-ready', sync);
      window.removeEventListener(AVATAR_CHANGE_EVENT, sync);
    };
  }, []);
  useEffect(() => { return () => { if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current); }; }, []);

  const { latestFrameRef, startStream, stopStream } = useScreenStream();

  const { position, onMouseDown, elementRef } = useDraggable({
    initialPosition: {
      x: Math.max(8, (window.screen.availWidth || window.innerWidth) / 2 - 260),
      y: 30,
    },
  });

  // Windowed drag is owned by OverlayRoot (full-screen-during-drag for smooth,
  // modal-grade movement). This box just renders the offset OverlayRoot gives it
  // and forwards its element + mousedown up.
  const pillOffset = dragOffset ?? { x: 0, y: 0 };

  // Windowed: the pill sits at the top of its content-sized window, so menus
  // always open downward (the window grows down to fit them). Legacy: flip based
  // on which half of the screen the pill was dragged to.
  const isTopHalf = windowed || position.y < window.innerHeight / 2;

  // Menus open downward when box is in top half, upward when in bottom half
  const menuDirection: 'above' | 'below' = isTopHalf ? 'below' : 'above';

  const hasRunningToolEvents = toolEvents.some(e => e.status === 'running');
  const hasThinkingSteps = thinkingSteps.length > 0;
  const isBusy = isAgentWorking || isSending;
  const isIdle = !isBusy;
  const isWaiting = isBusy && !hasThinkingSteps && !hasRunningToolEvents;
  const isActive = isBusy && (hasThinkingSteps || hasRunningToolEvents);

  // Effort levels: prefer the catalog-driven levels the backend ships per model
  // (models.dev reasoning_options), falling back to the static per-model map.
  const effortConfig = useMemo(() => {
    if (!selectedModel) return null;
    const rawId = selectedModel.providerId === 'opencode-free' ? 'opencode' : selectedModel.providerId;
    const dynamicLevels = availableProviders?.find((p) => p.id === rawId)?.modelEffortLevels?.[selectedModel.modelName];
    return resolveReasoningEfforts(dynamicLevels, selectedModel.modelName);
  }, [selectedModel?.providerId, selectedModel?.modelName, availableProviders]);

  // Bash command awaiting Allow/Deny for THIS session (No Access mode). Shown on
  // the right of the pill; the reasoning/tool status stays put on the left.
  const pendingApproval =
    rawBashApproval && rawBashApproval.sessionId === sessionId ? rawBashApproval : null;

  let statusText = '';
  if (isActive) {
    const runningTool = [...toolEvents].reverse().find(e => e.status === 'running');
    if (runningTool) {
      statusText = getToolDisplayLabel(runningTool.tool);
    } else if (hasThinkingSteps) {
      const lastStep = thinkingSteps[thinkingSteps.length - 1];
      statusText = `Reasoning : ${lastStep.title || 'Thinking...'}`;
    }
  }

  // Live Assist takes over the provider arc + model menu while active. We
  // derive a "live" provider/icon that supersedes the workspace selectedModel.
  const liveAssist = useLiveAssistContextOptional();
  const liveActive = !!liveAssist?.isLive;
  const liveResolved = liveAssist?.resolvedProvider ?? null;
  const isEditingPersona = !!(liveAssist && liveAssist.isEditingPersona);

  // ── Dynamic Island state ──
  // Dragging the pill off its dock detaches it: island behavior fully off,
  // always expanded. OverlayRoot snaps the offset back to zero when the pill
  // is released near the dock, which re-enables the island.
  const isDetached = windowed && (pillOffset.x !== 0 || pillOffset.y !== 0);
  const [isInputFocused, setIsInputFocused] = useState(false);
  // Live Assist deliberately does NOT fold into the island (reverted, a
  // dedicated live surface is planned); only normal agent work compacts.
  const islandMode = useIslandState({
    enabled: windowed && !isDetached && !liveActive,
    isBusy,
    isHovered,
    isInputActive: isInputFocused || isTyping || inputText.length > 0,
    forceExpanded: !!pendingApproval || isEditingPersona,
  });
  const isCompact = islandMode === 'compact';

  // The open transition has a slight overshoot; once it settles, hand height
  // back to the fast 100ms transition so typing growth stays snappy.
  const [islandSettled, setIslandSettled] = useState(true);
  useEffect(() => {
    if (isCompact) { setIslandSettled(false); return; }
    const timer = setTimeout(() => setIslandSettled(true), EXPAND_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [isCompact]);

  // Seed the draft when the editor opens; focus the textarea so the user can
  // type immediately. On close we clear the draft AND reset boxHeight so the
  // pill snaps back to its compact form — otherwise the auto-resize effect's
  // "normal path" can't measure (textarea is unmounted in live mode) and the
  // pill stays enlarged.
  const editorOpenRef = useRef(false);
  useEffect(() => {
    if (isEditingPersona && !editorOpenRef.current) {
      editorOpenRef.current = true;
      setPersonaDraft(liveAssist?.currentPersona ?? '');
      // Focus after the DOM has rendered the textarea in the next frame.
      queueMicrotask(() => personaTextareaRef.current?.focus());
    } else if (!isEditingPersona && editorOpenRef.current) {
      editorOpenRef.current = false;
      setPersonaDraft('');
      setIsPersonaSaving(false);
      setBoxHeight(MIN_BOX_H);
    }
  }, [isEditingPersona, liveAssist?.currentPersona]);

  // Capture activity — true while a partial transcript or frame-ack is flowing.
  // Freezes the rotating copy and drives the pill halo.
  const liveCapturing = !!(liveAssist && liveAssist.isCapturing);
  const liveCaptureKind = liveAssist?.captureKind ?? null;

  // Rotating placeholder index for live-assist listening state. Ticks while
  // live is on and nothing is being captured. Resets when mode turns off so
  // the next session starts from phrase 0. Pauses during active capture so
  // the user sees a stable "Listening…" / "Looking at your screen…" instead
  // of copy cycling mid-sentence.
  const [liveRotationIndex, setLiveRotationIndex] = useState(0);
  useEffect(() => {
    if (!liveActive) {
      setLiveRotationIndex(0);
      return;
    }
    if (liveCapturing) return;
    const id = setInterval(() => {
      setLiveRotationIndex((i) => (i + 1) % LIVE_ROTATION.length);
    }, LIVE_ROTATION_INTERVAL_MS);
    return () => clearInterval(id);
  }, [liveActive, liveCapturing]);

  // True when the agent is actively looking at the screen. Three triggers:
  //   1. Live frame capture is pulsing (frame-ack within debounce window)
  //   2. State is 'thinking' AND the in-flight reply is vision-backed
  //   3. The last agent reply is still streaming AND uses vision — keeps the
  //      watch icon visible for the full reply duration, not just the
  //      sub-second 'thinking' phase
  const liveSeeingScreen = (() => {
    if (!liveActive || !liveAssist) return false;
    if (liveCapturing && liveCaptureKind === 'frame') return true;
    const last = liveAssist.liveMessages[liveAssist.liveMessages.length - 1];
    const lastUsesVision = !!(last?.messageId && liveAssist.visionMessageIds.has(last.messageId));
    if (liveAssist.state === 'thinking' && lastUsesVision) return true;
    if (last?.role === 'agent' && last.isStreaming && lastUsesVision) return true;
    return false;
  })();

  // Live-mode status copy shown in the input pill. Capture-active wins over
  // state-based messaging so the "I hear you / I see you" signal is
  // uninterrupted while the user speaks or the agent looks at the screen.
  const liveStatusText = (() => {
    if (!liveActive || !liveAssist) return '';
    if (liveAssist.audioPaused) return 'Muted. Press Cmd/Ctrl+M to resume';
    // Live hypothesis of what the user is saying beats every generic status:
    // seeing your own words appear mid-sentence IS the "I hear you" signal.
    if (liveAssist.interimText && liveCapturing) {
      const tail = liveAssist.interimText.slice(-INTERIM_TAIL_CHARS);
      return tail.length < liveAssist.interimText.length ? `…${tail}` : tail;
    }
    if (liveSeeingScreen) return 'Looking at your screen…';
    if (liveCapturing) return 'Listening…';
    if (liveAssist.state === 'reconnecting') return 'Reconnecting…';
    if (liveAssist.state === 'connecting') return 'Connecting…';
    if (liveAssist.state === 'thinking') return 'Got it. Thinking…';
    return LIVE_ROTATION[liveRotationIndex];
  })();
  const liveDotMuted = !!(liveAssist && liveAssist.audioPaused);
  const liveDotThinking = !!(liveAssist && liveAssist.state === 'thinking');
  // Hide the status dot whenever the halo or the watch icon is carrying the
  // signal — two indicators for the same thing is noise.
  const liveHideDot = liveCapturing || liveSeeingScreen;

  // The arc + provider icon switch to whatever live-assist resolved to.
  const effectiveProviderId: string | undefined = liveActive && liveResolved
    ? liveResolved.providerId
    : selectedModel?.providerId;
  const effectiveProviderData = effectiveProviderId
    ? MODEL_PROVIDERS.find(p => p.id === effectiveProviderId)
    : undefined;
  // Dim the icon when the provider was auto-resolved (not user-picked) in live mode.
  const liveDim = liveActive && liveResolved ? liveResolved.source !== 'user-pref' : false;

  // Build the curated live-assist menu data on demand. Only used when liveActive.
  // Filtered by availableProviderIds so a user without (say) an xAI key can't
  // pick Grok — the backend resolver would silently fall back to the cheapest
  // provider-with-key, which looks like a bug from the UI side.
  const liveCustomProviders: ModelProvider[] | undefined = useMemo(() => {
    if (!liveActive) return undefined;
    // Only real API-key providers — Live Assist dispatches direct HTTP with the key,
    // so subscriptions (OAuth, no usable key here) are excluded. A sub carries
    // hasKey=true too, hence the explicit !hasSubscription guard (mirrors the chat menu).
    const keyedSet = new Set(availableProviders?.filter((p) => p.hasKey && !p.hasSubscription).map((p) => p.id) ?? []);
    // The keyed cloud providers (Google/OpenAI/xAI/Anthropic/OpenRouter), static lists.
    // opencode is excluded here — it's keyless + dynamic, built from the live catalog below.
    const keyedGroups = (Object.keys(LIVE_ASSIST_AVAILABLE_MODELS) as LiveAssistProviderId[])
      .filter((id) => id !== 'opencode' && keyedSet.has(id))
      .map((id) => {
        const base = MODEL_PROVIDERS.find((p) => p.id === id);
        if (!base) return null;
        return {
          ...base,
          name: LIVE_PROVIDER_NAMES[id],
          models: [...LIVE_ASSIST_AVAILABLE_MODELS[id]],
        } as ModelProvider;
      })
      .filter((p): p is ModelProvider => p !== null);

    // opencode Free/Zen/Go — vision-only, built from the live catalog. Live assist
    // attaches screen frames, so only models with `capabilities.vision` are listed.
    // Free is keyless (always shown); Zen/Go appear only when the account key is saved.
    const visionOf = (models: string[] | undefined, caps: Record<string, { vision?: boolean }> | undefined) =>
      (models ?? []).filter((m) => caps?.[m]?.vision === true);
    const opencodeGroups: ModelProvider[] = [];
    const zen = availableProviders?.find((p) => p.id === 'opencode');
    const go = availableProviders?.find((p) => p.id === 'opencode-go');
    if (zen) {
      const free = zen.freeModels ?? [];
      const freeVision = visionOf(free, zen.modelCapabilities);
      if (freeVision.length) {
        opencodeGroups.push({ id: 'opencode-free', name: 'opencode (Free)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: freeVision, capabilities: zen.modelCapabilities });
      }
      if (zen.hasKey) {
        const paidVision = visionOf((zen.models ?? []).filter((m) => !free.includes(m)), zen.modelCapabilities);
        if (paidVision.length) {
          opencodeGroups.push({ id: 'opencode', name: 'opencode (Zen)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: paidVision, capabilities: zen.modelCapabilities });
        }
      }
    }
    if (go?.hasKey) {
      const goVision = visionOf(go.models, go.modelCapabilities);
      if (goVision.length) {
        opencodeGroups.push({ id: 'opencode-go', name: 'opencode (Go)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: goVision, capabilities: go.modelCapabilities });
      }
    }

    return [...keyedGroups, ...opencodeGroups];
  }, [liveActive, availableProviders]);

  const liveSelectedModel = liveActive && liveResolved
    ? {
        // The resolver always reports `opencode`, but the menu splits it into
        // Free/Zen/Go display groups — point the highlight at the group that
        // actually lists the resolved model so it shows as selected.
        providerId: liveResolved.providerId === 'opencode'
          ? (liveCustomProviders?.find((g) => g.id.startsWith('opencode') && g.models?.includes(liveResolved.modelId))?.id ?? liveResolved.providerId)
          : liveResolved.providerId,
        modelName: liveResolved.modelId,
      }
    : null;


  // Sync reasoning effort: reset to model default on model change, validate on init.
  useEffect(() => {
    if (!effortConfig) return;
    const stored = getUserStorage('workspace_reasoning_effort') as ReasoningEffort | null;
    // If stored value is valid for this model, use it; otherwise default to the lowest level.
    if (stored && effortConfig.levels.includes(stored)) {
      setReasoningEffortRaw(stored);
    } else {
      const lowest = effortConfig.levels[0];
      setReasoningEffortRaw(lowest);
      setUserStorage('workspace_reasoning_effort', lowest);
    }
  }, [selectedModel?.modelName]);  

  const handleEffortChange = useCallback((effort: ReasoningEffort) => {
    setReasoningEffortRaw(effort);
    setUserStorage('workspace_reasoning_effort', effort);
  }, []);

  // Cloud (API-key) rows, subscription "(sub)" rows, opencode groups, and local
  // endpoints — built with the same shared helper as the main chat so the overlay
  // shows every selectable provider (subs + opencode used to be missing here).
  const { cloudProviderIds: availableProviderIds, cloudProviders, dynamicProviders: dynamicProvidersRaw } = useMemo(
    () => buildModelMenuProviders(availableProviders, runtime),
    [availableProviders, runtime],
  );
  // Featured cloud providers (catalog-enriched) render alongside the dynamic ones.
  const localProviders = useMemo(
    () => [...cloudProviders, ...dynamicProvidersRaw],
    [cloudProviders, dynamicProvidersRaw],
  );

  // Local (Ollama/etc.) models only have the capabilities Ollama reports, so
  // overlay features that need a capability the model lacks are disabled.
  // Cloud models keep their existing behavior (treated as fully capable here).
  // opencode Free renders as its own menu group but is the raw `opencode` provider.
  const activeProvider = useMemo(() => {
    const rawId = selectedModel?.providerId === 'opencode-free' ? 'opencode' : selectedModel?.providerId;
    return availableProviders?.find(p => p.id === rawId);
  }, [availableProviders, selectedModel?.providerId]);
  const isLocalModel = !!activeProvider?.isLocal;
  // Per-model caps the backend ships for dynamic providers (local Ollama, opencode,
  // Copilot). Vision uses these when present, else the static map — so screen
  // viewing is gated on a model that can actually read frames. tools/reasoning stay
  // permissive for cloud models (only local detection narrows them).
  const detectedCaps = activeProvider?.modelCapabilities?.[selectedModel?.modelName ?? ''];
  const localCaps = isLocalModel ? detectedCaps : undefined;
  const modelHasVision = modelSupportsVision(selectedModel?.modelName ?? '', detectedCaps);
  const modelHasTools = !isLocalModel || !!localCaps?.tools;
  const modelHasReasoning = !isLocalModel || !!localCaps?.thinking;


  const handleClosePlusMenu = useCallback(() => setIsPlusMenuOpen(false), []);
  const handleUploadClick = useCallback(() => fileInputRef.current?.click(), []);
  const handleCloseModelMenu = useCallback(() => setIsModelMenuOpen(false), []);
  const handleCloseEffortMenu = useCallback(() => setIsEffortMenuOpen(false), []);
  const handleCloseFileMenu = useCallback(() => setIsFileMenuOpen(false), []);

  // Voice-on typed sends go to the live WS, so the typed lane's busy state
  // doesn't gate them.
  const canSend = inputText.trim().length > 0 && (liveActive || !isBusy);

  // --- Auto-focus textarea on mount and when agent finishes ---
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const wasAgentWorkingRef = useRef(false);
  useEffect(() => {
    if (wasAgentWorkingRef.current && !isAgentWorking) {
      textareaRef.current?.focus();
    }
    wasAgentWorkingRef.current = isAgentWorking;
  }, [isAgentWorking]);

  // --- Auto-resize textarea ---
  useEffect(() => {
    // Persona mode: mirror the normal-input trick — set the textarea's
    // height to 'auto' to force it to its content height, read scrollHeight,
    // then write the clamped value back as an explicit inline height. This
    // avoids the flex-1 trap where the textarea's stretched height masks
    // the real content size. Pill height is derived from the textarea
    // height + a fixed chrome budget (header + footer + paddings).
    if (isEditingPersona) {
      const pta = personaTextareaRef.current;
      if (!pta) return;
      pta.style.height = 'auto';
      const contentH = pta.scrollHeight;
      const CHROME = 80;
      const textareaH = Math.max(
        PERSONA_TEXTAREA_MIN_H,
        Math.min(contentH, PERSONA_MAX_BOX_H - CHROME),
      );
      pta.style.height = `${textareaH}px`;
      setBoxHeight(textareaH + CHROME);
      return;
    }

    const textarea = textareaRef.current;
    if (!textarea) return;

    // Temporarily collapse to measure true content height
    // (items-stretch makes scrollHeight report container height otherwise)
    const prevHeight = textarea.style.height;
    const prevAlignSelf = textarea.style.alignSelf;
    textarea.style.height = 'auto';
    textarea.style.alignSelf = 'start';
    const scrollH = textarea.scrollHeight;
    textarea.style.height = prevHeight;
    textarea.style.alignSelf = prevAlignSelf;

    const needed = Math.max(MIN_BOX_H, Math.min(scrollH + 20, MAX_BOX_H));
    setBoxHeight(needed);
  }, [inputText, personaDraft, isEditingPersona]);

  // Persona editor handlers. Save trims + sends to the hook; Cancel discards.
  // Enter inserts a newline by default (no interception) per spec.
  const handlePersonaCancel = useCallback(() => {
    liveAssist?.cancelEditingPersona();
  }, [liveAssist]);

  const handlePersonaSave = useCallback(async () => {
    if (!liveAssist || isPersonaSaving) return;
    setIsPersonaSaving(true);
    try {
      await liveAssist.savePersona(personaDraft);
    } finally {
      setIsPersonaSaving(false);
    }
  }, [liveAssist, personaDraft, isPersonaSaving]);

  const handlePersonaKeyDown = useCallback((e: React.KeyboardEvent) => {
    // Esc closes the editor without saving — matches the spec.
    if (e.key === 'Escape') {
      e.preventDefault();
      handlePersonaCancel();
    }
    // Enter intentionally NOT intercepted: default behavior inserts a newline.
  }, [handlePersonaCancel]);

  const handlePersonaChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value;
    // Hard-cap in the UI as a belt-and-braces measure — the backend
    // enforces the real 3000-char limit. Slice (not reject) so paste of a
    // long block still populates up to the cap.
    if (next.length > PERSONA_MAX_CHARS) {
      setPersonaDraft(next.slice(0, PERSONA_MAX_CHARS));
    } else {
      setPersonaDraft(next);
    }
  }, []);

  const handleSend = useCallback(async () => {
    if (!canSend) return;

    // Live Assist mode: typed text goes to the live-assist WS as a typed
    // message, NOT through the normal-agent chat pipeline. This keeps the two
    // modes cleanly separated.
    if (liveActive && liveAssist) {
      const text = inputText.trim();
      if (!text) return;
      liveAssist.sendTypedMessage(text);
      setInputText('');
      return;
    }

    // Screen viewing attaches a frame the model must be able to read — block the
    // send on a non-vision model; the warning above the pill tells the user why.
    if (isScreenViewing && !modelHasVision) return;

    const images: ChatImage[] = selectedFiles
      .filter(att => att.uploadedId && !att.uploading && !att.error)
      .map(att => ({ id: att.uploadedId!, name: att.file?.name || att.name || att.id }));

    const attachments = selectedFiles.filter(att => att.uploadedId && !att.uploading && !att.error);

    if (isScreenViewing) {
      try {
        // Prefer latest frame from continuous stream; fall back to one-shot capture
        const dataUrl = latestFrameRef.current || await window.electronAPI?.captureScreen?.();
        if (dataUrl && dataUrl.startsWith('data:image')) {
          const base64 = dataUrl.split(',')[1];
          const byteString = atob(base64);
          const bytes = new Uint8Array(byteString.length);
          for (let i = 0; i < byteString.length; i++) {
            bytes[i] = byteString.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: 'image/jpeg' });
          if (blob.size > 0) {
            const file = new File([blob], `screen-${Date.now()}.jpg`, { type: 'image/jpeg' });
            const currentSessionId = sessionId || crypto.randomUUID();
            const uploadResult = await uploadImage(file, currentSessionId);
            if (uploadResult?.id) {
              images.push({ id: uploadResult.id, name: file.name });
            }
          }
        }
      } catch (err) {
        console.error('[ScreenView] Capture failed:', err);
      }
    }

    setIsSending(true);
    sendBaselineLenRef.current = messagesLenRef.current;
    sendMessage(
      inputText,
      images.length > 0 ? images : undefined,
      attachments.length > 0 ? attachments : undefined,
      selectedMcpIds.length > 0 ? selectedMcpIds : undefined,
      effortConfig ? reasoningEffort : undefined
    );
    setInputText('');
    setSelectedFiles([]);
    setIsTypingState(false);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    setBoxHeight(MIN_BOX_H);
    textareaRef.current?.focus();
  }, [canSend, inputText, selectedFiles, sendMessage, isScreenViewing, modelHasVision, sessionId, latestFrameRef]);

  const handleStop = () => {
    cancelGeneration();
    setIsSending(false);
  };

  // Mic = voice on/off, right on the pill — the live engine is a capability
  // of the one surface, not a separate mode. Start keeps the old settings-bar
  // preflight: blocked on a local model (the voice pipeline is cloud-only),
  // and a start attempt with no Deepgram key re-surfaces the key error.
  const micDisabled = !liveAssist || (!liveActive && isLocalModel);
  const handleMicToggle = useCallback(async () => {
    if (!liveAssist) return;
    if (!liveAssist.isLive && isLocalModel) return;
    if (!liveAssist.isLive && liveAssist.noKey) {
      await liveAssist.start(); // surfaces the missing-key error toast
      return;
    }
    try {
      await liveAssist.toggle();
    } catch (err) {
      console.warn('[OverlayInputBox] voice toggle failed', err);
    }
  }, [liveAssist, isLocalModel]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (liveActive || !isAgentWorking) handleSend();
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    if (fileInputRef.current) fileInputRef.current.value = '';

    for (const file of files) {
      const attachmentId = Math.random().toString(36).substring(7);
      setSelectedFiles(prev => [...prev, { id: attachmentId, file, uploading: true }]);

      try {
        const result = await uploadImage(file, sessionId || undefined);
        setSelectedFiles(prev => prev.map(att =>
          att.id === attachmentId ? { ...att, uploading: false, uploadedId: result.id } : att
        ));
      } catch {
        setSelectedFiles(prev => prev.map(att =>
          att.id === attachmentId ? { ...att, uploading: false, error: 'Upload failed' } : att
        ));
      }
    }
  };

  const removeFile = (id: string) => {
    setSelectedFiles(prev => {
      const updated = prev.filter(f => f.id !== id);
      if (updated.length === 0) setIsFileMenuOpen(false);
      return updated;
    });
  };

  // Clear the local isSending "bridge" once the backend takes over (isAgentWorking
  // flips true) — OR, as a fallback, once the agent's reply has finalized. The
  // fallback matters in the overlay: isAgentWorking is gated on the store's active
  // session matching the streaming session, and that match can be missed for a
  // whole turn, so isAgentWorking may never flip true. Without the fallback,
  // isSending sticks true and the arc + Stop button never clear after the agent is
  // done. `grew` guards against reacting to the previous turn's leftover message.
  useEffect(() => {
    if (!isSending) return;
    if (isAgentWorking) { setIsSending(false); return; }
    const last = messages[messages.length - 1];
    const grew = messages.length > sendBaselineLenRef.current;
    if (grew && last && last.role === 'agent' && !last.isStreaming) {
      setIsSending(false);
    }
  }, [isAgentWorking, messages, isSending]);

  // The eye is one control for "screen on/off" in both lanes: while voice is
  // on it pauses/resumes the live 1fps capture loop; otherwise it drives the
  // typed lane's screen-viewing stream.
  const handleToggleScreenViewing = useCallback(() => {
    if (liveActive && liveAssist) {
      liveAssist.toggleScreenWatch();
      return;
    }
    setIsScreenViewing(prev => {
      const next = !prev;
      if (next) startStream();
      else stopStream();
      return next;
    });
  }, [liveActive, liveAssist, startStream, stopStream]);

  // Show the revolving arc whenever the pill is actively doing work:
  //   - Normal agent: sending / waiting for first token / streaming a reply
  //   - Live Assist: audio or a screen frame is currently being captured
  // The arc uses the effective provider's brand colors, so in Live Assist
  // mode it reflects whichever LLM the live resolver picked.
  const showArc = isSending || isWaiting || isActive || (liveActive && liveCapturing);

  // One-line copy for the compact island: live status, tool/reasoning chip,
  // or the tail of the streaming answer, in that order.
  const lastMessage = messages[messages.length - 1];
  const streamingBody = lastMessage?.role === 'agent' && lastMessage.isStreaming
    ? lastMessage.content.trim()
    : '';
  const streamingTail = streamingBody.length > COMPACT_TAIL_CHARS
    ? `…${streamingBody.slice(-COMPACT_TAIL_CHARS)}`
    : streamingBody;
  const compactStatusText = liveActive
    ? liveStatusText
    : (statusText || streamingTail || (isBusy ? 'Working' : 'Ready'));

  const plusIcon = PlusWhite;

  // Compute top position: if in bottom half, the box grows upward (anchor bottom edge)
  // if in top half, grows downward (anchor top edge, normal flow)
  const containerStyle: React.CSSProperties = windowed
    ? {
        // In flow inside the content-sized control window. Dragging translates
        // the pill within the window (its own offset) rather than moving the OS
        // window, so the chat box stays put while the pill moves.
        position: 'relative',
        zIndex: (isPlusMenuOpen || isModelMenuOpen || isFileMenuOpen) ? 10001 : 9999,
        // Container width follows the island morph so the interactive hover
        // region stays tight to the visible capsule (no dead click zone).
        width: isCompact ? COMPACT_WIDTH_PX : PILL_WIDTH_PX,
        // Compact rides up into the menu-bar/notch row (compactRisePx from
        // OverlayRoot); drag offsets win when the pill is detached.
        transform: (pillOffset.x || pillOffset.y)
          ? `translate(${pillOffset.x}px, ${pillOffset.y}px)`
          : (isCompact && compactRisePx > 0 ? `translateY(-${compactRisePx}px)` : undefined),
      }
    : {
        position: 'fixed',
        left: position.x,
        zIndex: (isPlusMenuOpen || isModelMenuOpen || isFileMenuOpen) ? 10001 : 9999,
        width: PILL_WIDTH_PX,
      };

  if (!windowed) {
    if (isTopHalf) {
      // Anchor to top edge, grow downward
      containerStyle.top = position.y;
    } else {
      // Anchor to bottom edge, grow upward
      // position.y is the "top" from drag. Pin the bottom of the MIN_BOX_H pill.
      // When box grows taller, it should grow upward.
      containerStyle.top = position.y - (boxHeight - MIN_BOX_H);
    }
  }

  return (
    <div
      ref={windowed ? registerDragEl : elementRef}
      onMouseDown={windowed ? onBoxDragStart : onMouseDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => { if (!dialogOpenRef.current) setIsHovered(false); }}
      // Marked interactive so OverlayRoot's content-size pass measures this
      // pill's POST-transform rect and grows the window to include its offset.
      data-overlay-interactive
      // Anchor for overlay panels (search modal) so they open aligned to the pill.
      data-overlay-pill
      style={containerStyle}
      className={`flex flex-col items-center cursor-grab active:cursor-grabbing overlay-island-outer ${isCompact ? 'overlay-island-outer-compact' : ''}`}
    >
      {/* Avatar buddy — absolutely positioned above the pill, out of flow so
          the pill can be dragged (or initially render) flush to the viewport
          top; avatar simply clips above the screen when there's no room. */}
      {selectedAvatar && (
        <div
          className="absolute bottom-full left-0 w-full px-6 pointer-events-none"
          style={{ opacity: isCompact ? 0 : 1, transition: 'opacity 160ms ease' }}
        >
          <AvatarBuddy avatarName={selectedAvatar} state={avatarState} />
        </div>
      )}

      {/* File attachment indicator (above pill) */}
      {selectedFiles.length > 0 && isIdle && (
        <div ref={fileIndicatorRef} className="flex items-center gap-1.5 px-3 mb-1 self-start group">
          <img src={EnterIcon} alt="" className="w-3.5 h-3.5" style={{ filter: 'brightness(0) saturate(100%) invert(55%)' }} />

          {selectedFiles.length === 1 ? (
            /* Single file: show name + X on hover */
            <>
              <span className="text-xs font-family-satoshi" style={{ color: '#808080' }}>
                1 file attached
              </span>
              <button
                onClick={() => removeFile(selectedFiles[0].id)}
                className="w-4 h-4 flex items-center justify-center rounded-full cursor-pointer
                  opacity-0 group-hover:opacity-70 hover:opacity-100! transition-opacity"
              >
                <img src={PlusWhite} alt="Remove" className="w-2.5 h-2.5 rotate-45" />
              </button>
            </>
          ) : (
            /* Multiple files: clickable to open file menu */
            <button
              onClick={() => setIsFileMenuOpen(!isFileMenuOpen)}
              className="text-xs font-family-satoshi cursor-pointer hover:underline transition-colors"
              style={{ color: '#808080' }}
            >
              {selectedFiles.length} files attached
            </button>
          )}
        </div>
      )}

      {/* Vision-mode guard: screen viewing is on but the model can't read frames.
          Send is blocked until the user picks a vision model (or stops viewing). */}
      {isScreenViewing && !modelHasVision && !isCompact && (
        <div className="flex items-center gap-1.5 px-3 mb-1 self-start">
          <img src={OpenEyeWhite} alt="" className="w-3.5 h-3.5" style={{ filter: 'brightness(0) saturate(100%) invert(60%) sepia(60%) saturate(1200%) hue-rotate(355deg)' }} />
          <span className="text-xs font-family-satoshi" style={{ color: '#f59e0b' }}>
            Switch to a vision model to use screen viewing
          </span>
        </div>
      )}

      {/* Input pill wrapper */}
      <div className="relative z-10 w-full">
        {/* Revolving arc track — fires during normal-agent work AND Live
            Assist audio/frame capture. Normal mode uses provider brand
            colors; Live Assist uses its own fixed palette so the visual
            identity doesn't flip between sessions. */}
        {showArc && !isCompact && (() => {
          const useLiveArc = liveActive && liveCapturing;
          return (
            <div
              className={`absolute inset-[-1.5px] rounded-[27.5px] overlay-arc-track ${!useLiveArc && effectiveProviderId === 'google' ? 'google' : ''}`}
              style={{ background: useLiveArc ? LIVE_ASSIST_ARC_BACKGROUND : getArcBackground(effectiveProviderId) }}
            />
          );
        })()}

        <div
          style={{ height: isCompact ? COMPACT_HEIGHT_PX : ((isIdle || isEditingPersona) ? boxHeight : MIN_BOX_H) }}
          className={`
            relative z-10 w-full flex flex-col overflow-hidden
            overlay-frost overlay-island border
            ${isCompact
              ? 'border-transparent overlay-island-compact'
              : `border-white/15 ${islandSettled ? 'overlay-island-settled' : 'overlay-island-opening'}`}
          `}
        >
          {/* Compact island row, crossfades in while the wrapper morphs. */}
          <div className="overlay-island-compact-row" aria-hidden={!isCompact}>
            {showArc ? (
              <span
                className={`overlay-arc-track rounded-full shrink-0 ${!liveActive && effectiveProviderId === 'google' ? 'google' : ''}`}
                style={{
                  width: 16,
                  height: 16,
                  background: liveActive ? LIVE_ASSIST_ARC_BACKGROUND : getArcBackground(effectiveProviderId),
                }}
              />
            ) : (
              <span
                className="rounded-full shrink-0"
                style={{
                  width: 8,
                  height: 8,
                  backgroundColor: liveActive ? LIVE_ASSIST_DOT_COLOR : getProviderDotColor(effectiveProviderId),
                }}
              />
            )}
            <span className={`flex-1 min-w-0 truncate text-xs font-family-satoshi text-white/80 ${showArc ? 'animate-text-shimmer' : ''}`}>
              {compactStatusText}
            </span>
          </div>

          {/* Full pill body, width pinned so the shrinking wrapper clips it
              instead of rewrapping its content mid-morph. */}
          <div className="overlay-island-body flex flex-col flex-1 min-h-0" style={{ width: EXPANDED_BODY_WIDTH_PX }}>
          {isEditingPersona ? (
            // Persona editor: column layout — header · textarea · footer.
            // The textarea drives the pill's height (scrollHeight → inline
            // height in the effect), so typing grows the box line-by-line
            // exactly like the normal input pill. Internal scroll kicks in
            // once we hit PERSONA_MAX_BOX_H.
            <div className="flex flex-col w-full px-3 pt-2 pb-2 gap-1.5">
              <div className="flex items-center justify-between text-[10px] font-family-satoshi text-white/50 shrink-0">
                <span>Editing persona · Esc to cancel</span>
                <span
                  style={{
                    color: personaDraft.length >= PERSONA_WARN_CHARS ? '#f87171' : undefined,
                  }}
                >
                  {personaDraft.length} / {PERSONA_MAX_CHARS}
                </span>
              </div>
              <textarea
                ref={personaTextareaRef}
                placeholder="Describe how the assistant should talk, what to focus on, what to avoid…"
                value={personaDraft}
                onChange={handlePersonaChange}
                onKeyDown={handlePersonaKeyDown}
                maxLength={PERSONA_MAX_CHARS}
                rows={1}
                className="
                  w-full bg-transparent resize-none outline-none
                  text-sm font-family-satoshi
                  placeholder-white/40
                  text-white
                  no-scrollbar
                "
                style={{
                  lineHeight: '20px',
                  overflowY: boxHeight >= PERSONA_MAX_BOX_H ? 'auto' : 'hidden',
                }}
              />
              <div className="flex items-center justify-end gap-1.5 shrink-0">
                <button
                  onClick={handlePersonaCancel}
                  disabled={isPersonaSaving}
                  className={`
                    px-3 py-1.5 rounded-lg
                    text-xs font-family-satoshi text-white
                    bg-white/10 hover:bg-white/15 transition-colors
                    ${isPersonaSaving ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                  `}
                  title="Discard changes"
                >
                  Cancel
                </button>
                <button
                  onClick={handlePersonaSave}
                  disabled={isPersonaSaving}
                  className={`
                    px-3 py-1.5 rounded-lg
                    text-xs font-family-satoshi text-white
                    bg-white/20 hover:bg-white/25 transition-colors
                    ${isPersonaSaving ? 'opacity-60 cursor-wait' : 'cursor-pointer'}
                  `}
                  title="Save persona (empty saves erase)"
                >
                  {isPersonaSaving ? <span className="shimmer-on-dark">Saving</span> : 'Save'}
                </button>
              </div>
            </div>
          ) : (
          // Input row
          <div className="flex items-stretch gap-2 px-2 py-2 flex-1 min-h-0">
            {/* Unified capsule: [+ | MCP icon (hover→X)].
                Stays visible in idle AND waiting-for-first-token states.
                Only hidden once a real tool-call or reasoning step arrives —
                at which point the status chip takes over its space.
                Hidden entirely in Live Assist — file upload and MCP are not
                applicable while listening, and the space is reclaimed for
                the red pulsing dot + status text. */}
            {!isActive && !liveActive && (() => {
              const mcpCount = selectedMcpIds.length;
              const MAX_VISIBLE_STACK = 3;
              const visibleMcpIds = selectedMcpIds.slice(-MAX_VISIBLE_STACK);
              const hiddenMcpCount = Math.max(0, mcpCount - MAX_VISIBLE_STACK);
              // Width grows with the number of stacked icons; overlap keeps it sub-linear.
              const stackWidthPx = mcpCount === 0
                ? 0
                : 8 + visibleMcpIds.length * 14 + (hiddenMcpCount > 0 ? 16 : 0);

              return (
                <div
                  className="flex items-center h-8 rounded-full bg-white/10 shrink-0 self-start overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]"
                  style={{ width: 32 + (mcpCount > 0 ? stackWidthPx + 2 : 0) }}
                >
                  {/* Plus button */}
                  <button
                    ref={plusBtnRef}
                    onClick={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                    className="w-8 h-8 flex items-center justify-center cursor-pointer hover:bg-white/10 transition-colors shrink-0"
                  >
                    <img
                      src={plusIcon}
                      alt="Plus"
                      className={`w-4 h-4 transition-transform duration-200 ${isPlusMenuOpen ? 'rotate-45' : ''}`}
                    />
                  </button>

                  {/* Divider + stacked MCP icons — clicking opens the menu to manage selection */}
                  {mcpCount > 0 && (
                    <>
                      <div className="w-[0.5px] h-4 bg-white/30 shrink-0" />

                      <button
                        onClick={() => setIsPlusMenuOpen(true)}
                        title={mcpCount === 1
                          ? `${selectedMcpIds[0]}: click to manage`
                          : `${mcpCount} MCPs selected: click to manage`}
                        className="h-8 flex items-center px-2 cursor-pointer hover:bg-white/10 transition-colors shrink-0"
                      >
                        <div className="flex items-center">
                          {visibleMcpIds.map((mcpId, idx) => {
                            const cfg = MCP_ICONS[mcpId];
                            const icon = cfg ? cfg.dark : PlusWhite;
                            const isLastIcon = idx === visibleMcpIds.length - 1;
                            // Crescent bite when another icon — or the "+N" badge — sits in front.
                            const overlappedByNext = !isLastIcon || hiddenMcpCount > 0;
                            const nextMarginLeft = isLastIcon ? -6 : -8;
                            const mask = overlappedByNext ? crescentMask(18, nextMarginLeft) : undefined;
                            return (
                              <span
                                key={mcpId}
                                className="relative flex items-center justify-center rounded-full"
                                style={{
                                  marginLeft: idx === 0 ? 0 : -8,
                                  width: 18,
                                  height: 18,
                                  backgroundColor: cfg?.bg ?? 'rgba(255,255,255,0.12)',
                                  zIndex: idx,
                                  ...(mask ? { maskImage: mask, WebkitMaskImage: mask } : {}),
                                }}
                              >
                                <img src={icon} alt={mcpId} className="w-3 h-3" />
                              </span>
                            );
                          })}
                          {hiddenMcpCount > 0 && (
                            <span
                              className="flex items-center justify-center text-[9px] font-semibold rounded-full bg-white/15 text-white"
                              style={{
                                marginLeft: -6,
                                width: 18,
                                height: 18,
                                zIndex: visibleMcpIds.length,
                              }}
                            >
                              +{hiddenMcpCount}
                            </span>
                          )}
                        </div>
                      </button>
                    </>
                  )}
                </div>
              );
            })()}

            {/* Textarea / Status text. Voice is a capability, not a mode: the
                textarea stays typeable while the mic is live — a leading
                dot/watch icon plus the placeholder carry the "I hear you"
                status, and typed text still sends (routed to the voice
                session). */}
            {folderStatus ? (
              <FadeClip as="div" className="flex-1 text-xs font-family-satoshi text-white/70 px-1 leading-7">
                <span className="shimmer-muted">{folderStatus}</span>
              </FadeClip>
            ) : isIdle ? (
              <>
                {liveActive && (
                  liveSeeingScreen ? (
                    <img
                      src={WatchIcon}
                      alt=""
                      aria-hidden
                      className="w-5 h-5 shrink-0 self-start mt-1 opacity-90"
                    />
                  ) : (
                    !liveHideDot && (
                      <span
                        className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 self-start mt-3 ${
                          liveDotMuted
                            ? 'bg-white/40'
                            : liveDotThinking
                              ? 'bg-blue-400 animate-pulse'
                              : 'bg-red-500 animate-pulse'
                        }`}
                      />
                    )
                  )
                )}
              <textarea
                ref={textareaRef}
                placeholder={liveActive ? liveStatusText : 'Ask anything'}
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value);
                  if (!isAgentWorking) {
                    setIsTypingState(true);
                    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                    typingTimeoutRef.current = setTimeout(() => setIsTypingState(false), 800);
                  }
                }}
                onKeyDown={handleKeyDown}
                onFocus={() => setIsInputFocused(true)}
                onBlur={() => setIsInputFocused(false)}
                rows={1}
                className="
                  flex-1 bg-transparent resize-none outline-none
                  text-sm font-family-satoshi
                  placeholder-white/40
                  text-white
                  no-scrollbar
                "
                style={{
                  lineHeight: '28px',
                  overflowY: boxHeight >= MAX_BOX_H ? 'auto' : 'hidden',
                }}
              />
              </>
            ) : isWaiting ? (
              <div className="flex-1 h-7" />
            ) : (
              // Normal-agent status ("Using Tool : X" / "Reasoning : Y").
              // Shimmer it the same way desktop ThinkingProcess/InlineSteps
              // shimmer — it's the overlay equivalent of the same "actively
              // producing" signal.
              <FadeClip as="div" className="flex-1 text-xs font-family-satoshi text-white/70 px-1 leading-7">
                <span className={statusText ? 'animate-text-shimmer' : ''}>
                  {statusText}
                </span>
              </FadeClip>
            )}

            {/* Bash approval — status stays on the left; Allow/Deny appear on the
                right of the pill only while a command is pending (app button
                convention: light primary + outline secondary on the dark glass). */}
            {pendingApproval && (
              <div className="flex items-center gap-1.5 shrink-0 self-start mt-1.5" title={pendingApproval.command}>
                <button
                  onClick={() => respondBashApproval(pendingApproval.approvalId, 'deny')}
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold font-family-satoshi cursor-pointer transition-colors border border-white/25 text-white/80 hover:bg-white/10"
                >
                  Deny
                </button>
                <button
                  onClick={() => respondBashApproval(pendingApproval.approvalId, 'allow')}
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold font-family-satoshi cursor-pointer transition-opacity hover:opacity-90 bg-[#faf9f5] text-[#141414]"
                >
                  Allow
                </button>
              </div>
            )}

            {/* Bash access mode selector (idle only) — just a shield, red for
                No Access / green for Full Access (no text label in the overlay). */}
            {isIdle && !liveActive && (
              <button
                ref={bashBtnRef}
                onClick={() => setIsBashMenuOpen(!isBashMenuOpen)}
                className="w-7 h-7 flex items-center justify-center cursor-pointer shrink-0 mt-0.5 self-start rounded-full hover:bg-white/10 transition-colors"
                title={bashMode === 'full_access' ? 'Bash: Full Access' : 'Bash: No Access (asks before each command)'}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`w-4 h-4 shrink-0 ${bashMode === 'full_access' ? 'text-green-400' : 'text-red-400'}`}>
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
              </button>
            )}

            {/* Reasoning effort icon — hidden in Live Assist (reasoning depth
                isn't user-controllable for the live pipeline). */}
            {isIdle && !liveActive && effortConfig && modelHasReasoning && (
              <button
                ref={effortBtnRef}
                onClick={() => setIsEffortMenuOpen(!isEffortMenuOpen)}
                className="w-7 h-7 flex items-center justify-center rounded-full cursor-pointer shrink-0 mt-0.5 self-start
                  hover:bg-white/15 transition-colors"
                title={`Reasoning: ${REASONING_EFFORT_LABELS[reasoningEffort]}`}
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 508.675 508.675" className="w-4 h-4 shrink-0 transition-opacity duration-200" fill="#ec4899" style={{ opacity: getEffortOpacity(reasoningEffort) }}>
                  <path d="m476.33 166.83c-15.447-21.298-45.169-49.85-60.004-62.549-82.334-66.862-174.068-69.959-269.878-25.452-51.92 8.307-88.371 34.517-108.41 77.952-44.501 51.517-53.483 104.823-7.967 157.266 22.655 40.711 60.4 47.48 103.857 28.254 17.786 32.721 50.421 50.922 106.622 38.699 14.118 17.883 39.704 20.286 55.381 20.498l47.589 52.79c3.034 3.366 7.353 5.287 11.884 5.287h33.519c10.321 0 17.968-9.654 15.562-19.721l-4.344-18.167c80.224-16.865 123.049-88.791 87.503-130.539 32.828-39.658 25.838-87.707-11.314-124.318zm-22.622 113.467c-8.05 7.153-6.885 20.129 2.419 25.692 34.233 20.465-8.188 79.883-77.139 86.609-9.666.943-16.261 10.216-14.008 19.646l3.665 15.33h-6.124l-47.605-52.808c-3.036-3.368-7.355-5.287-11.884-5.287-12.829 0-35.21.116-39.304-12.041-2.707-8.044-11.224-12.568-19.408-10.322-33.556 9.232-65.278 10.857-82.042-19.625 25.313-16.866 36.12-42.278 27.032-65.934-3.169-8.249-12.423-12.37-20.674-9.198-8.249 3.169-12.367 12.425-9.198 20.673 5.315 13.837-11.465 26.171-21.898 31.889-2.307 1.264-37.199 21.412-56.815 14.354-9.099-3.274-20.953-19.389-25.49-25.066-21.025-23.7-29.532-48.311-18.004-77.55 11.059 27.946 36.149 44.674 65.11 44.674 8.836 0 16-7.163 16-16s-7.164-16-16-16c-31.114 0-45.076-32.794-35.846-57.815 15.486-34.623 43.573-54.653 85.817-61.209 15.109.379 19.057 7.957 24.898 16.334 5.023 7.215 14.987 9.062 22.273 3.989 7.252-5.049 9.038-15.021 3.989-22.272-2.65-3.805-5.635-8.637-10.697-13.765 38.551-13.147 74.861-16.7 109.156-10.596-21.549 21.817-30.656 51.397-26.483 87.187.95 8.148 7.864 14.148 15.873 14.148 9.61 0 17.019-8.365 15.912-17.855-3.922-33.628 6.371-56.872 32.304-72.602 17.54 7.123 34.528 17.017 51.001 29.677-1.914 10.064-7.123 16.848-16.313 21.508-7.881 3.996-11.03 13.625-7.034 21.506 4.016 7.921 13.662 11.013 21.506 7.035 12.635-6.407 21.965-15.696 27.75-27.443 12.01 11.774 23.737 25.123 35.196 40.059 3.132 4.084 25.591 22.364 24.998 49.8-.331 15.273-8.262 30.237-22.933 43.278z"/>
                  <path d="m358.633 278.057c12.369-33.343 7.406-70.82-23.468-87.202-7.808-4.143-17.492-1.171-21.633 6.635-4.142 7.806-1.171 17.491 6.635 21.633 15.175 8.052 14.542 29.122 9.177 45.7-34.94-10.244-65.919-.665-79.923 25.198-4.208 7.771-1.319 17.48 6.452 21.688 7.771 4.204 17.48 1.319 21.688-6.452 17.291-31.941 93.227 3.629 87.619 35.145-1.74 9.772 5.763 18.807 15.771 18.807 7.608 0 14.354-5.447 15.734-13.199 4.889-27.472-13.261-52.298-38.052-67.953z"/>
                  <path d="m265.007 229.091c8.045-3.654 11.605-13.139 7.952-21.184-3.653-8.046-13.137-11.607-21.184-7.953-6.697 3.042-14.871-3.167-20.678-11.741 8.104-11.337 10.648-24.621 6.496-37.716-2.671-8.424-11.663-13.084-20.088-10.416-8.423 2.672-13.086 11.665-10.415 20.088 3.194 10.072-12.72 18.436-14.544 19.356-13.853 6.987-28.452 6.347-32.25 1.107-5.186-7.155-15.19-8.749-22.345-3.565-7.155 5.187-8.75 15.19-3.564 22.345 15.659 21.604 47.856 20.83 71.84 9.04 14.541 19.862 36.936 30.556 58.78 20.639z"/>
                  <path d="m429.604 218.124-25.318 4.926c-8.674 1.688-14.338 10.087-12.649 18.761 1.692 8.7 10.115 14.334 18.761 12.649l25.318-4.926c8.674-1.688 14.338-10.087 12.649-18.761-1.688-8.674-10.091-14.34-18.761-12.649z"/>
                </svg>
              </button>
            )}

            {/* Provider icon (opens the model menu) — live-assist provider when
                live is on. Local models aren't in the static MODEL_PROVIDERS, so
                providerIcon is null for them; fall back to the local-model icon
                so the button still renders and the menu stays reachable. */}
            {(() => {
              // Always render the model button so the picker stays reachable even with
              // no selection or a dynamic-only provider (opencode / sub / local) — its
              // icon isn't in the static MODEL_PROVIDERS. Look across static + dynamic
              // providers, falling back to a generic model icon.
              const selectedProvider = selectedModel
                ? [...localProviders, ...MODEL_PROVIDERS].find(p => p.id === selectedModel.providerId)
                : undefined;
              const iconSrc = liveActive && effectiveProviderData
                ? effectiveProviderData.darkIcon
                : (selectedProvider?.darkIcon ?? ModelWhite);
              // opencode's glyph has no internal padding, so it reads larger than
              // the other provider icons at the same box — nudge it down a touch.
              const iconProviderId = liveActive ? effectiveProviderId : selectedModel?.providerId;
              const isOpencodeIcon = !!iconProviderId && iconProviderId.startsWith('opencode');
              // In Live Assist the model id IS the tooltip — we stripped the
              // inline model-name text from the floating bubble's header,
              // so hover is the only place users see what's actually running.
              const title = liveActive
                ? (liveResolved?.modelId ?? effectiveProviderData?.name ?? 'Model')
                : 'Select model';
              return (
                <ModelHoverCard
                  // Live-assist auto-resolves the model, so the detail card only
                  // makes sense for a user-picked model in normal mode.
                  detail={liveActive ? null : findModelDetail(availableProviders, selectedModel?.providerId, selectedModel?.modelName)}
                  providerName={selectedProvider?.name}
                  modelId={selectedModel?.modelName ?? ''}
                  isDark
                  placement="up"
                  className="shrink-0 self-start mt-0.5"
                  disabled={isModelMenuOpen}
                >
                  <button
                    ref={modelBtnRef}
                    onClick={() => {
                      // The overlay is a separate window from settings, so its
                      // provider list can be stale after a key is saved elsewhere
                      // — re-fetch on open so newly-keyed providers (e.g. Google)
                      // actually appear in the picker.
                      if (!isModelMenuOpen) void refreshProviders?.();
                      setIsModelMenuOpen(!isModelMenuOpen);
                    }}
                    className="w-7 h-7 flex items-center justify-center rounded-full cursor-pointer shrink-0 mt-0.5 self-start
                      hover:bg-white/15 transition-colors"
                    title={title}
                  >
                    <img
                      src={iconSrc}
                      alt="Model"
                      className={isOpencodeIcon ? 'w-3 h-3' : 'w-5 h-5'}
                      style={liveActive && liveDim ? { opacity: 0.55 } : undefined}
                    />
                  </button>
                </ModelHoverCard>
              );
            })()}

            {/* Mic — voice on/off. Red pulse while listening; slashed while
                muted (Cmd/Ctrl+M). Sits beside send so voice and typing are
                visibly parallel capabilities of the same pill. */}
            <button
              onClick={() => void handleMicToggle()}
              disabled={micDisabled}
              className={`
                w-8 h-8 rounded-full flex items-center justify-center shrink-0 self-start relative
                transition-colors duration-200
                ${micDisabled ? 'opacity-40 cursor-not-allowed bg-white/10' : 'cursor-pointer'}
                ${liveActive
                  ? (liveAssist?.audioPaused ? 'bg-white/10 hover:bg-white/20' : 'bg-red-500/20 animate-pulse hover:bg-red-500/30')
                  : 'bg-white/10 hover:bg-white/20'}
              `}
              title={micDisabled
                ? "Voice isn't available with a local model - switch to a cloud model"
                : liveActive
                  ? (liveAssist?.audioPaused
                      ? 'Mic muted (Cmd/Ctrl+M to unmute) - click to turn voice off'
                      : 'Turn voice off (Cmd/Ctrl+M mutes)')
                  : 'Turn voice on'}
            >
              <img
                src={MicWhite}
                alt="Voice"
                className="w-4 h-4"
                style={liveActive && !liveAssist?.audioPaused ? undefined : { opacity: 0.6 }}
              />
              {liveActive && liveAssist?.audioPaused && (
                // Diagonal slash to indicate the mic is muted.
                <span
                  aria-hidden
                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                >
                  <span className="block w-5 h-px bg-white/80 rotate-45" />
                </span>
              )}
            </button>

            {/* Send / Stop button */}
            {isIdle ? (
              <button
                onClick={handleSend}
                className={`
                  w-8 h-8 rounded-full flex items-center justify-center shrink-0 self-start
                  transition-colors duration-200 cursor-pointer
                  ${canSend
                    ? 'bg-white'
                    : 'bg-white/10'
                  }
                `}
              >
                <img
                  src={canSend ? UpArrowBlack : UpArrowWhite}
                  alt="Send"
                  className="w-4 h-4"
                />
              </button>
            ) : (
              <button
                onClick={handleStop}
                disabled={isCancelling}
                className={`
                  w-8 h-8 rounded-full flex items-center justify-center shrink-0 self-start
                  transition-colors duration-200
                  ${isCancelling ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                  bg-white
                `}
              >
                <img src={SquareIcon} alt="Stop" className="w-3 h-3" />
              </button>
            )}
          </div>
          )}
          </div>

        </div>
      </div>

      {/* Settings bar — kept mounted and occupying its slot at all times, shown
          via `visibility` rather than mount/unmount. Mounting it on hover (the
          old behavior) changed the pill's height, which reflowed the result box
          sitting below it in the cluster — the source of the hover "shove" and
          the jitter while flicking the pill (rapid hover on/off remounted it).
          Reserving the space keeps the pill's height constant, so the result box
          never moves no matter where it's been dragged. */}
      <div
        className="w-full flex justify-center relative z-0"
        style={{ visibility: isHovered && !isCompact ? 'visible' : 'hidden' }}
      >
        <OverlaySettingsBar
          isVisible
          showResponseBox={showResponseBox}
          onToggleResponseBox={onToggleResponseBox}
          onSwitchToDesktop={onSwitchToDesktop}
          onFolderStatus={setFolderStatus}
          isScreenViewing={liveActive ? !!liveAssist?.screenWatchEnabled : isScreenViewing}
          onToggleScreenViewing={handleToggleScreenViewing}
          hasMessages={messages.length > 0 || (liveAssist?.liveMessages.length ?? 0) > 0}
          position="below"
          onDialogChange={(open) => { dialogOpenRef.current = open; }}
        />
      </div>

      {/* Hidden file input */}
      <input
        type="file"
        multiple
        ref={fileInputRef}
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* Menus — rendered inline (no portal) so Electron mouse capture works */}
      <OverlayPlusMenu
        isOpen={isPlusMenuOpen}
        onClose={handleClosePlusMenu}
        onUpload={handleUploadClick}
        runtime={runtime}
        modelHasVision={modelHasVision}
        modelHasTools={modelHasTools}
        onSelectMcp={(mcpId) => {
          // Toggle: if already selected, deselect + disconnect; else select + connect.
          const wasSelected = selectedMcpIds.includes(mcpId);
          toggleSelectedMcp(mcpId);
          if (wasSelected) {
            disconnectMCP(mcpId, sessionId || undefined, true).catch((err) => {
              console.error('[OverlayInputBox] Failed to disconnect MCP:', err);
            });
          } else {
            connectMCP(mcpId, undefined, undefined, sessionId || undefined).catch((err) => {
              console.error('[OverlayInputBox] Failed to connect MCP:', err);
              // Roll back the optimistic toggle on failure.
              toggleSelectedMcp(mcpId);
            });
          }
        }}
        selectedMcpIds={selectedMcpIds}
        anchorRect={plusBtnRef.current?.getBoundingClientRect() ?? null}
        direction={menuDirection}
      />

      <OverlayModelMenu
        isOpen={isModelMenuOpen}
        onClose={handleCloseModelMenu}
        onSelectModel={(sel) => {
          if (liveActive && liveAssist) {
            // opencode Free/Zen/Go are display groups over the single `opencode`
            // provider — the model id routes within zen/v1, so collapse the id.
            const liveProviderId = (sel.providerId.startsWith('opencode') ? 'opencode' : sel.providerId) as LiveAssistProviderId;
            void liveAssist.setProviderPref(liveProviderId, sel.modelName);
          } else {
            setSelectedModel(sel);
          }
        }}
        selectedModel={liveActive ? liveSelectedModel : selectedModel}
        availableProviderIds={liveActive ? undefined : availableProviderIds}
        customProviders={liveCustomProviders}
        extraProviders={liveActive ? undefined : localProviders}
        visionOnly={isScreenViewing && !liveActive}
        defaultModelByProvider={liveActive ? LIVE_ASSIST_DEFAULT_MODEL : undefined}
        onClearSelection={liveActive && liveAssist ? () => void liveAssist.setProviderPref(undefined) : undefined}
        anchorRect={modelBtnRef.current?.getBoundingClientRect() ?? null}
        direction={menuDirection}
        selectedImageModel={selectedImageModel}
        onSelectImageModel={setSelectedImageModel}
        selectedTtsVoice={liveActive && liveAssist ? liveAssist.ttsVoice : undefined}
        onSelectTtsVoice={liveActive && liveAssist ? liveAssist.setTtsVoice : undefined}
      />

      {effortConfig && (
        <ReasoningEffortMenu
          isOpen={isEffortMenuOpen}
          onClose={handleCloseEffortMenu}
          levels={effortConfig.levels}
          current={reasoningEffort}
          onSelect={handleEffortChange}
          anchorRect={effortBtnRef.current?.getBoundingClientRect() ?? null}
          direction={menuDirection}
          overlay
        />
      )}

      <OverlayFileMenu
        isOpen={isFileMenuOpen}
        onClose={handleCloseFileMenu}
        attachments={selectedFiles}
        onRemove={removeFile}
        anchorRect={fileIndicatorRef.current?.getBoundingClientRect() ?? null}
        direction={menuDirection}
      />

      <BashModeMenu
        isOpen={isBashMenuOpen}
        onClose={() => setIsBashMenuOpen(false)}
        current={bashMode}
        onSelect={setBashMode}
        anchorRect={bashBtnRef.current?.getBoundingClientRect() ?? null}
        direction={menuDirection}
        overlay
      />
    </div>
  );
};

export default memo(OverlayInputBox);
