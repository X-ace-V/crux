import { useMemo, useState, memo } from 'react';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../context/ThemeContext';
import CopyButton from '../common/CopyButton';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import type { PluggableList } from 'unified';
import { openExternalUrl } from '../../utils/openExternal';
import type { McpAppData } from '../../types/chat';
import McpAppCard from './McpAppCard';

interface MarkdownRendererProps {
  content: string;
  mcpApps?: McpAppData[];
  // While the turn streams, an unresolved {ui_card:X} marker shows a loading
  // shimmer. Once streaming ends, a marker whose card never arrived (tool
  // errored, marker_id mismatch, turn cut short) is dropped instead of leaving
  // the shimmer stuck forever as a blank box.
  isStreaming?: boolean;
}

// Inline UI cards are referenced from markdown via {ui_card:markerId}.
const UI_CARD_MARKER_RE = /\{ui_card:([^}]+)\}/g;

// Strip the syntax-highlighter backgrounds so code blocks inherit the card chrome instead.
const createNoBackgroundTheme = (theme: any) => {
  const newTheme = { ...theme };

  Object.keys(newTheme).forEach((key) => {
    if (key.includes('pre') || key.includes('code')) {
      newTheme[key] = {
        ...newTheme[key],
        background: 'transparent',
        backgroundColor: 'transparent',
        textShadow: 'none',
      };
    }
  });

  return newTheme;
};

// Computed once at module load — input themes are static imports.
const themeOneDark = createNoBackgroundTheme(oneDark);
const themeOneLight = createNoBackgroundTheme(oneLight);
const remarkMathPlugins: PluggableList = [
  remarkGfm,
  [remarkMath, { singleDollarTextMath: false }],
  remarkBreaks,
];

const MarkdownRenderer = ({ content, mcpApps, isStreaming = false }: MarkdownRendererProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  // Resolve marker ids up front so inline markdown markers can render cards in place.
  const markerMap = useMemo(() => {
    const map = new Map<string, McpAppData>();
    if (mcpApps) {
      for (const app of mcpApps) {
        if (app.markerId) map.set(app.markerId, app);
      }
    }
    return map;
  }, [mcpApps]);

  const hasInlineMarkers = UI_CARD_MARKER_RE.test(content);

  if (hasInlineMarkers) {
    UI_CARD_MARKER_RE.lastIndex = 0;

    const segments: Array<{ type: 'text'; content: string } | { type: 'card'; app: McpAppData } | { type: 'shimmer' }> = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    // Guard against duplicated markers in streamed or repeated content.
    const renderedMarkers = new Set<string>();

    while ((match = UI_CARD_MARKER_RE.exec(content)) !== null) {
      const markerId = match[1];
      const app = markerMap.get(markerId);

      if (match.index > lastIndex) {
        const text = content.slice(lastIndex, match.index).trim();
        if (text) segments.push({ type: 'text', content: text });
      }

      if (!renderedMarkers.has(markerId)) {
        // A generative_ui card needs its html to actually render — an app entry
        // with empty html is still mid-flight and would paint a blank iframe.
        const appReady = app && (app.appType !== 'generative_ui' || !!app.html);
        if (appReady) {
          segments.push({ type: 'card', app });
        } else if (isStreaming) {
          segments.push({ type: 'shimmer' });
        }
        // Streaming done + no ready card → drop the marker (render nothing)
        // rather than leaving a permanently stuck shimmer.
        renderedMarkers.add(markerId);
      }

      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < content.length) {
      const text = content.slice(lastIndex).trim();
      if (text) segments.push({ type: 'text', content: text });
    }

    return (
      <div>
        {segments.map((seg, i) => {
          if (seg.type === 'card') {
            return (
              <div key={`card-${i}`} className="my-3">
                <McpAppCard app={seg.app} />
              </div>
            );
          }
          if (seg.type === 'shimmer') {
            return (
              <div key={`shimmer-${i}`} className="my-3">
                <div
                  className={`image-gen-shimmer rounded-xl overflow-hidden border ${
                    isDark ? 'border-white/6' : 'border-black/6'
                  }`}
                  style={{ height: 500 }}
                />
              </div>
            );
          }
          return (
            <MarkdownContent
              key={`md-${i}`}
              content={seg.content}
              isDark={isDark}
              themeOneDark={themeOneDark}
              themeOneLight={themeOneLight}
            />
          );
        })}
      </div>
    );
  }

  return (
    <MarkdownContent
      content={content}
      isDark={isDark}
      themeOneDark={themeOneDark}
      themeOneLight={themeOneLight}
    />
  );
};

/** Hides itself on load failure so broken external URLs don't leave empty grey boxes. */
const failedMarkdownImages = new Set<string>();

