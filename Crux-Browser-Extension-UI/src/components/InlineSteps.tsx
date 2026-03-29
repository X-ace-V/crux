import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { InlineBlock, ToolItem, ThinkingStep } from '../types/chat';
import { useTheme } from '../context/ThemeContext';
import MarkdownRenderer from './MarkdownRenderer';
import CruxLogoLoader from './CruxLogoLoader';
import WebSearchCard from './WebSearchCard';

interface Props {
  blocks: InlineBlock[];
  isStreaming?: boolean;
}

export default function InlineSteps({ blocks, isStreaming }: Props) {
  return (
    <div className="space-y-2">
      {blocks.map((block, i) => {
        const isLast = i === blocks.length - 1;

        switch (block.type) {
          case 'reasoning':
            return (
              <ReasoningSection
                key={`r-${i}`}
                steps={block.steps}
                isStreaming={!!isStreaming}
                isLastBlock={isLast}
              />
            );
          case 'tools':
            return (
              <ToolsSection
                key={`t-${i}`}
                items={block.items}
                isStreaming={!!isStreaming}
                isLastBlock={isLast}
              />
            );
          case 'text':
            return (
              <TextSection
                key={`x-${i}`}
                content={block.content}
                isStreaming={!!isStreaming}
                isLastBlock={isLast}
              />
            );
          default:
            return null;
        }
      })}

      {/* Crux loader while agent is still working */}
      {isStreaming && <div className="mt-3"><CruxLogoLoader /></div>}
    </div>
  );
}

