import { useState, useRef, useEffect, useCallback, memo} from 'react';
import { createPortal } from 'react-dom';
import { MODEL_PROVIDERS, displayModelName, GROUP_LABELS, getModelGroup, getAvailableImageGenOptions, resolveModelCapabilities, BrainIcon, EyeIcon, type ModelProvider } from '../chat/ModelSelectMenu';
import type { SelectedModel } from '../../types/workspace';

import ImageGenWhite from '../../assets/image-gen-white.svg';
import DeepgramIcon from '../../assets/deepgram.svg';
import { TTS_VOICES, DEFAULT_TTS_VOICE } from '../../lib/ttsVoices';
import FadeClip from '../common/FadeClip';

interface OverlayModelMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectModel: (selection: SelectedModel) => void;
  selectedModel?: SelectedModel | null;
  availableProviderIds?: string[];
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
  selectedImageModel?: string | null;
  onSelectImageModel?: (imageModelId: string) => void;
  /**
   * When provided, replaces the global MODEL_PROVIDERS list. Used by
   * Live Assist mode to render only the 5 supported providers + a curated
   * multimodal model subset. Image-gen submenu is suppressed when set.
   */
  customProviders?: ModelProvider[];
  /**
   * Extra providers appended to the cloud list in normal mode (not Live
   * Assist). Used to surface local (Ollama) providers — which aren't in the
   * static MODEL_PROVIDERS — so local models are selectable from the overlay.
   */
  extraProviders?: ModelProvider[];
  /** When true, hide models without vision (and providers left with none) — used
   *  by the overlay when screen-viewing/vision mode is on. */
  visionOnly?: boolean;
  /** Optional: which model is the hardcoded default; rendered with a ★ badge. */
  defaultModelByProvider?: Record<string, string>;
  /** Optional: extra "Use default" entry below the model list. */
  onClearSelection?: () => void;
  /**
   * Live Assist only: render a Deepgram entry whose hover submenu lists the
   * Aura TTS voices. selectedTtsVoice gets the highlight; picking one calls
   * onSelectTtsVoice.
   */
  selectedTtsVoice?: string | null;
  onSelectTtsVoice?: (voiceId: string) => void;
}

