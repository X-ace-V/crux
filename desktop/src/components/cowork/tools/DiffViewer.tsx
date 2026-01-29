import { useMemo } from 'react';

interface DiffViewerProps {
  content: string;
  maxLines?: number;
}

const DiffViewer = ({ content, maxLines }: DiffViewerProps) => {
  
  const lines = useMemo(() => {
    const allLines = content.split('\n');
    if (maxLines && allLines.length > maxLines) {
      return allLines.slice(0, maxLines);
    }
    return allLines;
  }, [content, maxLines]);

  return (
    <div className="w-full overflow-hidden rounded-md bg-black font-mono text-[11px] leading-[1.4]">
      {lines.map((line, index) => {
        
        let bgClass = 'bg-transparent';
        let textClass = 'text-white/80';
        
        if (line.startsWith('+')) {
          bgClass = 'bg-[#1f6feb]/30'; // Dark Green-ish Blue (Github Dark Theme style) or just Green
          bgClass = 'bg-[rgba(46,160,67,0.15)]'; // Github Dark Green
          textClass = 'text-[#7ee787]';
        } else if (line.startsWith('-')) {
          bgClass = 'bg-[rgba(248,81,73,0.15)]'; // Github Dark Red
          textClass = 'text-[#ff7b72]';
        } else if (line.startsWith('@@')) {
          textClass = 'text-[#d2a8ff]'; // Github Purple for headers
        }

        return (
          <div key={index} className={`flex ${bgClass} px-2 whitespace-pre-wrap break-all`}>
            {/* Marker */}
            <span className="w-3 shrink-0 inline-block opacity-50 select-none">
              {line.startsWith('+') ? '+' : line.startsWith('-') ? '-' : ''}
            </span>
            
            {/* Code */}
            <span className={`${textClass} flex-1`}>
              {line.substring(1) || ' '}
            </span>
          </div>
        );
      })}
    </div>
  );
};

export default DiffViewer;