import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { MODEL_PROVIDERS, displayModelName, GROUP_LABELS, getModelGroup } from '../chat/ModelSelectMenu';
import type { SelectedModel } from '../../types/cowork';

interface OverlayModelMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectModel: (selection: SelectedModel) => void;
  selectedModel?: SelectedModel | null;
  availableProviderIds?: string[];
  anchorRect: DOMRect | null;
  direction: 'above' | 'below';
}

const OverlayModelMenu = ({
  isOpen,
  onClose,
  onSelectModel,
  selectedModel,
  availableProviderIds,
  anchorRect,
  direction,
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

    const subWidth = 196;
    const gap = 4;
    const edgePad = 8;
    const spaceRight = window.innerWidth - menuRect.right;

    const style: React.CSSProperties = {
      position: 'fixed',
      width: 192,
      zIndex: 10003,
    };

    if (spaceRight >= subWidth + gap) {
      style.left = menuRect.right + gap;
    } else {
      style.left = menuRect.left - subWidth - gap;
    }
    style.left = Math.max(edgePad, Math.min(style.left as number, window.innerWidth - 192 - edgePad));

    const maxH = Math.min(320, window.innerHeight - edgePad * 2);
    const rowCenter = rowRect.top + rowRect.height / 2;
    let top = rowCenter - maxH / 2;
    if (top + maxH > window.innerHeight - edgePad) {
      top = window.innerHeight - edgePad - maxH;
    }
    top = Math.max(edgePad, top);
    style.top = top;
    style.maxHeight = Math.min(maxH, window.innerHeight - top - edgePad);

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

  const filteredProviders = availableProviderIds
    ? MODEL_PROVIDERS.filter((p) => availableProviderIds.includes(p.id))
    : MODEL_PROVIDERS;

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
        backdrop-blur-2xl bg-black/60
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
        backdrop-blur-2xl bg-black/60
        border border-white/20 shadow-2xl
        flex flex-col py-1.5 px-1.5 max-h-80 overflow-y-auto custom-scrollbar
      ">
        {(() => {
          let lastGroup: string | null = null;
          return singleProvider.models.map((model) => {
            const isSelected = selectedModel?.providerId === singleProvider.id && selectedModel?.modelName === model;
            const group = getModelGroup(model);
            const showGroupHeader = group && group !== lastGroup;
            if (group) lastGroup = group;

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
                    w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer
                    ${isSelected ? 'bg-white/10' : ''} text-white hover:bg-white/10
                  `}
                >
                  {displayModelName(model)}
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
  const hoveredProviderData = hoveredProvider
    ? filteredProviders.find(p => p.id === hoveredProvider)
    : null;
  const showSubMenu = hoveredProviderData?.models && hoveredProviderData.models.length > 0;

  const subMenuPortal = showSubMenu ? createPortal(
    <div
      data-overlay-submenu
      data-overlay-interactive
      style={subMenuStyle}
      className="
        rounded-xl flex flex-col py-1.5 px-1.5 shadow-2xl pointer-events-auto
        backdrop-blur-2xl bg-black/60
        border border-white/20 overflow-y-auto custom-scrollbar
      "
      onMouseEnter={() => keepHover(hoveredProviderData!.id)}
      onMouseLeave={clearHoverWithDelay}
    >
      {(() => {
        let lastGroup: string | null = null;
        return hoveredProviderData!.models!.map((model) => {
          const isSelected = selectedModel?.providerId === hoveredProviderData!.id && selectedModel?.modelName === model;
          const group = getModelGroup(model);
          const showGroupHeader = group && group !== lastGroup;
          if (group) lastGroup = group;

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
                  w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer
                  ${isSelected ? 'bg-white/10' : ''} text-white hover:bg-white/10
                `}
              >
                {displayModelName(model)}
              </button>
            </div>
          );
        });
      })()}
    </div>,
    document.body,
  ) : null;

  return (
    <>
    <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
    <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
      w-44 rounded-xl overflow-visible overlay-animate-in pointer-events-auto
      backdrop-blur-2xl bg-black/60
      border border-white/20 shadow-2xl
      flex flex-col py-1.5 px-1.5
    ">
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
    </div>
    {subMenuPortal}
    </>
  );
};

export default OverlayModelMenu;
