import { useState, useEffect } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import FramerIcon from '../../../assets/framer.svg';
import ExpandWhite from '../../../assets/expand-white.svg';
import ExpandBlack from '../../../assets/expand-black.svg';
import { openExternalUrl } from '../../../utils/openExternal';
import { ExpandedOverlay } from './shared';
import type { McpAppCardProps } from './shared';

type FramerTab = 'preview' | 'code';

const FramerCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<FramerTab>('preview');
  const [codeCopied, setCodeCopied] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  const hasWebsite = !!app.websiteUrl;
  const codeContent = app.codeContent || app.xmlContent || '';
  const hasCode = codeContent.length > 0;

  // Default to code tab if no website URL
  useEffect(() => {
    if (!hasWebsite && hasCode) setActiveTab('code');
  }, [hasWebsite, hasCode]);

  const handleCopyCode = () => {
    if (codeContent) {
      navigator.clipboard.writeText(codeContent).then(() => {
        setCodeCopied(true);
        setTimeout(() => setCodeCopied(false), 2000);
      });
    }
  };

  const handleOpenInFramer = () => {
    const url = app.websiteUrl || 'https://framer.com';
    openExternalUrl(url);
  };

  const TabButton = ({ tab, label }: { tab: FramerTab; label: string }) => (
    <button
      onClick={() => setActiveTab(tab)}
      className={`px-2.5 py-1 text-xs font-medium font-family-satoshi rounded-md transition-all cursor-pointer ${
        activeTab === tab
          ? (isDark ? 'bg-[#0055FF]/20 text-[#4d8aff]' : 'bg-[#0055FF]/15 text-[#0055FF]')
          : (isDark ? 'text-gray-400 hover:text-gray-200 hover:bg-white/5' : 'text-gray-500 hover:text-gray-700 hover:bg-black/5')
      }`}
    >
      {label}
    </button>
  );

  const PreviewContent = () => {
    if (!hasWebsite) {
      return (
        <div className="flex flex-col items-center justify-center gap-3 h-full">
          <div className="w-12 h-12 rounded-lg flex items-center justify-center" style={{ backgroundColor: '#0055FF' }}>
            <img src={FramerIcon} alt="Framer" className="w-8 h-8 opacity-90" />
          </div>
          <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            No published site URL available
          </span>
          {app.projectName && (
            <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
              Project: {app.projectName}
            </span>
          )}
        </div>
      );
    }
    return (
      <iframe
        src={app.websiteUrl}
        sandbox="allow-scripts allow-same-origin"
        className="w-full h-full rounded-lg border-0"
        title="Framer Site Preview"
        style={{ backgroundColor: '#fff' }}
      />
    );
  };

  const CodeContent = () => {
    if (!hasCode) {
      return (
        <div className="flex items-center justify-center h-full">
          <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
            No code available
          </span>
        </div>
      );
    }
    const isXml = !app.codeContent && !!app.xmlContent;
    const label = isXml ? 'XML' : 'Code';
    return (
      <div className="relative h-full flex flex-col">
        <div className="flex items-center justify-between px-3 py-1.5 shrink-0" style={{ borderBottom: isDark ? '1px solid #333' : '1px solid #e0e0e0' }}>
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            {label} • {(codeContent.length / 1024).toFixed(1)} KB
          </span>
          <button
            onClick={handleCopyCode}
            className={`flex items-center gap-1.5 px-2 py-1 rounded text-xs font-family-satoshi cursor-pointer transition-all ${
              codeCopied
                ? 'bg-green-500/20 text-green-400'
                : isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'
            }`}
          >
            {codeCopied ? 'Copied!' : 'Copy'}
          </button>
        </div>
        <pre
          className={`flex-1 overflow-auto p-3 text-xs font-mono leading-relaxed ${
            isDark ? 'text-gray-300' : 'text-gray-700'
          }`}
          style={{ scrollbarWidth: 'thin', tabSize: 2 }}
        >
          <code>{codeContent}</code>
        </pre>
      </div>
    );
  };

  const cardContent = (
    <div
      className={`rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2"
        style={{ backgroundColor: isDark ? '#212121' : '#ffffff' }}
      >
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded flex items-center justify-center" style={{ backgroundColor: '#0055FF' }}>
            <img src={FramerIcon} alt="Framer" className="w-3.5 h-3.5" />
          </div>
          <span className={`text-sm font-medium font-family-satoshi ${isDark ? 'text-white' : 'text-light-text-primary'}`}>
            Framer
          </span>
          {app.projectName && (
            <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
              — {app.projectName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <div className={`flex items-center gap-0.5 rounded-lg px-1 py-0.5 ${isDark ? 'bg-white/5' : 'bg-black/5'}`}>
            <TabButton tab="preview" label="Preview" />
            {hasCode && <TabButton tab="code" label="Code" />}
          </div>

          <button
            onClick={() => setExpanded(!expanded)}
            className="p-1 rounded hover:bg-white/10 transition-colors cursor-pointer ml-1"
            title={expanded ? 'Collapse' : 'Expand'}
          >
            <img src={expandIcon} alt="Expand" className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        className={`flex flex-col ${isDark ? 'bg-[#1a1a1a]' : 'bg-[#f5f5f5]'}`}
        style={{ height: expanded ? '75vh' : '350px' }}
      >
        <div className="flex-1 overflow-hidden">
          {activeTab === 'preview' && <PreviewContent />}
          {activeTab === 'code' && <CodeContent />}
        </div>

        {/* Bottom bar */}
        <div className={`flex items-center justify-between px-3 py-2 shrink-0 ${isDark ? 'border-t border-[#333]' : 'border-t border-[#e0e0e0]'}`}>
          <span className={`text-xs font-family-satoshi truncate ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            {app.projectName || 'Framer Design'}
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {hasCode && activeTab !== 'code' && (
              <button
                onClick={handleCopyCode}
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-family-satoshi cursor-pointer transition-all ${
                  codeCopied
                    ? 'bg-green-500/20 text-green-400'
                    : isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'
                }`}
              >
                {codeCopied ? 'Copied!' : 'Copy Code'}
              </button>
            )}
            <button
              onClick={handleOpenInFramer}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-all ${
                isDark
                  ? 'bg-[#0055FF]/15 text-[#4d8aff] hover:bg-[#0055FF]/25'
                  : 'bg-[#0055FF]/15 text-[#0055FF] hover:bg-[#0055FF]/25'
              }`}
            >
              <div className="w-3.5 h-3.5 rounded flex items-center justify-center" style={{ backgroundColor: '#0055FF' }}>
                <img src={FramerIcon} alt="" className="w-2.5 h-2.5" />
              </div>
              Open in Framer
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (expanded) {
    return (
      <ExpandedOverlay onClose={() => setExpanded(false)}>
        {cardContent}
      </ExpandedOverlay>
    );
  }

  return cardContent;
};

export default FramerCard;
