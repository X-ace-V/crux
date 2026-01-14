// components/chat/citations/WebSourcesRenderer.tsx

import { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../../context/ThemeContext';
import { parseCitations, type ParsedContent } from './CitationParser';
import CitationBubbles from './CitationBubbles';
import CopyButton from '../../common/CopyButton';
import type { Source } from '../../../types/chat';

interface WebSourcesRendererProps {
  content: string;
  richSources?: Source[];
}

// Helper: Strip background colors from syntax theme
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

const WebSourcesRenderer = ({ content, richSources }: WebSourcesRendererProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const themeOneDark = createNoBackgroundTheme(oneDark);
  const themeOneLight = createNoBackgroundTheme(oneLight);

  // Parse citations from content
  const parsed: ParsedContent = useMemo(() => parseCitations(content, richSources), [content, richSources]);

  return (
    <div className="flex flex-col gap-4">
      {parsed.paragraphs.map((paragraph, index) => (
        <div key={index}>
          {/* Paragraph content */}
          <span className="
            prose max-w-none
            text-base leading-relaxed
            text-light-text-primary dark:text-white
            prose-headings:text-light-text-primary dark:prose-headings:text-white
            prose-p:text-light-text-primary dark:prose-p:text-white
            prose-p:my-0
            prose-strong:text-light-text-primary dark:prose-strong:text-white
            prose-li:marker:text-black dark:prose-li:marker:text-white
            prose-li:text-light-text-primary dark:prose-li:text-white
            prose-a:text-[#339cff] dark:prose-a:text-[#339cff]
            prose-a:no-underline hover:prose-a:underline
            prose-code:before:content-none prose-code:after:content-none
            prose-code:bg-transparent
            prose-code:font-bold prose-code:text-inherit
            prose-code:px-0 prose-code:py-0
            prose-pre:bg-transparent
            prose-pre:p-0 prose-pre:m-0 prose-pre:my-0
          ">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                // Override paragraph to render inline (avoid extra wrapper)
                p: ({ children }) => <span>{children}</span>,
                
                a: ({ node, ...props }) => (
                  
                  <a
                    {...props}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#339cff] hover:underline cursor-pointer wrap-break-word"
                  />
                ),
                
                code({ node, inline, className, children, ...props }: any) {
                  const match = /language-(\w+)/.exec(className || '');

                  if (!inline && match) {
                    return (
                      <div className="rounded-lg overflow-hidden my-4">
                        <div className="bg-[#E7E7E7] dark:bg-[#1E1E1E] px-2 h-6 text-xs text-[#000000] dark:text-[#ffffff] italic tracking-wider flex items-center justify-between">
                          <span>{match[1]}</span>
                          <div className="ml-6">
                            <CopyButton text={String(children).replace(/\n$/, '')} />
                          </div>
                        </div>
                        <div className="bg-[#E7E7E7] dark:bg-[#1E1E1E]">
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
              {paragraph.text}
            </ReactMarkdown>
            {/* Citation bubbles inline at end of paragraph */}
            {paragraph.citations.length > 0 && (
              <span className="not-prose inline-flex align-middle">
                <CitationBubbles citations={paragraph.citations} maxDisplay={3} />
            </span>
            )}
          </span>
        </div>
      ))}
    </div>
  );
};

export default WebSourcesRenderer;