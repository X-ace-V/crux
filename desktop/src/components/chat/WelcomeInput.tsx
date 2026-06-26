import { useState, useRef, useEffect, useCallback, useMemo, memo} from 'react';
import FadeClip from '../common/FadeClip';
import { createPortal } from 'react-dom';
import { useTheme } from '../../context/ThemeContext';
import { channelsApi, broadcastChannelsChanged, onChannelsChanged } from '../../api/channelsClient';
import ModelWhite from '../../assets/model-white.svg';
import ModelBlack from '../../assets/model-black.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';
import SquareIcon from '../../assets/square.svg';
import WorkspaceCapsule from '../workspace/WorkspaceCapsule';
import WorkspacePlusMenu from '../workspace/WorkspacePlusMenu';
import ModelSelectMenu, { MODEL_PROVIDERS, displayModelName, resolveReasoningEfforts, getEffortOpacity, REASONING_EFFORT_LABELS, type ReasoningEffort, type ModelProvider } from './ModelSelectMenu';
import ReasoningEffortMenu from './ReasoningEffortMenu';
import type { Attachment } from '../../types/chat';
import { getItem as getUserStorage, setItem as setUserStorage } from '../../utils/userStorage';
import FileAttachmentRow from '../uploads/FileAttachmentRow';
import WhatsAppIcon from '../../assets/whatsapp.svg';
import TelegramIcon from '../../assets/telegram.svg';
import DiscordIcon from '../../assets/discord.svg';
import LocalWhite from '../../assets/local-white.svg';
import LocalBlack from '../../assets/local-black.svg';
import OllamaWhite from '../../assets/ollama-white.svg';
import OllamaBlack from '../../assets/ollama-black.svg';
import GithubCopilotWhite from '../../assets/github-copilot-white.svg';
import GithubCopilotBlack from '../../assets/github-copilot-black.svg';
import OpenAIWhite from '../../assets/openai-white.svg';
import OpenAIBlack from '../../assets/openai-black.svg';
import GrokWhite from '../../assets/grok-white.svg';
import GrokBlack from '../../assets/grok-black.svg';
import OpencodeWhite from '../../assets/opencode-white.svg';
import OpencodeBlack from '../../assets/opencode-black.svg';

// Per-provider icons for subscription "(sub)" menu entries (dynamic models).
const SUB_PROVIDER_ICONS: Record<string, [dark: string, light: string]> = {
  openai: [OpenAIWhite, OpenAIBlack],
  xai: [GrokWhite, GrokBlack],
  'github-copilot': [GithubCopilotWhite, GithubCopilotBlack],
};

// Models opencode lists for a subscription but the consumer plan can't actually
// call — hidden from the picker so the user never picks a model that 400s.
// Verified: ChatGPT Plus (Codex) rejects the -pro and codex variants.
const SUB_UNSUPPORTED_MODELS: Record<string, RegExp> = {
  openai: /(-pro|codex)/i,
  // Grok: "multi-agent" models need beta access; "grok-imagine-*" are image/video
  // generation models (wrong endpoint for chat). Hide both from the chat picker.
  xai: /multi-agent|imagine/i,
};

// Static fallback model lists for sub providers NOT in the MODEL_PROVIDERS
// catalog (GitHub Copilot). Its live catalog is flaky (often returns []), so we
// fall back to this known list. (Real ids read from the Copilot catalog.)
const SUB_STATIC_MODELS: Record<string, string[]> = {
  'github-copilot': [
    'claude-sonnet-4.6', 'claude-sonnet-4.5', 'claude-sonnet-4',
    'claude-opus-4.8', 'claude-opus-4.7', 'claude-opus-4.6', 'claude-opus-4.5',
    'claude-haiku-4.5',
    'gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5-mini', 'gpt-4.1',
    'gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-3.5-flash',
  ],
};
import CloudWhite from '../../assets/cloud-white.svg';
import CloudBlack from '../../assets/cloud-black.svg';
import WorkspaceWhite from '../../assets/workspace-white.svg';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useCloudStatus } from '../../hooks/useCloudStatus';
import { useUser } from '../../context/UserContext';
import { uploadImage, fetchAvailableMCPs, connectMCP, disconnectMCP, fetchSkillProjects } from '../../api/workspaceApi';
import { extractErrorMessage } from '../../utils/errors';
import type { ChatImage, MCPInfo } from '../../types/workspace';
import useIsMobile from '../../hooks/useIsMobile';
import AvatarBuddy from './AvatarBuddy';
import { getStoredAvatar, AVATAR_CHANGE_EVENT } from '../../utils/avatarRegistry';
import type { AvatarName, AvatarState } from '../../utils/avatarRegistry';
import WhatsAppQRModal from '../settings/WhatsAppQRModal';
import TelegramQRModal from '../settings/TelegramQRModal';
import DiscordLinkModal from '../settings/DiscordLinkModal';

const MAX_FILES = 10;

// In-memory draft map: keeps the unsent text per chat so switching tabs and
// returning preserves what was typed. Module-scoped so it survives this
// component's unmount/remount cycle. Lost on app restart (intentional —
// user picked in-memory only). Keyed by sessionId; the special 'pending'
// key holds drafts for a chat that hasn't been created yet (no sessionId).
const draftMap = new Map<string, string>();


interface WelcomeInputProps {
  isChatMode?: boolean;
  externalFiles?: File[] | null;
  onExternalFilesProcessed?: () => void;
}

