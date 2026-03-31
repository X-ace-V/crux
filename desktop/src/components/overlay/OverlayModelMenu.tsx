import { useState, useRef, useEffect } from 'react';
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

  useEffect(() => {
    if (!isOpen) { setHoveredProvider(null); return; }

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  if (!isOpen || !anchorRect) return null;

  const filteredProviders = availableProviderIds
    ? MODEL_PROVIDERS.filter((p) => availableProviderIds.includes(p.id))
    : MODEL_PROVIDERS;

  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: anchorRect.left,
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

  // Multiple providers: show provider list with hover sub-menus
  return (
    <>
    <div className="fixed inset-0 z-10001 pointer-events-auto" data-overlay-interactive onClick={onClose} />
    <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
      w-44 rounded-xl overflow-visible overlay-animate-in pointer-events-auto
      backdrop-blur-2xl bg-black/60
      border border-white/20 shadow-2xl
      flex flex-col py-1.5 px-1.5
    ">
      {filteredProviders.map((provider, index) => {
        const icon = provider.darkIcon;
        const hasModels = provider.models && provider.models.length > 0;
        const isHovered = hoveredProvider === provider.id;
        const isFirst = index === 0;
        const isLast = index === filteredProviders.length - 1;
        const roundingClass = isFirst ? 'rounded-t-xl' : isLast ? 'rounded-b-xl' : '';

        return (
          <div
            key={provider.id}
            className="relative"
            onMouseEnter={() => setHoveredProvider(provider.id)}
            onMouseLeave={() => setHoveredProvider(null)}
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

            {hasModels && isHovered && (
              <div className="absolute left-full top-0 w-48 pl-1">
                <div className="
                  rounded-xl flex flex-col py-1.5 px-1.5 shadow-lg
                  backdrop-blur-2xl bg-black/60
                  border border-white/20 max-h-80 overflow-y-auto custom-scrollbar
                ">
                  {(() => {
                    let lastGroup: string | null = null;
                    return provider.models!.map((model) => {
                      const isSelected = selectedModel?.providerId === provider.id && selectedModel?.modelName === model;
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
                              onSelectModel({ providerId: provider.id, modelName: model });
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
              </div>
            )}
          </div>
        );
      })}
    </div>
    </>
  );
};

export default OverlayModelMenu;
