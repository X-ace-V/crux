import { memo } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../../context/ThemeContext';

interface CodeViewerProps {
  content: string;
  language?: string;
}

const CodeViewer = ({ content, language = 'text' }: CodeViewerProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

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