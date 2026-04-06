import { memo } from 'react';
interface ImageViewerProps {
  content: string;
}

const ImageViewer = ({ content }: ImageViewerProps) => {
  return (
    <div className="flex items-center justify-center h-full p-4">
      <img 
        src={content} 
        alt="Preview" 
        className="max-w-full max-h-full object-contain rounded-md shadow-sm" 
      />
    </div>
  );
};

export default memo(ImageViewer);