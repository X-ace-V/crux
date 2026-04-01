import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../context/ThemeContext';
import useIsMobile from '../../hooks/useIsMobile';

import OpenAIWhite from '../../assets/openai-white.svg';
import OpenAIBlack from '../../assets/openai-black.svg';
import Claude from '../../assets/claude.svg';
import Gemini from '../../assets/gemini.svg';
import GrokWhite from '../../assets/grok-white.svg';
import GrokBlack from '../../assets/grok-black.svg';
import GroqWhite from '../../assets/groq-white.svg';
import GroqBlack from '../../assets/groq-black.svg';
import OpenRouterWhite from '../../assets/openrouter-white.svg';
import OpenRouterBlack from '../../assets/openrouter-black.svg';
import ImageGenWhite from '../../assets/image-gen-white.svg';
import ImageGenBlack from '../../assets/image-gen-black.svg';
import BflWhite from '../../assets/bfl-white.svg';
import BflBlack from '../../assets/bfl-black.svg';
import Seedream from '../../assets/seedream.svg';

export interface ModelProvider {
  id: string;
  name: string;
  darkIcon: string;
  lightIcon: string;
  models?: string[];
}

export const MODEL_PROVIDERS: ModelProvider[] = [
  {
    id: 'openai', name: 'Open AI', darkIcon: OpenAIWhite, lightIcon: OpenAIBlack,
    models: [
      'gpt-5.3-codex', 'gpt-5.2', 'gpt-5.2-pro', 'gpt-5.2-codex',
      'gpt-5.1', 'gpt-5.1-codex', 'gpt-5.1-codex-max', 'gpt-5.1-codex-mini',
      'gpt-5', 'gpt-5-codex', 'gpt-5-pro',
    ],
  },
  {
    id: 'anthropic', name: 'Anthropic', darkIcon: Claude, lightIcon: Claude,
    models: [
      'claude-opus-4-6', 'claude-sonnet-4-6', 'claude-opus-4.5',
      'claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1',
      'claude-opus-4', 'claude-sonnet-4',
    ],
  },
  {
    id: 'google', name: 'Google', darkIcon: Gemini, lightIcon: Gemini,
    models: [
      'gemini-3.1-pro-preview', 'gemini-3-pro-preview', 'gemini-3-flash-preview',
      'gemini-2.5-pro', 'gemini-2.5-flash',
    ],
  },
  {
    id: 'grok', name: 'Grok', darkIcon: GrokWhite, lightIcon: GrokBlack,
    models: ['grok-4', 'grok-code-fast-1', 'grok-4-fast', 'grok-4.1-fast'],
  },
  {
    id: 'groq', name: 'Groq', darkIcon: GroqWhite, lightIcon: GroqBlack,
    models: [
      'meta-llama/llama-4-maverick-17b-128e-instruct',
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'llama-3.3-70b-versatile', 'llama-3.1-8b-instant',
      'deepseek-r1-distill-llama-70b', 'gemma2-9b-it',
      'qwen-qwq-32b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b',
    ],
  },
  {
    id: 'openrouter', name: 'OpenRouter', darkIcon: OpenRouterWhite, lightIcon: OpenRouterBlack,
    models: [
      'openai/gpt-5.4-pro', 'openai/gpt-5.4', 'openai/gpt-5.3-chat', 'openai/gpt-5.3-codex',
      'openai/gpt-5.2-codex', 'openai/gpt-5.2-chat', 'openai/gpt-5.2-pro', 'openai/gpt-5.2',
      'openai/gpt-5.1-codex-max', 'openai/gpt-5.1-chat', 'openai/gpt-5.1',
      'openai/gpt-5-chat', 'openai/gpt-5', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b',
      'google/gemini-3.1-flash-lite-preview', 'google/gemini-3.1-pro-preview', 'google/gemini-3-flash-preview',
      'anthropic/claude-sonnet-4.6', 'anthropic/claude-opus-4.6', 'anthropic/claude-opus-4.5',
      'anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.5',
      'x-ai/grok-4.1-fast', 'x-ai/grok-4-fast', 'x-ai/grok-code-fast-1', 'x-ai/grok-4',
      'deepseek/deepseek-v3.2',
      'z-ai/glm-5-turbo', 'z-ai/glm-5', 'z-ai/glm-4.7',
      'moonshotai/kimi-k2.5',
      'qwen/qwen3.5-9b', 'qwen/qwen3.5-35b-a3b', 'qwen/qwen3.5-27b',
      'qwen/qwen3.5-122b-a10b', 'qwen/qwen3.5-plus-02-15', 'qwen/qwen3.5-397b-a17b',
      'minimax/minimax-m2.7', 'minimax/minimax-m2.5',
    ],
  },
];

