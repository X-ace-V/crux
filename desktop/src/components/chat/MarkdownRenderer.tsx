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

const MarkdownRenderer = ({ content }: MarkdownRendererProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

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
    ">
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          code({ node, inline, className, children, ...props }: any) {
            const match = /language-(\w+)/.exec(className || '');
            
            if (!inline && match) {
              return (
                <div className="rounded-lg overflow-hidden my-4 border border-gray-200 dark:border-[#333]">
                  <div className="bg-[#e0e0e0] dark:bg-[#252525] px-4 py-1 text-xs text-gray-600 dark:text-gray-400 font-mono uppercase font-bold tracking-wider">
                    {match[1]}
                  </div>
                  <div className="bg-[#f6f8fa] dark:bg-[#1e1e1e]">
                    <SyntaxHighlighter
                      style={isDark ? oneDark : oneLight}
                      language={match[1]}
                      PreTag="div"
                      customStyle={{
                        margin: 0,
                        padding: '1.5rem',
                        backgroundColor: 'transparent',
                        fontSize: '0.9rem',
                        lineHeight: '1.5'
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

export default MarkdownRenderer;