import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../context/ThemeContext';
import CopyButton from '../common/CopyButton';
import remarkGfm from 'remark-gfm';
import { openExternalUrl } from '../../utils/openExternal';
import type { McpAppData } from '../../types/chat';
import McpAppCard from './McpAppCard';

interface MarkdownRendererProps {
  content: string;
  mcpApps?: McpAppData[];
}

// Regex to match {ui_card:MARKER_ID} markers
const UI_CARD_MARKER_RE = /\{ui_card:([^}]+)\}/g;

// Completely strips background colors from the library theme
const createNoBackgroundTheme = (theme: any) => {
  const newTheme = { ...theme };
  
  // Locate the keys that control the main background and text background and force them to be transparent.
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

const MarkdownRenderer = ({ content, mcpApps }: MarkdownRendererProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  // 2. Create the "Naked" Themes
  const themeOneDark = createNoBackgroundTheme(oneDark);
  const themeOneLight = createNoBackgroundTheme(oneLight);

  // Build a map of markerId → McpAppData for inline rendering
  const markerMap = new Map<string, McpAppData>();
  if (mcpApps) {
    for (const app of mcpApps) {
      if (app.markerId) {
        markerMap.set(app.markerId, app);
      }
    }
  }

  // Check if content contains any markers that match available mcpApps
  const hasInlineMarkers = markerMap.size > 0 && UI_CARD_MARKER_RE.test(content);

  // If we have inline markers, split content and render alternating markdown + cards
  if (hasInlineMarkers) {
    // Reset regex state after test()
    UI_CARD_MARKER_RE.lastIndex = 0;

    const segments: Array<{ type: 'text'; content: string } | { type: 'card'; app: McpAppData }> = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    // Track rendered markers to prevent duplicate cards (e.g. from text duplication)
    const renderedMarkers = new Set<string>();

    while ((match = UI_CARD_MARKER_RE.exec(content)) !== null) {
      const markerId = match[1];
      const app = markerMap.get(markerId);

      // Add preceding text
      if (match.index > lastIndex) {
        const text = content.slice(lastIndex, match.index).trim();
        if (text) segments.push({ type: 'text', content: text });
      }

      if (app && !renderedMarkers.has(markerId)) {
        segments.push({ type: 'card', app });
        renderedMarkers.add(markerId);
      }
      // If no matching app or already rendered, just skip the marker

      lastIndex = match.index + match[0].length;
    }

    // Add trailing text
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

/** Extracted markdown rendering component to avoid duplication */
const MarkdownContent = ({ content, isDark, themeOneDark, themeOneLight }: {
  content: string;
  isDark: boolean;
  themeOneDark: any;
  themeOneLight: any;
}) => (
    <div className="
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
      prose-a:no-underline hover:prose-a:underline
      
      prose-code:before:content-none prose-code:after:content-none
      prose-code:bg-transparent
      prose-code:font-bold prose-code:text-inherit
      prose-code:px-0 prose-code:py-0

      prose-pre:bg-transparent
      prose-pre:p-0
      prose-pre:m-0
      prose-pre:my-0

    ">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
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
              className="text-[#339cff] hover:underline cursor-pointer wrap-break-word"
            >{children}</a>
          ),
          code({ node, inline, className, children, ...props }: any) {
            const match = /language-(\w+)/.exec(className || '');
            
            // BLOCK CODE (Triple backticks)
            if (!inline && match) {
              return (
                <div className="rounded-lg overflow-hidden my-4">
                  {/* Header Bar */}
                  <div className="bg-[#E7E7E7] dark:bg-accent-dark-tint px-2 h-6 text-xs text-[#000000] dark:text-[#ffffff] italic tracking-wider flex items-center justify-between">
                    <span>{match[1]}</span>
                    <div className="ml-6">
                        <CopyButton text={String(children).replace(/\n$/, '')} />
                    </div>
                  </div>
                  
                  {/* Container: Controls the REAL Background Color */}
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

            // INLINE CODE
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

export default MarkdownRenderer;