import { memo } from 'react';
/** Prism-based syntax highlighter with a transparent background, designed for embedding inside tool cards. */

import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';

interface CoworkCodeViewerProps {
  content: string;
  language?: string;
}

const CoworkCodeViewer = ({ content, language = 'text' }: CoworkCodeViewerProps) => {
  return (
    <div className="w-full overflow-hidden rounded-md bg-transparent">
      <SyntaxHighlighter
        language={language}
        style={oneDark}
        customStyle={{ 
          margin: 0, 
          padding: '0px', 
          fontSize: '11px',    
          lineHeight: '1.3',        
          background: 'transparent',
          fontFamily: 'monospace',
        }}
        codeTagProps={{
          style: { background: 'transparent' }
        }}
        wrapLines={true}
      >
        {content}
      </SyntaxHighlighter>
    </div>
  );
};

export default memo(CoworkCodeViewer);