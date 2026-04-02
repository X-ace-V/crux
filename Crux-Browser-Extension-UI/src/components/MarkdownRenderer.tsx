import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../context/ThemeContext';
import CopyButton from './CopyButton';

interface Props {
  content: string;
}

// Strips background colors from the library theme so the parent container controls it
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

const themeOneDark = createNoBackgroundTheme(oneDark);
const themeOneLight = createNoBackgroundTheme(oneLight);

export default function MarkdownRenderer({ content }: Props) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        code({ className, children, ...props }) {
          const match = /language-(\w+)/.exec(className || '');
          const code = String(children).replace(/\n$/, '');

          if (match) {
            return (
              <div className="rounded-lg overflow-hidden my-4">
                {/* Header Bar */}
                <div className="bg-[#E7E7E7] dark:bg-accent-dark-tint px-2 h-6 text-xs text-[#000000] dark:text-[#ffffff] italic tracking-wider flex items-center justify-between">
                  <span className="font-geist-mono">{match[1]}</span>
                  <div className="ml-6">
                    <CopyButton text={code} />
                  </div>
                </div>

                {/* Code Container */}
                <div className="bg-[#E7E7E7] dark:bg-accent-dark-tint">
                  <SyntaxHighlighter
                    language={match[1]}
                    style={isDark ? themeOneDark : themeOneLight}
                    PreTag="div"
                    customStyle={{
                      margin: 0,
                      padding: '1rem',
                      backgroundColor: 'transparent',
                      fontSize: '13px',
                      lineHeight: '1.5',
                    }}
                    codeTagProps={{
                      style: { backgroundColor: 'transparent' },
                    }}
                  >
                    {code}
                  </SyntaxHighlighter>
                </div>
              </div>
            );
          }

          return (
            <code
              className="px-1.5 py-0.5 rounded text-sm font-geist-mono bg-dark-stroke/30 dark:bg-white/10"
              {...props}
            >
              {children}
            </code>
          );
        },
        a({ href, children }) {
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#339cff] underline underline-offset-2"
            >
              {children}
            </a>
          );
        },
        p({ children }) {
          return <p className="mb-2 last:mb-0 leading-relaxed text-light-text-primary dark:text-white">{children}</p>;
        },
        ul({ children }) {
          return <ul className="list-disc pl-5 mb-2 space-y-1 text-light-text-primary dark:text-white">{children}</ul>;
        },
        ol({ children }) {
          return <ol className="list-decimal pl-5 mb-2 space-y-1 text-light-text-primary dark:text-white">{children}</ol>;
        },
        li({ children }) {
          return <li className="leading-relaxed text-light-text-primary dark:text-white">{children}</li>;
        },
        h1({ children }) {
          return <h1 className="text-xl font-bold mb-2 mt-4 text-light-text-primary dark:text-white">{children}</h1>;
        },
        h2({ children }) {
          return <h2 className="text-lg font-bold mb-2 mt-3 text-light-text-primary dark:text-white">{children}</h2>;
        },
        h3({ children }) {
          return <h3 className="text-base font-bold mb-1 mt-2 text-light-text-primary dark:text-white">{children}</h3>;
        },
        blockquote({ children }) {
          return (
            <blockquote className="border-l-2 border-light-stroke dark:border-dark-stroke pl-3 my-2 opacity-80">
              {children}
            </blockquote>
          );
        },
        hr() {
          return <hr className="my-3 border-0 border-t border-[#808080]/30" />;
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
