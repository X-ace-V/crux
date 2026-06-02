import { memo } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../../context/ThemeContext';

interface CodeViewerProps {
  content: string;
  language?: string;
  isEditing?: boolean;
  onChange?: (value: string) => void;
}

const CodeViewer = ({ content, language = 'text', isEditing = false, onChange }: CodeViewerProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  if (isEditing) {
    return (
      <div className="absolute inset-0 w-full h-full overflow-hidden">
        <textarea
          value={content}
          onChange={(e) => onChange?.(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          className="code-scrollbar w-full h-full resize-none outline-none border-none bg-transparent"
          style={{
            margin: 0,
            padding: '20px',
            fontSize: '14px',
            lineHeight: 1.5,
            fontFamily:
              'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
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
        wrapLongLines
        customStyle={{
          margin: 0,
          padding: '20px',
          height: '100%',
          fontSize: '14px',
          background: 'transparent',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          overflowWrap: 'anywhere',
          overflowX: 'hidden',
        }}
        codeTagProps={{
          style: {
            background: 'transparent',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
          },
        }}
      >
        {content || ''}
      </SyntaxHighlighter>
    </div>
  );
};

export default memo(CodeViewer);
