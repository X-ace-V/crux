import { memo } from 'react';
interface PdfViewerProps {
  content: string;
}

const PdfViewer = ({ content }: PdfViewerProps) => {
  return (
    <div className="w-full h-full bg-[#323639]">
      <iframe 
        src={content} 
        title="PDF Viewer"
        className="w-full h-full border-none" 
      />
    </div>
  );
};

export default memo(PdfViewer);