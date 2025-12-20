import CodeViewer from './CodeViewer';

interface HtmlViewerProps {
  content: string;
  isPreviewMode: boolean;
}

const HtmlViewer = ({ content, isPreviewMode }: HtmlViewerProps) => {
  
  if (isPreviewMode) {
    // Rendered View using iframe to isolate styles
    return (
      <div className="w-full h-full bg-white">
        <iframe 
          srcDoc={content} 
          title="HTML Preview"
          className="w-full h-full border-none"
          sandbox="allow-scripts" // Basic security, allow scripts if needed
        />
      </div>
    );
  }

  // Raw Code View
  return <CodeViewer content={content} language="html" />;
};

export default HtmlViewer;