import type { SelectedModel } from '../../types/cowork';

// --- Image Generation Model Options ---

export interface ImageGenOption {
  id: string;       // 'gemini' | 'openai'
  name: string;
  darkIcon: string;
  lightIcon: string;
  /** Available when ANY of these provider keys are configured */
  requiredProviders: string[];
}

export const IMAGE_GEN_OPTIONS: ImageGenOption[] = [
  {
    id: 'gemini',
    name: 'Gemini Image Gen',
    darkIcon: Gemini,
    lightIcon: Gemini,
    requiredProviders: ['google', 'openrouter'],
  },
  {
    id: 'openai',
    name: 'OpenAI Image Gen',
    darkIcon: OpenAIWhite,
    lightIcon: OpenAIBlack,
    requiredProviders: ['openai', 'openrouter'],
  },
  {
    id: 'flux-klein',
    name: 'FLUX.2 Klein',
    darkIcon: BflWhite,
    lightIcon: BflBlack,
    requiredProviders: ['openrouter'],
  },
  {
    id: 'flux-max',
    name: 'FLUX.2 Max',
    darkIcon: BflWhite,
    lightIcon: BflBlack,
    requiredProviders: ['openrouter'],
  },
  {
    id: 'flux-flex',
    name: 'FLUX.2 Flex',
    darkIcon: BflWhite,
    lightIcon: BflBlack,
    requiredProviders: ['openrouter'],
  },
  {
    id: 'seedream',
    name: 'Seedream 4.5',
    darkIcon: Seedream,
    lightIcon: Seedream,
    requiredProviders: ['openrouter'],
  },
];

/** Given available provider IDs, return which image gen options the user can access */
export const getAvailableImageGenOptions = (providerIds: string[]): ImageGenOption[] =>
  IMAGE_GEN_OPTIONS.filter((opt) => opt.requiredProviders.some((p) => providerIds.includes(p)));

/** Strip provider prefix (e.g. "meta-llama/") and ":free" suffix for display */
export const displayModelName = (model: string): string => {
  let name = model;
  if (name.includes('/')) name = name.split('/').pop()!;
  if (name.endsWith(':free')) name = name.slice(0, -5);
  return name;
};

/** Group prefix display names for OpenRouter sub-providers */
export const GROUP_LABELS: Record<string, string> = {
  openai: 'OpenAI', google: 'Google', anthropic: 'Anthropic',
  'x-ai': 'Grok', deepseek: 'DeepSeek', 'z-ai': 'ZhipuAI',
  moonshotai: 'Moonshot', qwen: 'Qwen', minimax: 'MiniMax',
  'meta-llama': 'Meta Llama', mistralai: 'Mistral',
};

/** Extract group prefix from a model ID (e.g. "openai/gpt-5" → "openai") */
export const getModelGroup = (model: string): string | null =>
  model.includes('/') ? model.split('/')[0] : null;

interface ModelSelectMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectModel: (selection: SelectedModel) => void;
  selectedModel?: SelectedModel | null;
  availableProviderIds?: string[];
  selectedImageModel?: string | null;
  onSelectImageModel?: (imageModelId: string) => void;
}