// ── Reasoning: shows latest step title + chevron, expands to show all steps ──
function ReasoningSection({
  steps,
  isStreaming,
  isLastBlock,
}: {
  steps: ThinkingStep[];
  isStreaming: boolean;
  isLastBlock: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { theme } = useTheme();
  const chevronIcon = theme === 'dark' ? '/assets/chevron-down-white.svg' : '/assets/chevron-down.svg';
  const isActivelyStreaming = isStreaming && isLastBlock;

  if (steps.length === 0) return null;

  // Show the latest step's title as the header label
  const latestStep = steps[steps.length - 1];
  const headerTitle = latestStep.title !== 'Thinking' ? latestStep.title : 'Thinking';

  return (
    <div className="mb-1">
      <button
        onClick={() => setIsExpanded((prev) => !prev)}
        className={`
          flex items-center gap-1.5 text-sm font-medium font-satoshi cursor-pointer
          hover:opacity-70 transition-opacity
          text-[#808080]
          ${isActivelyStreaming ? 'animate-text-shimmer' : ''}
        `}
      >
        {headerTitle}
        <img
          src={chevronIcon}
          alt=""
          className={`w-3 h-3 opacity-60 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
        />
      </button>

      {isExpanded && (
        <div className="mt-2 ml-4 flex flex-col gap-1.5">
          {steps.map((step) => (
            <div key={step.id} className="flex flex-col gap-1">
              {step.title !== headerTitle && (
                <span className="text-xs font-medium text-[#808080]">
                  {step.title}
                </span>
              )}
              {step.subEvents.map((sub, i) => (
                <span key={i} className="text-xs text-[#808080] leading-relaxed">
                  {sub.text || ''}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Tools: "Tool tool_name" with shimmer on active ──
function ToolsSection({
  items,
  isStreaming,
  isLastBlock,
}: {
  items: ToolItem[];
  isStreaming: boolean;
  isLastBlock: boolean;
}) {
  if (items.length === 0) return null;

  const lastItem = items[items.length - 1];
  const isActivelyStreaming = isStreaming && isLastBlock && lastItem.status !== 'completed';

  // Separate web_search_images tools that have completed with images
  const isWebSearchWithImages = (item: ToolItem) =>
    (item.tool === 'web_search_images' || item.tool === 'mcp_web_search_images' || item.tool === 'chrome-browser_web_search_images')
    && item.status === 'completed'
    && item.webSearchImages && item.webSearchImages.length > 0;

  return (
    <div className="flex flex-col gap-0.5 mb-1">
      {items.map((item) => (
        <div key={item.id}>
          <span
            className={`
              text-sm font-medium font-satoshi
              text-[#808080]
              ${isActivelyStreaming && item.id === lastItem.id ? 'animate-text-shimmer' : ''}
            `}
          >
            Tool {humanizeToolName(item.title || item.tool)}
            {(() => {
              const detail = getToolDetail(item);
              return detail ? (
                <span className="font-normal opacity-70">
                  {': '}{truncateDetail(detail)}
                </span>
              ) : null;
            })()}
          </span>
          {isWebSearchWithImages(item) && (
            <WebSearchCard images={item.webSearchImages!} />
          )}
          {item.screenshotDataUrl && item.status === 'completed' && (
            <ScreenshotPreview src={item.screenshotDataUrl} />
          )}
        </div>
      ))}
    </div>
  );
}

// ── Text: markdown rendered content ──
function TextSection({
  content,
}: {
  content: string;
  isStreaming: boolean;
  isLastBlock: boolean;
}) {
  if (!content) return null;

  return (
    <div className="text-sm font-satoshi leading-relaxed">
      <MarkdownRenderer content={content} />
    </div>
  );
}

// ── Screenshot preview with lightbox ──
function ScreenshotPreview({ src }: { src: string }) {
  const [showLightbox, setShowLightbox] = useState(false);

  useEffect(() => {
    if (!showLightbox) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowLightbox(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [showLightbox]);

  return (
    <>
      <div
        className="my-2 cursor-pointer group overflow-hidden rounded-lg"
        style={{ maxWidth: '55%' }}
        onClick={() => setShowLightbox(true)}
      >
        <img
          src={src}
          alt="Screenshot"
          className="w-full max-h-[85px] object-cover object-top rounded-lg transition-transform duration-200 group-hover:scale-[1.02]"
        />
      </div>

      {showLightbox && createPortal(
        <div
          className="fixed inset-0 flex items-center justify-center"
          style={{ zIndex: 99999, backgroundColor: 'rgba(0,0,0,0.95)' }}
          onClick={() => setShowLightbox(false)}
        >
          <button
            onClick={() => setShowLightbox(false)}
            className="absolute top-6 right-4 z-10 w-9 h-9 flex items-center justify-center rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <img
            src={src}
            alt="Screenshot"
            className="max-w-[95%] max-h-[90vh] object-contain rounded-lg select-none"
            onClick={(e) => e.stopPropagation()}
            draggable={false}
          />
        </div>,
        document.body,
      )}
    </>
  );
}

// ── Fallback descriptions for tools that have no meaningful input ──
const TOOL_FALLBACK_DETAIL: Record<string, string> = {
  chrome_screenshot: 'capturing current page',
  chrome_read_page: 'reading current page',
  get_windows_and_tabs: 'listing open tabs',
  chrome_get_interactive_elements: 'scanning page elements',
  chrome_request_element_selection: 'waiting for element pick',
  chrome_console: 'reading console logs',
  chrome_history: 'browsing history',
  chrome_network_capture: 'capturing network traffic',
  chrome_computer: 'computer use action',
  performance_start_trace: 'starting performance trace',
  performance_stop_trace: 'stopping performance trace',
  performance_analyze_insight: 'analyzing performance data',
};

// ── Extract a short detail string from tool input for inline display ──
function getToolDetail(item: ToolItem): string | undefined {
  const inp = item.input;

  // Try extracting from input keys
  if (inp && typeof inp === 'object') {
    const r = inp as Record<string, unknown>;
    for (const key of [
      'url', 'command', 'query', 'value', 'selector', 'filePath', 'path',
      'pattern', 'text', 'name', 'key', 'keys', 'tabId', 'script', 'code',
      'action', 'keyword', 'description', 'flowName',
    ]) {
      const val = r[key];
      if (val && typeof val === 'string' && val.length > 0) {
        return val;
      }
      // Handle numeric tabId
      if (key === 'tabId' && typeof val === 'number') {
        return `tab ${val}`;
      }
    }

    // Last resort: stringify first non-empty string value from input
    for (const val of Object.values(r)) {
      if (val && typeof val === 'string' && val.length > 0 && val.length < 200) {
        return val;
      }
    }
  }

  // Fallback: static description for known tools with no input
  const toolKey = (item.tool || '')
    .replace(/^mcp_chrome-browser_/, '')
    .replace(/^chrome-browser_/, '');
  return TOOL_FALLBACK_DETAIL[toolKey];
}

const MAX_DETAIL_LEN = 55;

function truncateDetail(detail: string): string {
  return detail.length > MAX_DETAIL_LEN ? detail.slice(0, MAX_DETAIL_LEN) + '…' : detail;
}

// ── Tool name humanizer ──
const TOOL_DISPLAY_NAMES: Record<string, string> = {
  get_windows_and_tabs: 'Get Tabs',
  chrome_navigate: 'Navigate',
  chrome_screenshot: 'Screenshot',
  chrome_close_tabs: 'Close Tabs',
  chrome_switch_tab: 'Switch Tab',
  chrome_get_web_content: 'Web Content',
  chrome_click_element: 'Click Element',
  chrome_fill_or_select: 'Fill Input',
  chrome_request_element_selection: 'Select Element',
  chrome_get_interactive_elements: 'Get Elements',
  chrome_network_capture: 'Network Capture',
  chrome_keyboard: 'Keyboard',
  chrome_history: 'History',
  chrome_bookmark_search: 'Search Bookmarks',
  chrome_bookmark_add: 'Add Bookmark',
  chrome_bookmark_delete: 'Delete Bookmark',
  chrome_inject_script: 'Inject Script',
  chrome_send_command_to_inject_script: 'Send Script Command',
  chrome_javascript: 'Run JavaScript',
  chrome_console: 'Console',
  chrome_upload_file: 'Upload File',
  chrome_read_page: 'Read Page',
  chrome_computer: 'Computer Use',
  chrome_handle_dialog: 'Handle Dialog',
  chrome_handle_download: 'Handle Download',
  chrome_userscript: 'Userscript',
  performance_start_trace: 'Start Trace',
  performance_stop_trace: 'Stop Trace',
  performance_analyze_insight: 'Analyze Performance',
  web_search_images: 'Web Search',
  web_search: 'Web Search',
  web_fetch: 'Web Fetch',
};

function humanizeToolName(raw: string): string {
  // Strip MCP prefixes: "mcp_chrome-browser_" or "chrome-browser_"
  const stripped = raw
    .replace(/^mcp_chrome-browser_/, '')
    .replace(/^chrome-browser_/, '');

  // Check known map
  if (TOOL_DISPLAY_NAMES[stripped]) return TOOL_DISPLAY_NAMES[stripped];

  // Fallback: strip "chrome_", split on "_", capitalize
  const clean = stripped.replace(/^chrome_/, '');
  return clean.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
