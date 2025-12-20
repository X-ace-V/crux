import MarkdownRenderer from '../../chat/MarkdownRenderer';
import CodeViewer from './CodeViewer';

interface MarkdownViewerProps {
  content: string;
  isPreviewMode: boolean;
}

const MarkdownViewer = ({ content, isPreviewMode }: MarkdownViewerProps) => {
  
  if (isPreviewMode) {
    // Rendered View
    return (
      <div className="h-full overflow-auto p-6 custom-scrollbar">
        <MarkdownRenderer content={content} />
      </div>
    );
  }

  // Raw Code View (Reusing CodeViewer for transparency consistency)
  return <CodeViewer content={content} language="markdown" />;
};

export default MarkdownViewer;