import { useState, useRef, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { MODEL_PROVIDERS } from '../chat/ModelSelectMenu';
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
  const { theme } = useTheme();
  const isDark = theme === 'dark';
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

  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-white/10' : 'hover:bg-white/30';
  const hoverBg = isDark ? 'bg-white/10' : 'bg-white/30';

  if (filteredProviders.length === 0) {
    return (
      <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
        w-52 rounded-xl overflow-visible overlay-animate-in pointer-events-auto
        backdrop-blur-2xl bg-white/15 dark:bg-[#1a1a1a]/80
        border border-white/20 dark:border-white/10 shadow-2xl p-4
      ">
        <p className={`text-xs font-family-satoshi text-center ${textColor} opacity-60`}>
          Add an API key in Settings to select a model
        </p>
      </div>
    );
  }

  return (
    <div ref={menuRef} style={menuStyle} data-overlay-interactive className="
      w-44 rounded-xl overflow-visible overlay-animate-in pointer-events-auto
      backdrop-blur-2xl bg-white/15 dark:bg-[#1a1a1a]/80
      border border-white/20 dark:border-white/10 shadow-2xl
      flex flex-col
    ">
      {filteredProviders.map((provider, index) => {
        const icon = isDark ? provider.darkIcon : provider.lightIcon;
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
                w-full px-3 py-1.5 flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
                ${textColor} ${hoverColor} cursor-pointer ${roundingClass}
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
                  rounded-xl overflow-hidden flex flex-col shadow-lg
                  backdrop-blur-2xl bg-white/15 dark:bg-[#1a1a1a]/80
                  border border-white/20 dark:border-white/10
                ">
                  {provider.models!.map((model, mIndex) => {
                    const isSelected = selectedModel?.providerId === provider.id && selectedModel?.modelName === model;
                    const mFirst = mIndex === 0;
                    const mLast = mIndex === provider.models!.length - 1;
                    const mRounding = mFirst ? 'rounded-t-xl' : mLast ? 'rounded-b-xl' : '';

                    return (
                      <button
                        key={model}
                        onClick={() => {
                          onSelectModel({ providerId: provider.id, modelName: model });
                          onClose();
                        }}
                        className={`
                          w-full px-3 py-1.5 text-left text-xs font-family-satoshi transition-colors cursor-pointer
                          ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor} ${mRounding}
                        `}
                      >
                        {model}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default OverlayModelMenu;