const OverlayModelMenu = ({
  isOpen,
  onClose,
  onSelectModel,
  selectedModel,
  availableProviderIds,
  anchorRect,
  direction,
  selectedImageModel,
  onSelectImageModel,
  customProviders,
  extraProviders,
  visionOnly,
  selectedTtsVoice,
  onSelectTtsVoice,
}: OverlayModelMenuProps) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [hoveredProvider, setHoveredProvider] = useState<string | null>(null);
  const [subMenuStyle, setSubMenuStyle] = useState<React.CSSProperties>({});
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverWithDelay = useCallback(() => {
    hoverTimeoutRef.current = setTimeout(() => setHoveredProvider(null), 100);
  }, []);

  const keepHover = useCallback((providerId: string) => {
    if (hoverTimeoutRef.current) { clearTimeout(hoverTimeoutRef.current); hoverTimeoutRef.current = null; }
    setHoveredProvider(providerId);
  }, []);

  const handleProviderHover = useCallback((providerId: string, e: React.MouseEvent<HTMLDivElement>) => {
    if (hoverTimeoutRef.current) { clearTimeout(hoverTimeoutRef.current); hoverTimeoutRef.current = null; }
    setHoveredProvider(providerId);
    const menuRect = menuRef.current?.getBoundingClientRect();
    const rowRect = e.currentTarget.getBoundingClientRect();
    if (!menuRect) return;

    const gap = 4;
    const edgePad = 8;

    const style: React.CSSProperties = {
      position: 'fixed',
      width: 192,
      zIndex: 10003,
    };

    // Horizontal: ALWAYS to the right of the menu. In the content-sized
    // overlay window the window itself grows to fit (OverlayRoot measures
    // [data-overlay-submenu] portals), so "no space on the right" is never
    // true in practice — flipping left only made submenus cover the menu.
    // Clamp against the physical screen as the one real limit.
    const screenW = window.screen?.availWidth || window.innerWidth;
    style.left = Math.min(menuRect.right + gap, screenW - 192 - edgePad);

    // Vertical: top-align with the hovered row and extend DOWN. The content
    // window grows to fit this submenu (it's a [data-overlay-submenu] portal),
    // so the real limit is the SCREEN bottom — not the small, growing window's
    // innerHeight. The old math sized it against the space ABOVE a top-of-list
    // row, which is tiny in the overlay, so only 2-3 models showed. Sizing
    // against the screen below lets it show ~9 (and never fewer than a few).
    const screenH = window.screen?.availHeight || window.innerHeight;
    const spaceBelow = screenH - (window.screenY + rowRect.top) - edgePad;
    style.top = rowRect.top;
    style.maxHeight = Math.min(288, spaceBelow);

    setSubMenuStyle(style);
  }, []);

  useEffect(() => {
    if (!isOpen) { setHoveredProvider(null); return; }

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (menuRef.current && !menuRef.current.contains(target)) {
        const closest = target.closest?.('[data-overlay-submenu]');
        if (!closest) onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  if (!isOpen || !anchorRect) return null;

  // customProviders (live-assist mode) wins over MODEL_PROVIDERS + availableProviderIds.
  // Normal mode appends extraProviders (local/Ollama) after the keyed cloud ones.
  const baseProviders = customProviders
    ? customProviders
    : [
        ...(availableProviderIds
          ? MODEL_PROVIDERS.filter((p) => availableProviderIds.includes(p.id))
          : MODEL_PROVIDERS),
        ...(extraProviders ?? []),
      ];

  // Vision mode (screen viewing): drop non-vision models and any provider left
  // with none, so only screen-readable models are selectable.
  const filteredProviders = visionOnly
    ? baseProviders
        .map((p) => p.models ? { ...p, models: p.models.filter((m) => resolveModelCapabilities(p, m).vision) } : p)
        .filter((p) => !p.models || p.models.length > 0)
    : baseProviders;

  // Image-gen submenu only makes sense in normal mode.
  const imageGenOptions = customProviders ? [] : getAvailableImageGenOptions(availableProviderIds || []);
  const showImageGenSelector = imageGenOptions.length >= 2 && !!onSelectImageModel;
  // Voice submenu (Live Assist): Deepgram entry listing the Aura TTS voices.
  const showTtsVoiceSelector = !!onSelectTtsVoice;
  const activeTtsVoice = selectedTtsVoice || DEFAULT_TTS_VOICE;

  const menuWidth = 176; // w-44 = 11rem = 176px
  // Clamp against the SCREEN, not the content window's own width. The window
  // content-sizes to fit this menu, so clamping to window.innerWidth feedback-
  // loops: the menu widens the window → innerWidth grows → the clamp lets the
  // menu slide further right → the window grows again, walking it to the edge.
  // window.screenX/availWidth are stable as the window grows (top-left fixed).
  const availW = window.screen?.availWidth || window.innerWidth;
  const maxLeft = availW - window.screenX - menuWidth - 8;
  const clampedLeft = Math.min(anchorRect.left, maxLeft);

  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: Math.max(8, clampedLeft),
    zIndex: 10002,
  };

  if (direction === 'above') {
    menuStyle.bottom = window.innerHeight - anchorRect.top + 8;
  } else {
    menuStyle.top = anchorRect.bottom + 8;
  }

  // Portal the menu to <body> so its `position: fixed` is relative to the
  // viewport, NOT the input pill — the pill carries a drag-offset `transform`,
  // and a transformed ancestor makes `fixed` children resolve against it,
  // which offset the menu by the drag amount (it looked detached from the pill).
  const portal = (node: React.ReactNode) => createPortal(node, document.body);

  if (filteredProviders.length === 0) {
    return portal(
      <>
      <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
      <div ref={menuRef} style={menuStyle} data-overlay-interactive data-overlay-submenu className="
        w-52 rounded-xl overflow-visible overlay-animate-in pointer-events-auto
        overlay-frost
        border border-white/20 shadow-2xl p-4
      ">
        <p className="text-xs font-family-satoshi text-center text-white opacity-60">
          Add an API key in Settings to select a model
        </p>
      </div>
      </>
    );
  }

  // Single provider with models: show model list directly. Skipped when the
  // voice selector is on — the provider-list layout is needed for the
  // Deepgram entry, and it handles a single provider fine via hover.
  const singleProvider = filteredProviders.length === 1 && !showTtsVoiceSelector ? filteredProviders[0] : null;
  if (singleProvider && singleProvider.models && singleProvider.models.length > 0) {
    return portal(
      <>
      <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
      <div ref={menuRef} style={menuStyle} data-overlay-interactive data-overlay-submenu className="
        w-48 rounded-xl overlay-animate-in pointer-events-auto
        overlay-frost
        border border-white/20 shadow-2xl
        flex flex-col py-1.5 px-1.5 max-h-72 overflow-y-auto custom-scrollbar
      ">
        {(() => {
          let lastGroup: string | null = null;
          return singleProvider.models.map((model) => {
            const isSelected = selectedModel?.providerId === singleProvider.id && selectedModel?.modelName === model;
            const group = getModelGroup(model);
            const showGroupHeader = group && group !== lastGroup;
            if (group) lastGroup = group;
            const caps = resolveModelCapabilities(singleProvider, model);

            return (
              <div key={model}>
                {showGroupHeader && (
                  <div className="px-2 pt-2 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-white/40 font-family-satoshi">
                    {GROUP_LABELS[group!] || group}
                  </div>
                )}
                <button
                  onClick={() => {
                    onSelectModel({ providerId: singleProvider.id, modelName: model });
                    onClose();
                  }}
                  className={`
                    w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer flex items-center gap-1
                    ${isSelected ? 'bg-white/10' : ''} text-white hover:bg-white/10
                  `}
                >
                  <FadeClip className="flex-1 min-w-0">{displayModelName(model)}</FadeClip>
                  {caps.reasoning && <BrainIcon />}
                  {caps.vision && <EyeIcon />}
                </button>
              </div>
            );
          });
        })()}
      </div>
      </>
    );
  }

  // Multiple providers: show provider list with hover sub-menus (portal for sub-menu)
  const isHoveringImageGen = hoveredProvider === '__image_gen__';
  const isHoveringTtsVoice = hoveredProvider === '__tts_voice__';
  const hoveredProviderData = (hoveredProvider && !isHoveringImageGen && !isHoveringTtsVoice)
    ? filteredProviders.find(p => p.id === hoveredProvider)
    : null;
  const showSubMenu = hoveredProviderData?.models && hoveredProviderData.models.length > 0;

  const subMenuPortal = (showSubMenu || isHoveringImageGen || isHoveringTtsVoice) ? createPortal(
    <div
      data-overlay-submenu
      data-overlay-interactive
      style={subMenuStyle}
      className="
        rounded-xl flex flex-col py-1.5 px-1.5 shadow-2xl pointer-events-auto
        overlay-frost
        border border-white/20 overflow-y-auto custom-scrollbar
      "
      onMouseEnter={() => keepHover(isHoveringImageGen ? '__image_gen__' : isHoveringTtsVoice ? '__tts_voice__' : hoveredProviderData!.id)}
      onMouseLeave={clearHoverWithDelay}
    >
      {isHoveringTtsVoice ? (
        TTS_VOICES.map((voice) => {
          const isSelected = activeTtsVoice === voice.id;
          const isDefault = voice.id === DEFAULT_TTS_VOICE;
          return (
            <button
              key={voice.id}
              onClick={() => {
                onSelectTtsVoice?.(voice.id);
                onClose();
              }}
              className={`
                w-full px-2 py-1.5 rounded-lg text-left font-family-satoshi transition-colors cursor-pointer
                ${isSelected ? 'bg-white/10' : ''} text-white hover:bg-white/10
              `}
            >
              <div className="flex items-center gap-1">
                <FadeClip className="flex-1 min-w-0 text-xs">{voice.name}{isDefault ? ' ★' : ''}</FadeClip>
                {isSelected && (
                  <svg className="w-3 h-3 shrink-0 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </div>
              <FadeClip as="div" className="text-[9px] text-white/45">{voice.tagline}</FadeClip>
            </button>
          );
        })
      ) : isHoveringImageGen ? (
        imageGenOptions.map((opt) => {
          const isSelected = selectedImageModel === opt.id;
          return (
            <button
              key={opt.id}
              onClick={() => {
                onSelectImageModel?.(opt.id);
                onClose();
              }}
              className={`
                w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 text-left text-xs font-family-satoshi transition-colors cursor-pointer
                ${isSelected ? 'bg-white/10' : ''} text-white hover:bg-white/10
              `}
            >
              <img src={opt.darkIcon} alt={opt.name} className="w-4 h-4 shrink-0" />
              <FadeClip className="flex-1 min-w-0">{opt.name}</FadeClip>
            </button>
          );
        })
      ) : (
        (() => {
          let lastGroup: string | null = null;
          return hoveredProviderData!.models!.map((model) => {
            const isSelected = selectedModel?.providerId === hoveredProviderData!.id && selectedModel?.modelName === model;
            const group = getModelGroup(model);
            const showGroupHeader = group && group !== lastGroup;
            if (group) lastGroup = group;
            const caps = resolveModelCapabilities(hoveredProviderData!, model);

            return (
              <div key={model}>
                {showGroupHeader && (
                  <div className="px-2 pt-2 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-white/40 font-family-satoshi">
                    {GROUP_LABELS[group!] || group}
                  </div>
                )}
                <button
                  onClick={() => {
                    onSelectModel({ providerId: hoveredProviderData!.id, modelName: model });
                    onClose();
                  }}
                  className={`
                    w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer flex items-center gap-1
                    ${isSelected ? 'bg-white/10' : ''} text-white hover:bg-white/10
                  `}
                >
                  <FadeClip className="flex-1 min-w-0">{displayModelName(model)}</FadeClip>
                  {caps.reasoning && <BrainIcon />}
                  {caps.vision && <EyeIcon />}
                </button>
              </div>
            );
          });
        })()
      )}
    </div>,
    document.body,
  ) : null;

  return portal(
    <>
    <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
    <div ref={menuRef} style={menuStyle} data-overlay-interactive data-overlay-submenu className="
      w-44 rounded-xl overflow-y-auto max-h-72 custom-scrollbar overlay-animate-in pointer-events-auto
      overlay-frost
      border border-white/20 shadow-2xl
      flex flex-col py-1.5 px-1.5
    ">
      {filteredProviders.map((provider) => {
        const icon = provider.darkIcon;
        const hasModels = provider.models && provider.models.length > 0;
        // Persistently mark the provider the current selection belongs to, so
        // the active provider reads as selected even before the mouse hovers a
        // row (otherwise the first row just looks chosen).
        const isActiveProvider = provider.id === selectedModel?.providerId;

        return (
          <div
            key={provider.id}
            className="relative"
            onMouseEnter={(e) => hasModels ? handleProviderHover(provider.id, e) : keepHover(provider.id)}
            onMouseLeave={clearHoverWithDelay}
          >
            <button
              onClick={() => {
                if (!hasModels) {
                  onSelectModel({ providerId: provider.id, modelName: provider.name });
                  onClose();
                }
              }}
              className={`
                w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
                text-white hover:bg-white/10 cursor-pointer
                ${isActiveProvider ? 'bg-white/10' : ''}
              `}
            >
              {/* opencode's glyph has no internal padding, so it reads larger than
                  the other provider icons at the same box — nudge it down a touch. */}
              <img src={icon} alt={provider.name} className={provider.id.startsWith('opencode') ? 'w-3 h-3' : 'w-4 h-4'} />
              <span className="flex-1 text-left">{provider.name}</span>
              {hasModels && (
                <svg className="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              )}
            </button>
          </div>
        );
      })}

      {/* Voice entry (Live Assist) — Deepgram Aura voices for spoken replies */}
      {showTtsVoiceSelector && (
        <div
          className="relative"
          onMouseEnter={(e) => handleProviderHover('__tts_voice__', e)}
          onMouseLeave={clearHoverWithDelay}
        >
          <button
            className={`
              w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
              text-white hover:bg-white/10 cursor-pointer
            `}
          >
            <img src={DeepgramIcon} alt="Deepgram" className="w-4 h-4 rounded" />
            <span className="flex-1 text-left">Voice</span>
            <svg className="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}

      {/* Image Gen entry */}
      {showImageGenSelector && (
        <div
          className="relative"
          onMouseEnter={(e) => handleProviderHover('__image_gen__', e)}
          onMouseLeave={clearHoverWithDelay}
        >
          <button
            className={`
              w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
              text-white hover:bg-white/10 cursor-pointer
            `}
          >
            <img src={ImageGenWhite} alt="Image Gen" className="w-4 h-4" />
            <span className="flex-1 text-left">Image Gen</span>
            <svg className="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}
    </div>
    {subMenuPortal}
    </>
  );
};

export default memo(OverlayModelMenu);
