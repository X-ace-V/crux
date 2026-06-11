import { memo, useRef } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../../context/ThemeContext';

interface CodeViewerProps {
  content: string;
  language?: string;
  isEditing?: boolean;
  onChange?: (value: string) => void;
}

const MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

const CodeViewer = ({ content, language = 'text', isEditing = false, onChange }: CodeViewerProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const gutterColor = isDark ? '#5c6370' : '#9da5b4';

  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  if (isEditing) {
    // VS Code-style editor: a fixed line-number gutter on the left + the
    // textarea, with vertical scroll synced so the numbers track the text.
    const lineCount = Math.max(1, (content.match(/\n/g)?.length ?? 0) + 1);
    return (
      <div className="absolute inset-0 w-full h-full overflow-hidden flex">
        <div
          ref={gutterRef}
          className="select-none overflow-hidden shrink-0 text-right"
          style={{
            paddingTop: 20,
            paddingBottom: 20,
            paddingLeft: 12,
            paddingRight: 8,
            fontSize: '14px',
            lineHeight: 1.5,
            fontFamily: MONO,
            color: gutterColor,
            minWidth: '3em',
          }}
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => onChange?.(e.target.value)}
          onScroll={() => {
            if (gutterRef.current && textareaRef.current) {
              gutterRef.current.scrollTop = textareaRef.current.scrollTop;
            }
          }}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          className="code-scrollbar flex-1 h-full resize-none outline-none border-none bg-transparent"
          style={{
            margin: 0,
            padding: '20px 20px 20px 8px',
            fontSize: '14px',
            lineHeight: 1.5,
            fontFamily: MONO,
            color: isDark ? '#abb2bf' : '#383a42',
            whiteSpace: 'pre',
            tabSize: 2,
          }}
        />
      </div>
    );
  }

  return (
    <div className="absolute inset-0 w-full h-full overflow-hidden">
      <SyntaxHighlighter
        language={language}
        style={isDark ? oneDark : oneLight}
        className="code-scrollbar"
        showLineNumbers
        lineNumberStyle={{
          minWidth: '3em',
          paddingRight: '1em',
          textAlign: 'right',
          color: gutterColor,
          userSelect: 'none',
        }}
        customStyle={{
          margin: 0,
          padding: '20px',
          height: '100%',
          fontSize: '14px',
          background: 'transparent',
          whiteSpace: 'pre',
          overflowX: 'auto',
        }}
        codeTagProps={{
          style: {
            background: 'transparent',
            whiteSpace: 'pre',
          },
        }}
      >
        {content || ''}
      </SyntaxHighlighter>
    </div>
  );
};

export default memo(CodeViewer);
