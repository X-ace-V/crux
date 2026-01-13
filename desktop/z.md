import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../context/ThemeContext';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import CopyButton from '../common/CopyButton';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownRendererProps {
  content: string;
}

const renderMath = (math: string, displayMode: boolean): string => {
  try {
    return katex.renderToString(math, {
      throwOnError: false,
      displayMode: displayMode,
    });
  } catch {
    return math;
  }
};

interface Segment {
  type: 'text' | 'inlineMath' | 'blockMath';
  value: string;
}

const processContent = (content: string): Segment[] => {
  const segments: Segment[] = [];
  const pattern = /(\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g;

  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        value: content.slice(lastIndex, match.index)
      });
    }

    const matched = match[0];

    if (matched.startsWith('\\[')) {
      segments.push({
        type: 'blockMath',
        value: matched.slice(2, -2)
      });
    } else if (matched.startsWith('\\(')) {
      segments.push({
        type: 'inlineMath',
        value: matched.slice(2, -2)
      });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < content.length) {
    segments.push({
      type: 'text',
      value: content.slice(lastIndex)
    });
  }

  return segments;
};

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

interface MarkdownTextProps {
  content: string;
  isDark: boolean;
  themeOneDark: any;
  themeOneLight: any;
}

const MarkdownText = ({ content, isDark, themeOneDark, themeOneLight }: MarkdownTextProps) => {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: (props) => {
          const { href, children } = props;
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#339cff] hover:underline cursor-pointer break-words"
            >
              {children}
            </a>
          );
        },
        code: (props) => {
          const { children, className } = props;
          const match = /language-(\w+)/.exec(className || '');
          const isInline = !match;

          if (!isInline && match) {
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
                  >
                    {String(children).replace(/\n$/, '')}
                  </SyntaxHighlighter>
                </div>
              </div>
            );
          }

          return (
            <code className={className}>
              {children}
            </code>
          );
        }
      }}
    >
      {content}
    </ReactMarkdown>
  );
};

const MarkdownRenderer = ({ content }: MarkdownRendererProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const themeOneDark = createNoBackgroundTheme(oneDark);
  const themeOneLight = createNoBackgroundTheme(oneLight);

  const segments = processContent(content);

  return (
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
      {segments.map((segment, index) => {
        if (segment.type === 'text') {
          return (
            <MarkdownText
              key={index}
              content={segment.value}
              isDark={isDark}
              themeOneDark={themeOneDark}
              themeOneLight={themeOneLight}
            />
          );
        }

        if (segment.type === 'inlineMath') {
          return (
            <span
              key={index}
              dangerouslySetInnerHTML={{ __html: renderMath(segment.value, false) }}
            />
          );
        }

        if (segment.type === 'blockMath') {
          return (
            <div
              key={index}
              className="my-4 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: renderMath(segment.value, true) }}
            />
          );
        }

        return null;
      })}
    </div>
  );
};

export default MarkdownRenderer;