const WelcomeInput = ({ isChatMode = false, externalFiles, onExternalFilesProcessed }: WelcomeInputProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isMobile = useIsMobile();
  // Strip menus (Local/Cloud, Workspace) open downward when the input box is
  // centered on the welcome screen (room below) and upward in chat mode where
  // the box is pinned to the bottom (room above).
  const menuDropClass = isChatMode ? 'bottom-full mb-2' : 'top-full mt-2';
  const { user } = useUser();
  const firstName = user?.name?.split(' ')[0] || 'there';
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const [inputText, setInputText] = useState('');
  const [boxHeight, setBoxHeight] = useState(120);

  const workspaceContext = useWorkspace();
  const [localWorkspaceMode, setLocalWorkspaceMode] = useState<'build' | 'plan'>('build');
  const workspaceMode = workspaceContext?.workspaceMode ?? localWorkspaceMode;
  const setWorkspaceMode = workspaceContext?.setWorkspaceMode ?? setLocalWorkspaceMode;
  const isResuming = workspaceContext?.isResuming ?? false;
  const isAgentWorking = workspaceContext?.isAgentWorking ?? false;

  // Local/Cloud execution selector. Only shown when a Crux Cloud is connected.
  // Selectable while the chat is empty; locked once the first message is sent.
  const runtime = workspaceContext?.runtime ?? 'local';
  const setRuntime = workspaceContext?.setRuntime ?? (() => {});
  const isSessionEmpty = (workspaceContext?.messages?.length ?? 0) === 0;
  const { cloudOnline } = useCloudStatus();

  // Return focus after the assistant finishes so keyboard users can continue typing immediately.
  const wasAgentWorkingRef = useRef(false);
  useEffect(() => {
    if (wasAgentWorkingRef.current && !isAgentWorking) {
      textareaRef.current?.focus();
    }
    wasAgentWorkingRef.current = isAgentWorking;
  }, [isAgentWorking]);
  const isLoading = workspaceContext?.isLoading ?? false;
  const isCancelling = workspaceContext?.isCancelling ?? false;
  const isBusy = isAgentWorking || isLoading;

  const [selectedFiles, setSelectedFiles] = useState<Attachment[]>([]);
  const [localSelectedFolder, setLocalSelectedFolder] = useState<{ path: string; name: string } | null>(null);

  const [availableMcps, setAvailableMcps] = useState<MCPInfo[]>([]);
  const selectedMcpIds = workspaceContext?.selectedMcpIds ?? [];
  const toggleSelectedMcp = workspaceContext?.toggleSelectedMcp ?? (() => {});
  const [isWorkspacePlusMenuOpen, setIsWorkspacePlusMenuOpen] = useState(false);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [isEffortMenuOpen, setIsEffortMenuOpen] = useState(false);
  const [isRuntimeMenuOpen, setIsRuntimeMenuOpen] = useState(false);
  // Workspace picker: a dropdown of folders the user has connected before
  // (derived from their past chats) for one-click reconnect without the OS
  // native folder dialog.
  const [isWorkspaceMenuOpen, setIsWorkspaceMenuOpen] = useState(false);
  const [recentFolders, setRecentFolders] = useState<{ path: string; name: string }[]>([]);
  const [folderSearch, setFolderSearch] = useState('');
  const effortBtnRef = useRef<HTMLButtonElement>(null);
  const [reasoningEffort, setReasoningEffortRaw] = useState<ReasoningEffort>('none');
  const [showWhatsAppQR, setShowWhatsAppQR] = useState(false);
  const [showTelegramQR, setShowTelegramQR] = useState(false);
  const [showDiscordLink, setShowDiscordLink] = useState(false);
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [telegramLinked, setTelegramLinked] = useState(false);
  const [discordLinked, setDiscordLinked] = useState(false);

  const [selectedAvatar, setSelectedAvatar] = useState<AvatarName | null>(() => getStoredAvatar());
  const [isTyping, setIsTyping] = useState(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avatarState: AvatarState = isAgentWorking ? 'working' : (isTyping ? 'typing' : 'idle');

  // Re-read avatar selection on mount and on live updates — covers Settings changes
  // that happen without remounting the chat screen.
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

  useEffect(() => {
    return () => { if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current); };
  }, []);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }, []);

  const selectedModel = workspaceContext?.selectedModel ?? null;
  const setSelectedModel = workspaceContext?.setSelectedModel ?? (() => {});

  const selectedImageModel = workspaceContext?.selectedImageModel ?? null;
  const setSelectedImageModel = workspaceContext?.setSelectedImageModel ?? (() => {});

  // Derive reasoning effort config for the currently selected model. Dynamic
  // providers (opencode Zen/Go, Copilot) carry effort levels per model from the
  // backend; static/cloud models fall back to the built-in map. opencode Free
  // renders as its own group but is really the raw `opencode` provider.
  const effortConfig = useMemo(() => {
    if (!selectedModel) return null;
    const rawProviderId = selectedModel.providerId === 'opencode-free' ? 'opencode' : selectedModel.providerId;
    const dynamicLevels = (workspaceContext?.availableProviders ?? [])
      .find((p) => p.id === rawProviderId)?.modelEffortLevels?.[selectedModel.modelName];
    return resolveReasoningEfforts(dynamicLevels, selectedModel.modelName);
  }, [selectedModel?.providerId, selectedModel?.modelName, workspaceContext?.availableProviders]);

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

  // Local models can't run on the cloud device (no Ollama in the hosted image),
  // so on the cloud runtime only API-key providers (Gemini, OpenAI, …) qualify.
  // Providers shown via the STATIC catalog (MODEL_PROVIDERS) = those authorized by
  // an API key only. A subscription-backed provider is shown as a dynamic "(sub)"
  // entry below instead, so exclude it here to avoid a duplicate menu row.
  const availableProviderIds = useMemo(
    () => workspaceContext?.availableProviders
      ?.filter((p) => p.hasKey && !p.hasSubscription && !(runtime === 'cloud' && p.isLocal))
      .map((p) => p.id),
    [workspaceContext?.availableProviders, runtime]
  );

  // Dynamic-model menu entries: saved local endpoints (Ollama etc.) AND connected
  // subscriptions (ChatGPT/Copilot/Grok), shown with a "(sub)" label + the
  // provider's own icon. The backend's connect-time model capture is unreliable
  // (it can return []), so for a sub we fall back to the provider's STATIC catalog
  // (same list as the API-key path) when the backend list is empty — that keeps
  // the provider selectable regardless of capture timing. Local endpoints can't
  // run on the cloud device (no Ollama there); subscriptions can.
  const localProviders = useMemo<ModelProvider[]>(() => {
    const avail = workspaceContext?.availableProviders ?? [];
    const subsLocal = avail
      .filter((p) => {
        if (p.hasSubscription) return true;                   // subs work on cloud too
        if (p.isLocal) return runtime !== 'cloud';            // local only off-cloud
        return false;
      })
      .map((p) => {
        const subIcon = p.hasSubscription ? SUB_PROVIDER_ICONS[p.id] : undefined;
        const staticModels = MODEL_PROVIDERS.find((mp) => mp.id === p.id)?.models ?? SUB_STATIC_MODELS[p.id] ?? [];
        // Prefer the backend's entitled list; fall back to the static catalog.
        const rawModels = (p.models?.length ? p.models : (p.hasSubscription ? staticModels : (p.models ?? [])));
        // Drop models the plan can't actually call (e.g. ChatGPT Plus -pro/codex).
        const unsupported = p.hasSubscription ? SUB_UNSUPPORTED_MODELS[p.id] : undefined;
        const models = unsupported ? rawModels.filter((m) => !unsupported.test(m)) : rawModels;
        return {
          id: p.id,
          name: p.hasSubscription ? `${p.name} (sub)` : p.name,
          darkIcon: subIcon ? subIcon[0] : OllamaWhite,
          lightIcon: subIcon ? subIcon[1] : OllamaBlack,
          models,
          capabilities: p.modelCapabilities,
        };
      })
      // Drop entries we still have no models for (e.g. a Copilot sub whose catalog
      // is empty and isn't in the static list) so they can't be picked emptily.
      .filter((p) => (p.models?.length ?? 0) > 0);

    // opencode Zen/Go — first-party gateway, shown as up to three menu groups:
    //   "opencode (Free)" — ALWAYS (keyless cost-0 models, no key needed),
    //   "opencode (Zen)"  — when a key is saved: full catalog, split Free/Paid,
    //   "opencode (Go)"   — when the Go provider is present (key saved).
    // The free group sends as the real `opencode` provider (remapped on send).
    const opencodeGroups: ModelProvider[] = [];
    const zen = avail.find((p) => p.id === 'opencode');
    const go = avail.find((p) => p.id === 'opencode-go');
    if (zen) {
      const free = zen.freeModels ?? [];
      if (free.length) {
        opencodeGroups.push({ id: 'opencode-free', name: 'opencode (Free)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: free, capabilities: zen.modelCapabilities });
      }
      // Only surface the full "opencode (Zen)" group when the catalog actually has
      // PAID models — a working key expands /config/providers beyond the free set.
      // Keyless (or before a keyed catalog loads) there are no paid models, so the
      // Free group above already covers everything and a "Zen" group would just
      // duplicate the free list. Gating on hasKey alone isn't enough: the store can
      // still report a key while the live server is keyless, which is exactly what
      // produced a "Zen" group showing only free models.
      const paid = (zen.models ?? []).filter((m) => !free.includes(m));
      if (paid.length > 0) {
        // Sort free models first so the Free/Paid section headers stay contiguous.
        const sorted = [...(zen.models ?? [])].sort((a, b) => (free.includes(b) ? 1 : 0) - (free.includes(a) ? 1 : 0));
        opencodeGroups.push({ id: 'opencode', name: 'opencode (Zen)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: sorted, freeModels: free, capabilities: zen.modelCapabilities });
      }
    }
    if (go && (go.models?.length ?? 0) > 0) {
      opencodeGroups.push({ id: 'opencode-go', name: 'opencode (Go)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: go.models, capabilities: go.modelCapabilities });
    }

    return [...subsLocal, ...opencodeGroups];
  }, [workspaceContext?.availableProviders, runtime]);

  // A persisted selectedModel from a prior session can point at a provider that
  // isn't configured on this account. It's valid if available by API key (static
  // catalog) OR by subscription/local endpoint (dynamic entries) — otherwise the
  // toolbar icon + send path behave as if no model were selected.
  const selectedModelHasKey = !!(
    selectedModel && (
      availableProviderIds?.includes(selectedModel.providerId) ||
      localProviders.some((p) => p.id === selectedModel.providerId)
    )
  );

  const selectedFolder = workspaceContext?.folderPath
    ? { path: workspaceContext.folderPath, name: workspaceContext.folderName || 'Workspace' }
    : localSelectedFolder;



  const hasUploadingFiles = selectedFiles.some(f => f.uploading);
  const hasReadyFiles = selectedFiles.some(f => !f.uploading && !f.error && f.uploadedId);
  const canSend = (inputText.trim().length > 0 || hasReadyFiles) && !hasUploadingFiles && !isResuming;

  const loadAvailableMcps = useCallback(async () => {
    try {
      const mcps = await fetchAvailableMCPs();
      setAvailableMcps(mcps);
    } catch (err) {
      console.error('[WelcomeInput] Failed to load MCPs:', err);
    }
  }, []);

  // Cloud chats can't run machine-bound connectors (Computer Use, Chrome) — they
  // act on the desktop's physical machine. Hide them from the plus menu when the
  // chat runtime is Cloud; everything else syncs and works there just like local.
  const menuMcps = useMemo(
    () => (runtime === 'cloud' ? availableMcps.filter((m) => !m.localOnly) : availableMcps),
    [availableMcps, runtime],
  );

  const loadChannelStatus = useCallback(async () => {
    // All three channels report PER-USER linked state. /channels/status returns
    // the shared adapter's lifecycle (one paired WhatsApp device, one global
    // bot process) — using that as the user's state caused the new-chat screen
    // to keep hiding the WhatsApp setup button after the user disconnected.
    try {
      const { data: waData } = await channelsApi.get('/channels/whatsapp/link/me');
      setWhatsappConnected(waData.linked ?? false);
    } catch {}

    try {
      const { data: tgData } = await channelsApi.get('/channels/telegram/link/me');
      setTelegramLinked(tgData.linked ?? false);
    } catch {}

    try {
      const { data: dcData } = await channelsApi.get('/channels/discord/link/me');
      setDiscordLinked(dcData.linked ?? false);
    } catch {}
  }, []);

  useEffect(() => {
    loadAvailableMcps();
    loadChannelStatus();
    // Re-fetch when settings (or any other surface) reports a Connect/Disconnect
    // so the welcome screen's setup pills don't show stale state after the user
    // toggled a channel from the connectors panel.
    return onChannelsChanged(() => { loadChannelStatus(); });
  }, [loadAvailableMcps, loadChannelStatus]);

  const sessionId = workspaceContext?.sessionId;
  const draftKey = sessionId || 'pending';

  // Restore the saved draft when the active chat changes (tab switch, session
  // load, etc.). Runs on mount too — picks up any text stashed by a prior
  // mount of this component for the same key.
  useEffect(() => {
    setInputText(draftMap.get(draftKey) ?? '');
  }, [draftKey]);

  useEffect(() => {
    if (isWorkspacePlusMenuOpen) loadAvailableMcps();
  }, [isWorkspacePlusMenuOpen, loadAvailableMcps]);

  const modelIcon = isDark ? ModelWhite : ModelBlack;

  let currentArrowIcon;
  if (isDark) {
    currentArrowIcon = canSend ? UpArrowBlack : UpArrowWhite;
  } else {
    currentArrowIcon = UpArrowBlack;
  }

  let sendButtonBg;
  if (isDark) {
    sendButtonBg = canSend ? 'bg-accent-dark' : 'bg-dark-circle-bg';
  } else {
    sendButtonBg = canSend ? 'bg-accent' : 'bg-accent-tint';
  }

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    setInputText(value);
    // Mirror to the per-chat draft map so the text survives tab switches.
    if (value) draftMap.set(draftKey, value);
    else draftMap.delete(draftKey);
    // Keep the avatar in its typing state briefly after the last keystroke.
    if (!isAgentWorking) {
      setIsTyping(true);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => setIsTyping(false), 800);
    }
  };

  const isSandboxMode = !workspaceContext?.folderPath;

  const hasMediaAnalysis = availableProviderIds?.some(
    (id) => id === 'google' || id === 'openrouter'
  ) ?? false;

  const processFiles = useCallback(async (files: File[]) => {
    for (const file of files) {
      const currentCount = selectedFiles.length;
      if (currentCount >= MAX_FILES) {
        showToast(`Maximum ${MAX_FILES} files allowed`, 'error');
        break;
      }

      const attachmentId = Math.random().toString(36).substring(7);

      const isMediaFile = file.type.startsWith('video/') || file.type.startsWith('audio/');

      // Folder-backed chats only accept images unless media analysis is enabled.
      if (!isSandboxMode && !file.type.startsWith('image/') && !(isMediaFile && hasMediaAnalysis)) {
        console.warn('[Upload] Skipping file (folder mode, no media analysis):', file.name);
        continue;
      }

      if (isMediaFile && !hasMediaAnalysis) {
        showToast('Video/audio analysis requires a Google or OpenRouter API key', 'error');
        continue;
      }

      const isVideoFile = file.type.startsWith('video/');
      const isAudioFile = file.type.startsWith('audio/');
      const MAX_VIDEO_SIZE = 30 * 1024 * 1024; // 30MB
      const MAX_AUDIO_SIZE = 10 * 1024 * 1024; // 10MB

      if (isVideoFile && file.size > MAX_VIDEO_SIZE) {
        showToast(`Video file too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Max: 30MB`, 'error');
        continue;
      }
      if (isAudioFile && file.size > MAX_AUDIO_SIZE) {
        showToast(`Audio file too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Max: 10MB`, 'error');
        continue;
      }

      // Insert a temporary row immediately so the attachment tray reflects upload progress.
      setSelectedFiles(prev => {
        if (prev.length >= MAX_FILES) return prev;
        return [...prev, { id: attachmentId, file, uploading: true }];
      });

      try {
        const result = await uploadImage(file, workspaceContext?.sessionId || undefined);

        setSelectedFiles(prev => prev.map(att =>
          att.id === attachmentId
            ? { ...att, uploading: false, uploadedId: result.id }
            : att
        ));
      } catch (err: unknown) {
        const errorMsg = extractErrorMessage(err, 'Upload failed');
        showToast(errorMsg, 'error');
        setSelectedFiles(prev => prev.filter(att => att.id !== attachmentId));
        console.error('[Upload] Failed:', file.name, errorMsg);
      }
    }
  }, [isSandboxMode, hasMediaAnalysis, workspaceContext?.sessionId, selectedFiles.length, showToast]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    // Clear the native input so selecting the same file again still triggers onChange.
    if (fileInputRef.current) fileInputRef.current.value = '';
    processFiles(files);
  };

  useEffect(() => {
    if (externalFiles && externalFiles.length > 0) {
      processFiles(externalFiles);
      onExternalFilesProcessed?.();
    }
  }, [externalFiles, processFiles, onExternalFilesProcessed]);

  const removeFile = (id: string) => {
    setSelectedFiles(prev => prev.filter(f => f.id !== id));
  };

  // Treat pasted images the same as uploaded files.
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      processFiles(pastedImages);
    }
  }, [processFiles]);

  const handleClosePlusMenu = useCallback(() => setIsWorkspacePlusMenuOpen(false), []);
  const handleCloseModelMenu = useCallback(() => setIsModelMenuOpen(false), []);
  // Toggle the model menu, and re-fetch providers on OPEN. The opencode Zen/Go
  // catalog needs a warm session; on a cold start the initial fetch can miss it,
  // leaving the menu without Zen/Go. Refreshing as the user opens the menu picks
  // up the now-warm catalog so it self-heals without a settings detour.
  const openModelMenu = useCallback(() => {
    setIsModelMenuOpen((prev) => {
      if (!prev) workspaceContext?.refreshProviders?.();
      return !prev;
    });
  }, [workspaceContext]);
  const handlePlusMenuUpload = useCallback(() => {
    fileInputRef.current?.click();
    setIsWorkspacePlusMenuOpen(false);
  }, []);
  // Toggle: if the MCP was already selected, deselect + disconnect; otherwise
  // select + connect. The + menu stays open (multi-pick) so the user can keep
  // toggling.
  const handleSelectMcp = useCallback((mcpId: string) => {
    const wasSelected = selectedMcpIds.includes(mcpId);
    toggleSelectedMcp(mcpId);
    if (wasSelected) {
      disconnectMCP(mcpId, sessionId || undefined, true).catch((err) => {
        console.error('[WelcomeInput] Failed to disconnect MCP:', err);
      });
    } else {
      connectMCP(mcpId, undefined, undefined, sessionId || undefined).catch((err) => {
        console.error('[WelcomeInput] Failed to connect MCP:', err);
        // Roll back the optimistic toggle on failure.
        toggleSelectedMcp(mcpId);
      });
    }
  }, [selectedMcpIds, sessionId, toggleSelectedMcp]);

  const handleToggleMode = useCallback(() => {
    setWorkspaceMode(workspaceMode === 'build' ? 'plan' : 'build');
  }, [workspaceMode, setWorkspaceMode]);

  const handleTogglePlusMenu = useCallback(() => {
    setIsWorkspacePlusMenuOpen((prev) => !prev);
  }, []);


  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const saved = {
      position: textarea.style.position,
      height: textarea.style.height,
      flex: textarea.style.flex,
    };

    textarea.style.position = 'absolute';
    textarea.style.height = 'auto';
    textarea.style.flex = 'none';

    const contentHeight = textarea.scrollHeight;

    textarea.style.position = saved.position;
    textarea.style.height = saved.height;
    textarea.style.flex = saved.flex;

    const TOOLBAR_HEIGHT = 56;
    const FILE_ROW_HEIGHT = 85;
    const MIN_TEXTAREA = 52;
    const EXPANSION_THRESHOLD = 30;
    const MIN_BOX = 120;
    const MAX_BOX = 350;

    const fileHeight = selectedFiles.length > 0 ? FILE_ROW_HEIGHT : 0;

    // Ignore small scroll-height fluctuations until the textarea genuinely expands.
    const textareaHeight = contentHeight > MIN_TEXTAREA + EXPANSION_THRESHOLD ? contentHeight : MIN_TEXTAREA;

    const totalNeeded = textareaHeight + fileHeight + TOOLBAR_HEIGHT;
    const minRequired = selectedFiles.length > 0 ? MIN_TEXTAREA + FILE_ROW_HEIGHT + TOOLBAR_HEIGHT : MIN_BOX;

    setBoxHeight(Math.min(Math.max(totalNeeded, minRequired), MAX_BOX));
  }, [inputText, selectedFiles]);

  const handleSend = () => {
    if (!canSend) return;

    // Block the send locally when the chosen provider is unavailable — otherwise
    // the backend returns a generic error and the user gets no hint. Availability
    // counts an API key OR a connected subscription OR a local endpoint, so use
    // selectedModelHasKey (which already covers all three) rather than the
    // key-only availableProviderIds — otherwise a valid "(sub)" model is rejected.
    if (selectedModel && availableProviderIds && !selectedModelHasKey) {
      const providerName = workspaceContext?.availableProviders?.find((p) => p.id === selectedModel.providerId)?.name || selectedModel.providerId;
      workspaceContext?.showApiKeyError?.(`${providerName} isn't configured. Add a key or connect a subscription in Settings.`);
      return;
    }

    if (workspaceContext) {
      // Split the payload into backend image ids and UI attachment metadata.
      const images: ChatImage[] = selectedFiles
        .filter(att => att.uploadedId && !att.uploading && !att.error)
        .map(att => ({ id: att.uploadedId!, name: att.file?.name || att.name || att.id }));

      const attachments = selectedFiles.filter(att => att.uploadedId && !att.uploading && !att.error);

      workspaceContext.sendMessage(
        inputText,
        images.length > 0 ? images : undefined,
        attachments.length > 0 ? attachments : undefined,
        selectedMcpIds.length > 0 ? selectedMcpIds : undefined,
        effortConfig ? reasoningEffort : undefined
      );
      setInputText('');
      // Clear the saved draft for this chat. For brand-new chats the key is
      // 'pending'; sendMessage will create the real sessionId after this call,
      // but by then the input is empty so no migration is needed.
      draftMap.delete(draftKey);
      setSelectedFiles([]);
      setIsTyping(false);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      textareaRef.current?.focus();
      return;
    }
  };

  const handleStop = () => {
    workspaceContext?.cancelGeneration();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isBusy) handleSend();
    }
  };

  const handleFolderSelect = async () => {
    if (window.electronAPI?.selectFolder) {
      const folder = await window.electronAPI.selectFolder();
      if (folder) {
        if (workspaceContext) {
          await workspaceContext.connectFolder(folder.path, folder.name);
        } else {
          setLocalSelectedFolder(folder);
        }
      }
    }
  };

  const clearFolder = () => {
    if (workspaceContext) {
      workspaceContext.disconnectFolder();
    } else {
      setLocalSelectedFolder(null);
    }
  };

  // Compare folder paths irrespective of separator style — the backend registry
  // normalizes to forward slashes, while a freshly-picked folder may still carry
  // Windows backslashes.
  const normalizePath = (p: string) => p.replace(/\\/g, '/');

  // The list of folders the user has connected before comes from the backend's
  // persisted project registry (written on every folder connect, survives chat
  // deletion + restarts), so it reliably shows every connected folder.
  const loadRecentFolders = useCallback(async () => {
    try {
      const projects = await fetchSkillProjects();
      const folders = projects.map((p) => ({ path: p.path, name: p.name }));
      // Surface the active folder even if the registry write hasn't landed yet
      // (e.g. just connected and the list is still loading).
      if (selectedFolder && !folders.some((f) => normalizePath(f.path) === normalizePath(selectedFolder.path))) {
        folders.unshift({ path: selectedFolder.path, name: selectedFolder.name });
      }
      setRecentFolders(folders);
    } catch (err) {
      console.error('[WelcomeInput] Failed to load connected folders:', err);
    }
  }, [selectedFolder?.path, selectedFolder?.name]);  

  // Refresh the list (and clear any stale search) each time the menu opens.
  useEffect(() => {
    if (isWorkspaceMenuOpen) {
      loadRecentFolders();
      setFolderSearch('');
    }
  }, [isWorkspaceMenuOpen, loadRecentFolders]);

  const filteredFolders = useMemo(() => {
    const q = folderSearch.trim().toLowerCase();
    if (!q) return recentFolders;
    return recentFolders.filter(
      (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
    );
  }, [recentFolders, folderSearch]);

  const handleSelectRecentFolder = useCallback(
    async (folder: { path: string; name: string }) => {
      setIsWorkspaceMenuOpen(false);
      // Already the active workspace — nothing to do.
      if (selectedFolder && normalizePath(selectedFolder.path) === normalizePath(folder.path)) return;
      if (workspaceContext) {
        await workspaceContext.connectFolder(folder.path, folder.name);
      } else {
        setLocalSelectedFolder(folder);
      }
    },
    [selectedFolder?.path, workspaceContext]
  );

  const handleConnectNewFolder = useCallback(async () => {
    setIsWorkspaceMenuOpen(false);
    await handleFolderSelect();
  }, [handleFolderSelect]);

  const handleDisconnectFromMenu = useCallback(() => {
    setIsWorkspaceMenuOpen(false);
    clearFolder();
  }, [clearFolder]);

  return (
    <div className={`flex flex-col items-center w-full px-4 ${isMobile && !isChatMode ? 'h-full' : ''}`}>

      {!isChatMode && (
        isMobile ? (
          <div className="flex-1 flex items-center justify-center">
            <h1 className="font-segoe text-3xl text-light-text-primary dark:text-white transition-colors duration-200 text-center z-0">
              Welcome, {firstName}
            </h1>
          </div>
        ) : (
          <h1 className="font-segoe mb-8 text-4xl md:text-5xl text-light-text-primary dark:text-white transition-colors duration-200 text-center z-0">
            Welcome, {firstName}
          </h1>
        )
      )}

      <div className={`relative w-full h-30 ${isMobile ? '' : 'max-w-200'} mt-8 ${(isWorkspaceMenuOpen || isRuntimeMenuOpen) ? 'z-30' : ''}`}>
        <WorkspacePlusMenu
          isOpen={isWorkspacePlusMenuOpen}
          onClose={handleClosePlusMenu}
          onUpload={handlePlusMenuUpload}
          onSelectMcp={handleSelectMcp}
          availableMcps={menuMcps}
          selectedMcpIds={selectedMcpIds}
        />

        <ModelSelectMenu
          isOpen={isModelMenuOpen}
          onClose={handleCloseModelMenu}
          onSelectModel={setSelectedModel}
          selectedModel={selectedModel}
          availableProviderIds={availableProviderIds}
          localProviders={localProviders}
          selectedImageModel={selectedImageModel}
          onSelectImageModel={setSelectedImageModel}
        />

        <input
          type="file"
          multiple
          ref={fileInputRef}
          onChange={handleFileUpload}
          accept={isSandboxMode ? undefined : (hasMediaAnalysis ? 'image/*,video/*,audio/*' : 'image/*')}
          className="hidden"
        />

        {selectedAvatar && (
          <div
            className="absolute w-full px-8 z-20"
            style={{ bottom: `${boxHeight + 32}px` }}
          >
            <AvatarBuddy avatarName={selectedAvatar} state={avatarState} />
          </div>
        )}

        <div
          style={{ height: `${boxHeight + 32}px` }}
          className={`
            welcome-extension
            absolute bottom-0 w-full z-10 flex flex-col
            transition-all duration-100 ease-out
            rounded-t-[30px] rounded-b-[24px] bg-[#e4e4e4] dark:bg-[#191919]
          `}
        >
          <div className={`
            glass-surface relative flex-1 min-h-0 w-full rounded-[30px] flex flex-col overflow-hidden
            bg-light-input dark:bg-dark-input
            ${!isDark ? 'border border-accent/40' : ''}
          `}>
          {selectedFiles.length > 0 && (
            <div className="w-full overflow-hidden">
              <FileAttachmentRow
                attachments={selectedFiles}
                onRemove={removeFile}
              />
            </div>
          )}


          <textarea
            ref={textareaRef}
            placeholder="Ask anything"
            value={inputText}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            disabled={isResuming}
            style={{ paddingLeft: '24px' }}
            className="
              w-full flex-1 bg-transparent resize-none outline-none
              pt-4 pr-6 pb-4 text-md font-family-satoshi
              placeholder-light-text-secondary dark:placeholder-dark-text-secondary
              text-light-text-primary dark:text-white
              no-scrollbar overflow-y-auto z-10
              transition-all duration-200
            "
          />

          <div className="
            absolute bottom-12.5 left-0 w-full h-5 z-20 pointer-events-none
            bg-linear-to-b from-transparent to-light-input dark:to-dark-input
          " />

          <div className="h-14 w-full flex items-center justify-between px-2.5 shrink-0 z-30 bg-light-input dark:bg-dark-input mb-1">

            <div className="flex items-center gap-2">
              {isMobile ? (
                <button
                  onClick={() => setIsWorkspacePlusMenuOpen(!isWorkspacePlusMenuOpen)}
                  className="w-10 h-10 rounded-full flex items-center justify-center cursor-pointer transition-colors duration-200 hover:bg-accent-tint dark:hover:bg-accent-dark-tint"
                >
                  <span className="text-xl leading-none text-light-text-primary dark:text-white">+</span>
                </button>
              ) : (
                <WorkspaceCapsule
                  isDark={isDark}
                  mode={workspaceMode}
                  onToggleMode={handleToggleMode}
                  onTogglePlusMenu={handleTogglePlusMenu}
                  isPlusMenuOpen={isWorkspacePlusMenuOpen}
                  selectedMcpIds={selectedMcpIds}
                />
              )}
            </div>

            <div className="flex items-center gap-1.25">

              {effortConfig && (
                <div className="relative">
                  <button
                    ref={effortBtnRef}
                    onClick={() => setIsEffortMenuOpen(!isEffortMenuOpen)}
                    className="flex items-center justify-center w-10 h-10 rounded-full cursor-pointer transition-opacity duration-200 hover:bg-accent-tint dark:hover:bg-accent-dark-tint"
                    title={`Reasoning: ${REASONING_EFFORT_LABELS[reasoningEffort]}`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 508.675 508.675" className="w-4.5 h-4.5 shrink-0 transition-opacity duration-200" fill="#ec4899" style={{ opacity: getEffortOpacity(reasoningEffort) }}>
                      <path d="m476.33 166.83c-15.447-21.298-45.169-49.85-60.004-62.549-82.334-66.862-174.068-69.959-269.878-25.452-51.92 8.307-88.371 34.517-108.41 77.952-44.501 51.517-53.483 104.823-7.967 157.266 22.655 40.711 60.4 47.48 103.857 28.254 17.786 32.721 50.421 50.922 106.622 38.699 14.118 17.883 39.704 20.286 55.381 20.498l47.589 52.79c3.034 3.366 7.353 5.287 11.884 5.287h33.519c10.321 0 17.968-9.654 15.562-19.721l-4.344-18.167c80.224-16.865 123.049-88.791 87.503-130.539 32.828-39.658 25.838-87.707-11.314-124.318zm-22.622 113.467c-8.05 7.153-6.885 20.129 2.419 25.692 34.233 20.465-8.188 79.883-77.139 86.609-9.666.943-16.261 10.216-14.008 19.646l3.665 15.33h-6.124l-47.605-52.808c-3.036-3.368-7.355-5.287-11.884-5.287-12.829 0-35.21.116-39.304-12.041-2.707-8.044-11.224-12.568-19.408-10.322-33.556 9.232-65.278 10.857-82.042-19.625 25.313-16.866 36.12-42.278 27.032-65.934-3.169-8.249-12.423-12.37-20.674-9.198-8.249 3.169-12.367 12.425-9.198 20.673 5.315 13.837-11.465 26.171-21.898 31.889-2.307 1.264-37.199 21.412-56.815 14.354-9.099-3.274-20.953-19.389-25.49-25.066-21.025-23.7-29.532-48.311-18.004-77.55 11.059 27.946 36.149 44.674 65.11 44.674 8.836 0 16-7.163 16-16s-7.164-16-16-16c-31.114 0-45.076-32.794-35.846-57.815 15.486-34.623 43.573-54.653 85.817-61.209 15.109.379 19.057 7.957 24.898 16.334 5.023 7.215 14.987 9.062 22.273 3.989 7.252-5.049 9.038-15.021 3.989-22.272-2.65-3.805-5.635-8.637-10.697-13.765 38.551-13.147 74.861-16.7 109.156-10.596-21.549 21.817-30.656 51.397-26.483 87.187.95 8.148 7.864 14.148 15.873 14.148 9.61 0 17.019-8.365 15.912-17.855-3.922-33.628 6.371-56.872 32.304-72.602 17.54 7.123 34.528 17.017 51.001 29.677-1.914 10.064-7.123 16.848-16.313 21.508-7.881 3.996-11.03 13.625-7.034 21.506 4.016 7.921 13.662 11.013 21.506 7.035 12.635-6.407 21.965-15.696 27.75-27.443 12.01 11.774 23.737 25.123 35.196 40.059 3.132 4.084 25.591 22.364 24.998 49.8-.331 15.273-8.262 30.237-22.933 43.278z"/>
                      <path d="m358.633 278.057c12.369-33.343 7.406-70.82-23.468-87.202-7.808-4.143-17.492-1.171-21.633 6.635-4.142 7.806-1.171 17.491 6.635 21.633 15.175 8.052 14.542 29.122 9.177 45.7-34.94-10.244-65.919-.665-79.923 25.198-4.208 7.771-1.319 17.48 6.452 21.688 7.771 4.204 17.48 1.319 21.688-6.452 17.291-31.941 93.227 3.629 87.619 35.145-1.74 9.772 5.763 18.807 15.771 18.807 7.608 0 14.354-5.447 15.734-13.199 4.889-27.472-13.261-52.298-38.052-67.953z"/>
                      <path d="m265.007 229.091c8.045-3.654 11.605-13.139 7.952-21.184-3.653-8.046-13.137-11.607-21.184-7.953-6.697 3.042-14.871-3.167-20.678-11.741 8.104-11.337 10.648-24.621 6.496-37.716-2.671-8.424-11.663-13.084-20.088-10.416-8.423 2.672-13.086 11.665-10.415 20.088 3.194 10.072-12.72 18.436-14.544 19.356-13.853 6.987-28.452 6.347-32.25 1.107-5.186-7.155-15.19-8.749-22.345-3.565-7.155 5.187-8.75 15.19-3.564 22.345 15.659 21.604 47.856 20.83 71.84 9.04 14.541 19.862 36.936 30.556 58.78 20.639z"/>
                      <path d="m429.604 218.124-25.318 4.926c-8.674 1.688-14.338 10.087-12.649 18.761 1.692 8.7 10.115 14.334 18.761 12.649l25.318-4.926c8.674-1.688 14.338-10.087 12.649-18.761-1.688-8.674-10.091-14.34-18.761-12.649z"/>
                    </svg>
                  </button>
                  <ReasoningEffortMenu
                    isOpen={isEffortMenuOpen}
                    onClose={() => setIsEffortMenuOpen(false)}
                    levels={effortConfig.levels}
                    current={reasoningEffort}
                    onSelect={handleEffortChange}
                    anchorRect={effortBtnRef.current?.getBoundingClientRect() ?? null}
                  />
                </div>
              )}

              {selectedModel && selectedModelHasKey ? (
                <div className="relative group">
                  <button
                    onClick={() => openModelMenu()}
                    className="flex items-center justify-center w-10 h-10 rounded-full cursor-pointer transition-opacity duration-200 hover:opacity-70"
                    title={displayModelName(selectedModel.modelName)}
                  >
                    <img
                      src={(() => {
                        const provider = [...MODEL_PROVIDERS, ...localProviders].find(p => p.id === selectedModel.providerId);
                        const icon = isDark ? provider?.darkIcon : provider?.lightIcon;
                        // The opencode groups may not be built yet on a cold start
                        // (catalog still loading) — fall back to the bundled icon so
                        // the selector never shows a broken image.
                        if (!icon && selectedModel.providerId.startsWith('opencode')) {
                          return isDark ? OpencodeBlack : OpencodeWhite;
                        }
                        return icon;
                      })()}
                      alt={selectedModel.modelName}
                      className="w-5 h-5"
                    />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => openModelMenu()}
                  className="
                  w-10 h-10 rounded-full flex items-center justify-center
                  transition-colors duration-200 cursor-pointer
                  hover:bg-accent-tint dark:hover:bg-accent-dark-tint"
                  title={selectedModel ? `No API key for ${selectedModel.providerId}. Pick another model` : 'Select a model'}
                >
                  <img src={modelIcon} alt="Model" className="w-5 h-5" />
                </button>
              )}

              {isBusy ? (
                <button
                  onClick={handleStop}
                  disabled={isCancelling}
                  className={`
                    pause-stop-button
                    w-10 h-10 rounded-full flex items-center justify-center
                    transition-colors duration-200 active:scale-95
                    ${isCancelling ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                    ${isDark ? 'bg-white' : 'bg-accent'}
                  `}
                >
                  <img src={SquareIcon} alt="Stop" className="w-3 h-3" />
                </button>
              ) : (
                <button
                  onClick={handleSend}
                  className={`
                    chat-submit-button
                    w-10 h-10 rounded-full flex items-center justify-center
                    transition-colors duration-200 active:scale-95
                    ${sendButtonBg}
                  `}
                >
                  <img src={currentArrowIcon} alt="Send" className="w-5 h-5" />
                </button>
              )}

            </div>

          </div>
          </div>

          {/* Local/Cloud strip — sits on the less-rounded extension layer below
              the curvy input box (same width, a touch lighter). Always present.
              When a cloud is connected it's an interactive Local/Cloud selector
              (locked once the chat has messages); otherwise it just shows Local. */}
          <div className="flex items-center gap-3 h-8 px-4 shrink-0 max-w-full">
            <div className="relative shrink-0">
              {cloudOnline ? (
                <>
                  <button
                    type="button"
                    onClick={() => { if (isSessionEmpty) setIsRuntimeMenuOpen((o) => !o); }}
                    disabled={!isSessionEmpty}
                    title={isSessionEmpty
                      ? 'Choose where this chat runs'
                      : `Running on ${runtime === 'cloud' ? 'Cloud' : 'Local'}, locked for this chat`}
                    className={`flex items-center gap-1.5 transition-opacity duration-200 ${
                      isSessionEmpty ? 'cursor-pointer hover:opacity-70' : 'cursor-default opacity-90'
                    }`}
                  >
                    <img
                      src={runtime === 'cloud' ? (isDark ? CloudWhite : CloudBlack) : (isDark ? LocalWhite : LocalBlack)}
                      alt={runtime === 'cloud' ? 'Cloud' : 'Local'}
                      className="w-4 h-4"
                    />
                    <span className="text-sm font-family-satoshi text-light-text-primary dark:text-white capitalize">
                      {runtime}
                    </span>
                    {isSessionEmpty && (
                      <svg className="w-3 h-3 shrink-0 text-light-text-secondary dark:text-dark-text-secondary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    )}
                  </button>

                  {isRuntimeMenuOpen && isSessionEmpty && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setIsRuntimeMenuOpen(false)} />
                      <div className={`absolute ${menuDropClass} left-0 z-50 min-w-36 rounded-xl py-1.5 px-1.5 shadow-lg border-[0.5px] bg-white dark:bg-[#212121] border-[#C0B6B6]/10 dark:border-[#3E3939]/10`}>
                        {(['local', 'cloud'] as const).map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => { setRuntime(opt); setIsRuntimeMenuOpen(false); }}
                            className={`w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi cursor-pointer text-[#3D3D3A] dark:text-white hover:bg-accent-tint dark:hover:bg-accent-dark-tint ${
                              runtime === opt ? 'bg-accent-tint dark:bg-accent-dark-surface' : ''
                            }`}
                          >
                            <img
                              src={opt === 'cloud' ? (isDark ? CloudWhite : CloudBlack) : (isDark ? LocalWhite : LocalBlack)}
                              alt={opt}
                              className="w-4 h-4"
                            />
                            <span className="capitalize flex-1 text-left">{opt}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </>
              ) : (
                <div
                  className="flex items-center gap-1.5 cursor-default opacity-90"
                  title="Running on Local"
                >
                  <img
                    src={isDark ? LocalWhite : LocalBlack}
                    alt="Local"
                    className="w-4 h-4"
                  />
                  <span className="text-sm font-family-satoshi text-light-text-primary dark:text-white capitalize">
                    local
                  </span>
                </div>
              )}
            </div>

            {/* Workspace folder selector — opens a dropdown of folders the user
                has connected before for one-click reconnect (no OS dialog), plus
                actions to pick a brand-new folder or disconnect the current one.
                min-w-0 + truncate let the name absorb width on narrow screens so
                the strip never overflows past the box edge. */}
            <div className="relative shrink-0 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (workspaceContext?.isInitializing || runtime === 'cloud') return;
                  setIsWorkspaceMenuOpen((o) => !o);
                }}
                disabled={!!workspaceContext?.isInitializing || runtime === 'cloud'}
                title={runtime === 'cloud'
                  ? "Workspace folders aren't available in Cloud mode"
                  : workspaceContext?.isInitializing
                    ? 'Connecting…'
                    : selectedFolder ? selectedFolder.name : 'Workspace'}
                className={`flex items-center gap-1.5 min-w-0 transition-opacity duration-200 ${
                  (workspaceContext?.isInitializing || runtime === 'cloud') ? 'cursor-default opacity-40' : 'cursor-pointer hover:opacity-70'
                }`}
              >
                <img
                  src={WorkspaceWhite}
                  alt="Workspace"
                  className="w-4 h-4 shrink-0"
                  style={isDark ? undefined : { filter: 'invert(1)' }}
                />
                <FadeClip className={`text-sm font-family-satoshi text-light-text-primary dark:text-white ${isMobile ? 'max-w-[110px]' : 'max-w-[180px]'}`}>
                  {workspaceContext?.isInitializing
                    ? <span className="shimmer-text">Connecting</span>
                    : selectedFolder ? selectedFolder.name : 'Workspace'}
                </FadeClip>
                <svg
                  className={`w-3 h-3 shrink-0 text-light-text-secondary dark:text-dark-text-secondary transition-transform duration-200 ${isWorkspaceMenuOpen ? 'rotate-180' : ''}`}
                  viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>

              {isWorkspaceMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsWorkspaceMenuOpen(false)} />
                  <div className={`absolute ${menuDropClass} left-0 z-50 w-60 max-h-80 flex flex-col rounded-xl py-1.5 px-1.5 shadow-lg border-[0.5px] bg-white dark:bg-[#212121] border-[#C0B6B6]/10 dark:border-[#3E3939]/10`}>
                    {recentFolders.length > 4 && (
                      <div className="px-1 pt-0.5 pb-1.5 shrink-0">
                        <input
                          value={folderSearch}
                          onChange={(e) => setFolderSearch(e.target.value)}
                          placeholder="Search folders"
                          autoFocus
                          className="w-full px-2.5 py-1.5 rounded-lg text-xs font-family-satoshi outline-none bg-black/[0.04] dark:bg-white/[0.06] text-[#3D3D3A] dark:text-white placeholder-[#3D3D3A]/50 dark:placeholder-white/40"
                        />
                      </div>
                    )}

                    <div className="overflow-y-auto custom-scrollbar min-h-0">
                      {filteredFolders.length === 0 ? (
                        <div className="px-2 py-2 text-xs font-family-satoshi text-[#3D3D3A]/60 dark:text-white/50">
                          {recentFolders.length === 0 ? 'No folders connected yet' : 'No matches'}
                        </div>
                      ) : (
                        filteredFolders.map((f) => {
                          const isActive = !!selectedFolder && normalizePath(selectedFolder.path) === normalizePath(f.path);
                          return (
                            <button
                              key={f.path}
                              type="button"
                              onClick={() => handleSelectRecentFolder(f)}
                              title={f.path}
                              className={`w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi cursor-pointer text-[#3D3D3A] dark:text-white hover:bg-accent-tint dark:hover:bg-accent-dark-tint ${
                                isActive ? 'bg-accent-tint dark:bg-accent-dark-surface' : ''
                              }`}
                            >
                              <img
                                src={WorkspaceWhite}
                                alt=""
                                className="w-4 h-4 shrink-0"
                                style={isDark ? undefined : { filter: 'invert(1)' }}
                              />
                              <span className="text-fade-clip flex-1 text-left">{f.name}</span>
                              {isActive && (
                                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
                                  <path d="M2 6.5L4.5 9L10 3.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>

                    <div className="my-1 h-px shrink-0 bg-[#C0B6B6]/15 dark:bg-[#3E3939]/40" />

                    <button
                      type="button"
                      onClick={handleConnectNewFolder}
                      className="w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi cursor-pointer text-[#3D3D3A] dark:text-white hover:bg-accent-tint dark:hover:bg-accent-dark-tint shrink-0"
                    >
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
                        <path d="M12 10v6M9 13h6" />
                      </svg>
                      <span>Connect new folder</span>
                    </button>

                    {selectedFolder && (
                      <button
                        type="button"
                        onClick={handleDisconnectFromMenu}
                        className="w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi cursor-pointer text-[#3D3D3A]/70 dark:text-white/60 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/10 shrink-0"
                      >
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
                          <path d="M9 13h6" />
                        </svg>
                        <span>Disconnect folder</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

        </div>
      </div>

      {/* Show setup actions only for channels the current user has not linked yet. */}
      {!isChatMode && !isMobile && (!whatsappConnected || !telegramLinked || !discordLinked) && (
        <div className="flex items-center justify-center gap-2.5 mt-3 z-10">
          {!whatsappConnected && (
            <button
              onClick={() => setShowWhatsAppQR(true)}
              className={`
                flex items-center justify-center gap-1.5 px-3 py-1.5 min-w-27.5 rounded-md cursor-pointer
                transition-colors duration-200 bg-transparent
                ${isDark
                  ? 'border border-white/15 hover:border-white/30 text-white'
                  : 'border border-black/15 hover:border-black/30 text-light-text-primary'
                }
              `}
            >
              <img src={WhatsAppIcon} alt="WhatsApp" className="w-4 h-4" />
              <span className="text-xs font-medium">Whatsapp</span>
            </button>
          )}
          {!telegramLinked && (
            <button
              onClick={() => setShowTelegramQR(true)}
              className={`
                flex items-center justify-center gap-1.5 px-3 py-1.5 min-w-27.5 rounded-md cursor-pointer
                transition-colors duration-200 bg-transparent
                ${isDark
                  ? 'border border-white/15 hover:border-white/30 text-white'
                  : 'border border-black/15 hover:border-black/30 text-light-text-primary'
                }
              `}
            >
              <img src={TelegramIcon} alt="Telegram" className="w-4 h-4" />
              <span className="text-xs font-medium">Telegram</span>
            </button>
          )}
          {!discordLinked && (
            <button
              onClick={() => setShowDiscordLink(true)}
              className={`
                flex items-center justify-center gap-1.5 px-3 py-1.5 min-w-27.5 rounded-md cursor-pointer
                transition-colors duration-200 bg-transparent
                ${isDark
                  ? 'border border-white/15 hover:border-white/30 text-white'
                  : 'border border-black/15 hover:border-black/30 text-light-text-primary'
                }
              `}
            >
              <img src={DiscordIcon} alt="Discord" className="w-4 h-4" />
              <span className="text-xs font-medium">Discord</span>
            </button>
          )}
        </div>
      )}

      {/* Portal the modals so local overflow and stacking contexts cannot clip them. */}
      {createPortal(
        <WhatsAppQRModal
          isOpen={showWhatsAppQR}
          onClose={() => setShowWhatsAppQR(false)}
          onConnected={() => {
            setWhatsappConnected(true);
            setShowWhatsAppQR(false);
            broadcastChannelsChanged();
            showToast("Connected");
          }}
        />,
        document.body
      )}
      {createPortal(
        <TelegramQRModal
          isOpen={showTelegramQR}
          onClose={() => setShowTelegramQR(false)}
          onConnected={() => {
            setTelegramLinked(true);
            setShowTelegramQR(false);
            broadcastChannelsChanged();
            showToast("Connected");
          }}
        />,
        document.body
      )}
      {createPortal(
        <DiscordLinkModal
          isOpen={showDiscordLink}
          onClose={() => setShowDiscordLink(false)}
          onConnected={() => {
            setDiscordLinked(true);
            setShowDiscordLink(false);
            broadcastChannelsChanged();
            showToast("Connected");
          }}
        />,
        document.body
      )}
      {toast && createPortal(
        <div className="fixed top-0 left-0 right-0 z-50 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in">
          <div
            className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
            style={toast.type === 'success' ? {
              backgroundColor: isDark ? 'rgba(22, 101, 52, 0.50)' : 'rgba(187, 247, 208, 0.45)',
              border: `1px solid ${isDark ? 'rgba(34, 197, 94, 0.50)' : 'rgba(74, 222, 128, 0.60)'}`,
              borderRadius: 10,
              color: isDark ? '#86efac' : '#15803d',
            } : {
              backgroundColor: isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)',
              border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
              borderRadius: 10,
              color: isDark ? '#fca5a5' : '#e07070',
            }}
          >
            <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              {toast.type === 'success'
                ? <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                : <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              }
            </svg>
            <span>{toast.message}</span>
            <button
              onClick={() => { setToast(null); if (toastTimer.current) clearTimeout(toastTimer.current); }}
              className="ml-2 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
};

export default memo(WelcomeInput);
