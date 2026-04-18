import { useState, useRef, useEffect, useCallback, memo} from 'react';
import { createPortal } from 'react-dom';
import { MODEL_PROVIDERS, displayModelName, GROUP_LABELS, getModelGroup, getAvailableImageGenOptions, getModelCapabilities, BrainIcon, EyeIcon, type ModelProvider } from '../chat/ModelSelectMenu';
import type { SelectedModel } from '../../types/cowork';

import ImageGenWhite from '../../assets/image-gen-white.svg';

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
  /** Optional: which model is the hardcoded default; rendered with a ★ badge. */
  defaultModelByProvider?: Record<string, string>;
  /** Optional: extra "Use default" entry below the model list. */
  onClearSelection?: () => void;

  // ── Live-Assist STT toggle (only set in live mode, only meaningful when
  //    a Deepgram key exists). ──
  /** True when the user has saved a Deepgram API key. Hides the toggle when false. */
  showSttToggle?: boolean;
  /** Current STT engine the backend is running, for the badge state. */
  currentSttEngine?: 'whisper' | 'deepgram' | null;
  /** Click handler — receives the new on/off intent. */
  onToggleStt?: (useDeepgram: boolean) => void;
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
  defaultModelByProvider,
  onClearSelection,
  showSttToggle,
  currentSttEngine,
  onToggleStt,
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

    // Horizontal: right if space, otherwise left
    const spaceRight = window.innerWidth - menuRect.right;
    if (spaceRight >= 192 + gap) {
      style.left = menuRect.right + gap;
    } else {
      style.left = Math.max(edgePad, menuRect.left - 192 - gap);
    }

    // Vertical: bottom-align with hovered row, but never overlap the title bar
    const titleBarHeight = 40;
    const bottomVal = window.innerHeight - rowRect.bottom;
    const availableHeight = window.innerHeight - bottomVal - titleBarHeight;
    if (availableHeight >= 80) {
      style.bottom = bottomVal;
      style.maxHeight = Math.min(288, availableHeight);
    } else {
      style.top = Math.max(titleBarHeight, rowRect.top);
      style.maxHeight = Math.min(288, window.innerHeight - rowRect.top - edgePad);
    }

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
  const baseProviders = customProviders ?? MODEL_PROVIDERS;
  const filteredProviders = customProviders
    ? customProviders
    : (availableProviderIds
        ? baseProviders.filter((p) => availableProviderIds.includes(p.id))
        : baseProviders);

  // Image-gen submenu only makes sense in normal mode.
  const imageGenOptions = customProviders ? [] : getAvailableImageGenOptions(availableProviderIds || []);
  const showImageGenSelector = imageGenOptions.length >= 2 && !!onSelectImageModel;

  const menuWidth = 176; // w-44 = 11rem = 176px
  const clampedLeft = Math.min(anchorRect.left, window.innerWidth - menuWidth - 8);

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

  if (filteredProviders.length === 0) {
    return (
      <>
      <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
      <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
        w-52 rounded-xl overflow-visible overlay-animate-in pointer-events-auto
        bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150
        border border-white/20 shadow-2xl p-4
      ">
        <p className="text-xs font-family-satoshi text-center text-white opacity-60">
          Add an API key in Settings to select a model
        </p>
      </div>
      </>
    );
  }

  // Single provider with models: show model list directly
  const singleProvider = filteredProviders.length === 1 ? filteredProviders[0] : null;
  if (singleProvider && singleProvider.models && singleProvider.models.length > 0) {
    return (
      <>
      <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
      <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
        w-48 rounded-xl overlay-animate-in pointer-events-auto
        bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150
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
            const caps = getModelCapabilities(model);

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
                  <span className="flex-1 truncate min-w-0">{displayModelName(model)}</span>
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
  const hoveredProviderData = (hoveredProvider && !isHoveringImageGen)
    ? filteredProviders.find(p => p.id === hoveredProvider)
    : null;
  const showSubMenu = hoveredProviderData?.models && hoveredProviderData.models.length > 0;

  const subMenuPortal = (showSubMenu || isHoveringImageGen) ? createPortal(
    <div
      data-overlay-submenu
      data-overlay-interactive
      style={subMenuStyle}
      className="
        rounded-xl flex flex-col py-1.5 px-1.5 shadow-2xl pointer-events-auto
        bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150
        border border-white/20 overflow-y-auto custom-scrollbar
      "
      onMouseEnter={() => keepHover(isHoveringImageGen ? '__image_gen__' : hoveredProviderData!.id)}
      onMouseLeave={clearHoverWithDelay}
    >
      {isHoveringImageGen ? (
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
              <img src={opt.darkIcon} alt={opt.name} className="w-4 h-4" />
              <span className="truncate">{opt.name}</span>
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
            const caps = getModelCapabilities(model);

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
                  <span className="flex-1 truncate min-w-0">{displayModelName(model)}</span>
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

  return (
    <>
    <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
    <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
      w-44 rounded-xl overflow-y-auto max-h-72 custom-scrollbar overlay-animate-in pointer-events-auto
      bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150
      border border-white/20 shadow-2xl
      flex flex-col py-1.5 px-1.5
    ">
      {/* Live-Assist STT toggle. Only renders when caller passed showSttToggle=true,
          which OverlayInputBox does only in live-assist mode AND when a Deepgram
          API key is present. */}
      {showSttToggle && onToggleStt && (
        <>
          <div className="px-2 pt-1 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-white/40 font-family-satoshi">
            Speech engine
          </div>
          <button
            onClick={() => {
              onToggleStt(currentSttEngine !== 'deepgram');
              onClose();
            }}
            className="w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi text-white hover:bg-white/10 cursor-pointer"
            title={currentSttEngine === 'deepgram' ? 'Disable Deepgram, use local Whisper' : 'Enable Deepgram for higher-accuracy STT'}
          >
            <span className="w-4 h-4 flex items-center justify-center text-[10px]">🎙</span>
            <span className="flex-1 text-left">
              {currentSttEngine === 'deepgram' ? 'Deepgram' : 'Whisper'}
            </span>
            <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${
              currentSttEngine === 'deepgram'
                ? 'bg-blue-500/30 text-blue-200'
                : 'bg-white/10 text-white/60'
            }`}>
              {currentSttEngine === 'deepgram' ? 'ON' : 'OFF'}
            </span>
          </button>
          <div className="my-1 border-t border-white/10" />
        </>
      )}

      {filteredProviders.map((provider) => {
        const icon = provider.darkIcon;
        const hasModels = provider.models && provider.models.length > 0;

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
              `}
            >
              <img src={icon} alt={provider.name} className="w-4 h-4" />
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