const ModelSelectMenu = ({ isOpen, onClose, onSelectModel, selectedModel, availableProviderIds, selectedImageModel, onSelectImageModel }: ModelSelectMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isMobile = useIsMobile();
  const menuRef = useRef<HTMLDivElement>(null);
  const [hoveredProvider, setHoveredProvider] = useState<string | null>(null);
  const [activeProvider, setActiveProvider] = useState<string | null>(null);
  const [subMenuStyle, setSubMenuStyle] = useState<React.CSSProperties>({});
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverWithDelay = useCallback(() => {
    hoverTimeoutRef.current = setTimeout(() => setHoveredProvider(null), 100);
  }, []);

  const keepHover = useCallback((providerId: string) => {
    if (hoverTimeoutRef.current) { clearTimeout(hoverTimeoutRef.current); hoverTimeoutRef.current = null; }
    setHoveredProvider(providerId);
  }, []);

  // Calculate sub-menu position (fixed) based on the hovered row's viewport rect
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
      width: 208,
      zIndex: 9999,
    };

    // Horizontal: to the right if space, otherwise to the left
    const spaceRight = window.innerWidth - menuRect.right;
    if (spaceRight >= 208 + gap) {
      style.left = menuRect.right + gap;
    } else {
      style.left = Math.max(edgePad, menuRect.left - 208 - gap);
    }

    // Vertical: bottom-align with hovered row, but clamp to viewport
    const bottomVal = window.innerHeight - rowRect.bottom;
    const availableHeight = window.innerHeight - bottomVal - edgePad;
    if (availableHeight >= 80) {
      style.bottom = bottomVal;
      style.maxHeight = Math.min(320, availableHeight);
    } else {
      style.top = Math.max(edgePad, rowRect.top);
      style.maxHeight = Math.min(320, window.innerHeight - rowRect.top - edgePad);
    }

    setSubMenuStyle(style);
  }, []);

  // Click-outside handler for desktop dropdown (accounts for portal sub-menu)
  useEffect(() => {
    if (!isOpen || isMobile) return;

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) {
        const closest = (e.target as HTMLElement).closest?.('[data-model-submenu]');
        if (!closest) onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, isMobile, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setHoveredProvider(null);
      setActiveProvider(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]/10' : 'border-[#C0B6B6]/10';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-accent-dark-tint' : 'hover:bg-accent-tint';
  const hoverBg = isDark ? 'bg-accent-dark-surface' : 'bg-accent-tint';

  // Filter to only providers that have a key configured
  const filteredProviders = availableProviderIds
    ? MODEL_PROVIDERS.filter((p) => availableProviderIds.includes(p.id))
    : MODEL_PROVIDERS;

  // Image gen options: only show selector when 2+ options available
  const imageGenOptions = getAvailableImageGenOptions(availableProviderIds || []);
  const showImageGenSelector = imageGenOptions.length >= 2 && !!onSelectImageModel;

  // Empty state
  if (filteredProviders.length === 0) {
    if (isMobile) {
      return (
        <>
          <div className="fixed inset-0 bg-black/50 z-70" onClick={onClose} />
          <div className={`
            fixed bottom-0 left-0 right-0 z-75 rounded-t-2xl overflow-hidden
            ${containerBg} border-t-[0.5px] ${borderColor} animate-slide-up
          `}>
            <div className="flex justify-center pt-3 pb-1">
              <div className={`w-10 h-1 rounded-full ${isDark ? 'bg-white/20' : 'bg-black/20'}`} />
            </div>
            <div className="px-4 py-6 pb-10">
              <p className={`text-sm font-family-satoshi text-center ${textColor} opacity-60`}>
                Add an API key in Settings to select a model
              </p>
            </div>
          </div>
        </>
      );
    }

    return (
      <div ref={menuRef} className={`
        absolute bottom-15 right-0 w-52 z-50 rounded-xl overflow-visible
        flex flex-col shadow-lg border-[0.5px] p-4
        ${containerBg} ${borderColor}
      `}>
        <p className={`text-xs font-family-satoshi text-center ${textColor} opacity-60`}>
          Add an API key in Settings to select a model
        </p>
      </div>
    );
  }

  // --- Mobile: bottom sheet with two-level tap navigation ---
  if (isMobile) {
    const singleProvider = filteredProviders.length === 1 ? filteredProviders[0] : null;

    const isImageGenView = activeProvider === '__image_gen__';
    const currentProvider = (activeProvider && !isImageGenView)
      ? filteredProviders.find(p => p.id === activeProvider) || null
      : singleProvider;

    const showModels = !isImageGenView && currentProvider && currentProvider.models && currentProvider.models.length > 0;
    const showProviders = !showModels && !isImageGenView;

    return (
      <>
        <div className="fixed inset-0 bg-black/50 z-70" onClick={onClose} />

        <div className={`
          fixed bottom-0 left-0 right-0 z-75 rounded-t-2xl overflow-hidden
          ${containerBg} border-t-[0.5px] ${borderColor} animate-slide-up
        `}>
          {/* Handle bar */}
          <div className="flex justify-center pt-3 pb-1">
            <div className={`w-10 h-1 rounded-full ${isDark ? 'bg-white/20' : 'bg-black/20'}`} />
          </div>

          {/* Header */}
          <div className="flex items-center justify-between px-4 pb-2">
            <div className="flex items-center gap-2">
              {/* Back button (when viewing models or image gen options with multiple providers) */}
              {(showModels || isImageGenView) && !singleProvider && (
                <button
                  onClick={() => setActiveProvider(null)}
                  className="p-1 cursor-pointer opacity-60 hover:opacity-100 transition-opacity"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" className={textColor}>
                    <path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
              {showModels && (
                <img
                  src={isDark ? currentProvider!.darkIcon : currentProvider!.lightIcon}
                  alt=""
                  className="w-5 h-5"
                />
              )}
              {isImageGenView && (
                <img
                  src={isDark ? ImageGenWhite : ImageGenBlack}
                  alt=""
                  className="w-5 h-5"
                />
              )}
              <span className={`text-sm font-medium font-family-satoshi ${textColor}`}>
                {isImageGenView ? 'Image Generation' : showModels ? currentProvider!.name : 'Select Provider'}
              </span>
            </div>
            <button onClick={onClose} className="p-1 cursor-pointer opacity-60 hover:opacity-100 transition-opacity">
              <svg width="16" height="16" viewBox="0 0 16 16" className={textColor}>
                <line stroke="currentColor" strokeWidth="1.5" x1="2" y1="2" x2="14" y2="14" />
                <line stroke="currentColor" strokeWidth="1.5" x1="14" y1="2" x2="2" y2="14" />
              </svg>
            </button>
          </div>

          {/* Divider */}
          <div className={`border-b-[0.5px] ${borderColor}`} />

          {/* Content */}
          <div className="max-h-[60vh] overflow-y-auto custom-scrollbar pb-6">
            {isImageGenView ? (
              /* Image Generation Model List */
              imageGenOptions.map((opt) => {
                const isSelected = selectedImageModel === opt.id;
                const icon = isDark ? opt.darkIcon : opt.lightIcon;
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      onSelectImageModel?.(opt.id);
                      onClose();
                    }}
                    className={`
                      w-full px-4 py-3 rounded-lg flex items-center gap-3 text-left text-sm font-family-satoshi transition-colors cursor-pointer
                      ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                    `}
                  >
                    <img src={icon} alt={opt.name} className="w-5 h-5" />
                    <span>{opt.name}</span>
                  </button>
                );
              })
            ) : showProviders ? (
              /* Provider List */
              <>
                {filteredProviders.map((provider) => {
                  const icon = isDark ? provider.darkIcon : provider.lightIcon;
                  const hasModels = provider.models && provider.models.length > 0;

                  return (
                    <button
                      key={provider.id}
                      onClick={() => {
                        if (hasModels) {
                          setActiveProvider(provider.id);
                        } else {
                          onSelectModel({ providerId: provider.id, modelName: provider.name });
                          onClose();
                        }
                      }}
                      className={`
                        w-full px-4 py-3 rounded-lg flex items-center gap-3 transition-colors text-sm font-family-satoshi
                        ${textColor} ${hoverColor} cursor-pointer
                      `}
                    >
                      <img src={icon} alt={provider.name} className="w-5 h-5" />
                      <span className="flex-1 text-left">{provider.name}</span>
                      {hasModels && (
                        <svg className="w-4 h-4 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                      )}
                    </button>
                  );
                })}

                {/* Image Generation entry */}
                {showImageGenSelector && (
                  <>
                    <button
                      onClick={() => setActiveProvider('__image_gen__')}
                      className={`
                        w-full px-4 py-3 rounded-lg flex items-center gap-3 transition-colors text-sm font-family-satoshi
                        ${textColor} ${hoverColor} cursor-pointer
                      `}
                    >
                      <img src={isDark ? ImageGenWhite : ImageGenBlack} alt="Image Generation" className="w-5 h-5" />
                      <span className="flex-1 text-left">Image Generation</span>
                      <svg className="w-4 h-4 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  </>
                )}
              </>
            ) : (
              /* Model List — with group headers for providers like OpenRouter */
              (() => {
                let lastGroup: string | null | undefined = undefined;
                return currentProvider!.models!.map((model) => {
                  const isSelected = selectedModel?.providerId === currentProvider!.id && selectedModel?.modelName === model;
                  const group = getModelGroup(model);
                  const showHeader = group !== null && group !== lastGroup;
                  lastGroup = group;

                  return (
                    <div key={model}>
                      {showHeader && (
                        <div className={`px-4 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider font-family-satoshi ${textColor} opacity-40`}>
                          {GROUP_LABELS[group!] || group}
                        </div>
                      )}
                      <button
                        onClick={() => {
                          onSelectModel({ providerId: currentProvider!.id, modelName: model });
                          onClose();
                        }}
                        className={`
                          w-full px-4 py-3 rounded-lg text-left text-sm font-family-satoshi transition-colors cursor-pointer
                          ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                        `}
                      >
                        {displayModelName(model)}
                      </button>
                    </div>
                  );
                });
              })()
            )}
          </div>
        </div>
      </>
    );
  }

  // --- Desktop/Tablet: absolute dropdown ---
  const providerCount = filteredProviders.length;
  const singleProvider = providerCount === 1 ? filteredProviders[0] : null;

  // Single provider: show model list directly
  if (singleProvider && singleProvider.models && singleProvider.models.length > 0) {
    let lastGroupSingle: string | null | undefined = undefined;
    return (
      <div ref={menuRef} className={`
        absolute bottom-15 right-0 w-52 z-50 rounded-xl overflow-hidden overflow-y-auto max-h-80 custom-scrollbar
        flex flex-col py-1.5 px-1.5 shadow-lg border-[0.5px]
        ${containerBg} ${borderColor}
      `}>
        {singleProvider.models.map((model) => {
          const isSelected = selectedModel?.providerId === singleProvider.id && selectedModel?.modelName === model;
          const group = getModelGroup(model);
          const showHeader = group !== null && group !== lastGroupSingle;
          lastGroupSingle = group;

          return (
            <div key={model}>
              {showHeader && (
                <div className={`px-2 pt-2.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider font-family-satoshi ${textColor} opacity-40`}>
                  {GROUP_LABELS[group!] || group}
                </div>
              )}
              <button
                onClick={() => {
                  onSelectModel({ providerId: singleProvider.id, modelName: model });
                  onClose();
                }}
                className={`
                  w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer truncate
                  ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                `}
                title={model}
              >
                {displayModelName(model)}
              </button>
            </div>
          );
        })}
      </div>
    );
  }

  // Multiple providers: hover sub-menus
  // Render the sub-menu via portal so it escapes any overflow/positioning context
  const isHoveringImageGen = hoveredProvider === '__image_gen__';
  const hoveredProviderData = (hoveredProvider && !isHoveringImageGen)
    ? filteredProviders.find(p => p.id === hoveredProvider)
    : null;
  const showSubMenu = hoveredProviderData?.models && hoveredProviderData.models.length > 0;

  const subMenuPortal = (showSubMenu || isHoveringImageGen) ? createPortal(
    <div
      data-model-submenu
      style={subMenuStyle}
      className={`
        rounded-xl overflow-hidden overflow-y-auto flex flex-col py-1.5 px-1.5 shadow-lg border-[0.5px] custom-scrollbar
        ${containerBg} ${borderColor}
      `}
      onMouseEnter={() => keepHover(isHoveringImageGen ? '__image_gen__' : hoveredProviderData!.id)}
      onMouseLeave={clearHoverWithDelay}
    >
      {isHoveringImageGen ? (
        /* Image gen model options */
        imageGenOptions.map((opt) => {
          const isSelected = selectedImageModel === opt.id;
          const optIcon = isDark ? opt.darkIcon : opt.lightIcon;
          return (
            <button
              key={opt.id}
              onClick={() => {
                onSelectImageModel?.(opt.id);
                onClose();
              }}
              className={`
                w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 text-left text-xs font-family-satoshi transition-colors cursor-pointer
                ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
              `}
            >
              <img src={optIcon} alt={opt.name} className="w-4 h-4" />
              <span className="truncate">{opt.name}</span>
            </button>
          );
        })
      ) : (
        /* Provider model list */
        (() => {
          let lastGroupHover: string | null | undefined = undefined;
          return hoveredProviderData!.models!.map((model) => {
            const isSelected = selectedModel?.providerId === hoveredProviderData!.id && selectedModel?.modelName === model;
            const group = getModelGroup(model);
            const showHeader = group !== null && group !== lastGroupHover;
            lastGroupHover = group;

            return (
              <div key={model}>
                {showHeader && (
                  <div className={`px-2 pt-2.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider font-family-satoshi ${textColor} opacity-40`}>
                    {GROUP_LABELS[group!] || group}
                  </div>
                )}
                <button
                  onClick={() => {
                    onSelectModel({ providerId: hoveredProviderData!.id, modelName: model });
                    onClose();
                  }}
                  className={`
                    w-full px-2 py-1.5 rounded-lg text-left text-xs font-family-satoshi transition-colors cursor-pointer truncate
                    ${isSelected ? hoverBg : ''} ${textColor} ${hoverColor}
                  `}
                  title={model}
                >
                  {displayModelName(model)}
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
      <div ref={menuRef} className={`
        absolute bottom-15 right-0 w-44 z-50 rounded-xl overflow-visible
        flex flex-col py-1.5 px-1.5 shadow-lg border-[0.5px]
        ${containerBg} ${borderColor}
      `}>
        {filteredProviders.map((provider) => {
          const icon = isDark ? provider.darkIcon : provider.lightIcon;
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
                  ${textColor} ${hoverColor} cursor-pointer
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

        {/* Image Generation entry */}
        {showImageGenSelector && (
          <>
            <div
              className="relative"
              onMouseEnter={(e) => handleProviderHover('__image_gen__', e)}
              onMouseLeave={clearHoverWithDelay}
            >
              <button
                className={`
                  w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors text-xs font-family-satoshi
                  ${textColor} ${hoverColor} cursor-pointer
                `}
              >
                <img src={isDark ? ImageGenWhite : ImageGenBlack} alt="Image Generation" className="w-4 h-4" />
                <span className="flex-1 text-left">Image Generation</span>
                <svg className="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </>
        )}
      </div>
      {subMenuPortal}
    </>
  );
};

export default ModelSelectMenu;
