import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../context/ThemeContext';
import 'katex/dist/katex.min.css';

interface MarkdownRendererProps {
  content: string;
}

// 1. HELPER: Completely strips background colors from the library theme
const createNoBackgroundTheme = (theme: any) => {
  const newTheme = { ...theme };
  
  // Locate the keys that control the main background and text background
  // and force them to be transparent.
  Object.keys(newTheme).forEach((key) => {
    if (key.includes('pre') || key.includes('code')) {
      newTheme[key] = {
        ...newTheme[key],
        background: 'transparent',
        backgroundColor: 'transparent',
        textShadow: 'none', // Removes any blur effects
      };
    }
  });

  return newTheme;
};

const MarkdownRenderer = ({ content }: MarkdownRendererProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  // 2. Create the "Naked" Themes (Text Colors Only, No BG)
  const themeOneDark = createNoBackgroundTheme(oneDark);
  const themeOneLight = createNoBackgroundTheme(oneLight);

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
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          code({ node, inline, className, children, ...props }: any) {
            const match = /language-(\w+)/.exec(className || '');
            
            // A. BLOCK CODE (Triple backticks)
            if (!inline && match) {
              return (
                <div className="rounded-lg overflow-hidden my-4 border border-gray-200 dark:border-[#333]">
                  {/* Header Bar */}
                  <div className="bg-[#eaeaea] dark:bg-[#262626] px-4 py-1 text-xs text-gray-600 dark:text-gray-400 font-mono uppercase font-bold tracking-wider">
                    {match[1]}
                  </div>
                  
                  {/* Container: Controls the REAL Background Color (#171717 / #f9f9f9) */}
                  <div className="bg-[#f9f9f9] dark:bg-[#171717]">
                    <SyntaxHighlighter
                      style={isDark ? themeOneDark : themeOneLight}
                      language={match[1]}
                      PreTag="div"
                      // Force internal styles to be transparent so Container color shows through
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

            // B. INLINE CODE (Single backticks)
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

export default MarkdownRenderer;