const MarkdownImage = ({ src, alt }: { src: string; alt: string }) => {
  const [failed, setFailed] = useState(() => failedMarkdownImages.has(src));
  if (failed) return null;
  return (
    <img
      src={src}
      alt={alt}
      onError={() => {
        failedMarkdownImages.add(src);
        setFailed(true);
      }}
      className="rounded-xl max-w-full"
      loading="lazy"
      decoding="async"
    />
  );
};

/** Shared markdown presentation used for both plain text and segmented inline-card rendering. */
const MarkdownContent = ({ content, isDark, themeOneDark, themeOneLight }: {
  content: string;
  isDark: boolean;
  themeOneDark: any;
  themeOneLight: any;
}) => {
  // Code blocks WITHOUT a language fall through to the prose <pre>, which
  // Tailwind Typography colors with a fixed light gray (meant for its dark code
  // bg). We strip that bg, so the gray is too faint in light mode and invisible
  // on the overlay. Pick the color ourselves: light mode -> black, dark -> white,
  // and overlay (always a dark frosted surface) -> white regardless of theme.
  const codeDark = isDark || (typeof document !== 'undefined' && document.documentElement.classList.contains('overlay'));
  return (
    <div className={`
      md-default-accent
      prose
      max-w-none
      text-base leading-relaxed
      text-light-text-primary dark:text-white 
      
      prose-headings:text-light-text-primary dark:prose-headings:text-white
      prose-p:text-light-text-primary dark:prose-p:text-white
      prose-strong:text-light-text-primary dark:prose-strong:text-white
      prose-li:marker:text-black dark:prose-li:marker:text-white
      prose-li:text-light-text-primary dark:prose-li:text-white
      prose-ol:text-light-text-primary dark:prose-ol:text-white
      prose-ul:text-light-text-primary dark:prose-ul:text-white
      prose-td:text-light-text-primary dark:prose-td:text-white
      prose-th:text-light-text-primary dark:prose-th:text-white

      prose-a:text-[#339cff] dark:prose-a:text-[#339cff]
      prose-a:no-underline hover:prose-a:no-underline
      
      prose-code:before:content-none prose-code:after:content-none
      prose-code:bg-transparent
      prose-code:font-bold prose-code:text-inherit
      prose-code:px-0 prose-code:py-0

      prose-pre:bg-transparent
      prose-pre:p-0
      prose-pre:m-0
      prose-pre:my-0

      ${codeDark ? 'prose-pre:text-white' : 'prose-pre:text-black'}
    `}>
      <ReactMarkdown
        remarkPlugins={remarkMathPlugins}
        rehypePlugins={[rehypeKatex]}
        components={{

          hr: () => (
            <div className="my-3" style={{ height: '0.5px', background: 'currentColor', opacity: 0.15 }} />
          ),
          a: ({ node, href, children, ...props }) => (
            <a
              {...props}
              href={href}
              onClick={(e) => {
                if (href) {
                  e.preventDefault();
                  openExternalUrl(href);
                }
              }}
              className="text-[#339cff] no-underline hover:no-underline cursor-pointer wrap-break-word"
            >{children}</a>
          ),
          img: ({ src, alt }) => {
            if (!src) return null;
            return <MarkdownImage src={src} alt={alt || ''} />;
          },
          code({ node, inline, className, children, ...props }: any) {
            const match = /language-(\w+)/.exec(className || '');

            if (!inline && match) {
              return (
                <div className="rounded-lg overflow-hidden my-4">
                  <div className="bg-[#E7E7E7] dark:bg-accent-dark-tint px-2 h-6 text-xs text-[#000000] dark:text-[#ffffff] italic tracking-wider flex items-center justify-between">
                    <span>{match[1]}</span>
                    <div className="ml-6">
                        <CopyButton text={String(children).replace(/\n$/, '')} />
                    </div>
                  </div>

                  <div className="bg-[#E7E7E7] dark:bg-accent-dark-tint">
                    <SyntaxHighlighter
                      className="code-scrollbar"
                      style={isDark ? themeOneDark : themeOneLight}
                      language={match[1]}
                      PreTag="div"
                      customStyle={{
                        margin: 0,
                        padding: '1.5rem',
                        backgroundColor: 'transparent',
                        fontSize: '0.9rem',
                        lineHeight: '1.5'
                      }}
                      codeTagProps={{
                        style: { backgroundColor: 'transparent' }
                      }}
                      {...props}
                    >
                      {String(children).replace(/\n$/, '')}
                    </SyntaxHighlighter>
                  </div>
                </div>
              );
            }

            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          }
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

export default memo(MarkdownRenderer);
