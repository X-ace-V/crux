import { useMemo } from 'react';
import { parseDiff, getChangedLinesOnly } from '../../../utils/diffParser';
import type { ParsedDiffLine } from '../../../utils/diffParser';

interface DiffViewerProps {
  content: string;
  maxLines?: number;
  showLineNumbers?: boolean;
  showHunkHeaders?: boolean;
  truncated?: boolean; // If true, shows only changed lines with minimal context
}

const DiffViewer = ({ 
  content, 
  maxLines = 200,
  showLineNumbers = true,
  showHunkHeaders = true,
  truncated = false,
}: DiffViewerProps) => {
  
  const { hunks, isEmpty, isTooLarge, totalLines } = useMemo(() => {
    const parsed = parseDiff(content, maxLines);
    
    if (parsed.hunks.length === 0) {
      return { hunks: [], isEmpty: true, isTooLarge: false, totalLines: 0 };
    }

    // For truncated view, get only changed lines with minimal context
    const displayHunks = truncated 
      ? getChangedLinesOnly(parsed, maxLines, 1)
      : parsed.hunks;

    return { 
      hunks: displayHunks, 
      isEmpty: false, 
      isTooLarge: parsed.isTooLarge,
      totalLines: parsed.totalLines,
    };
  }, [content, maxLines, truncated]);

  // Empty state
  if (isEmpty) {
    return (
      <div className="w-full rounded-md bg-black p-4 text-center text-[#6e7681] text-xs">
        No changes
      </div>
    );
  }

  // Too large state
  if (isTooLarge && !truncated) {
    return (
      <div className="w-full rounded-md bg-black p-4 text-center">
        <div className="text-[#f85149] text-sm mb-1">File too large</div>
        <div className="text-[#6e7681] text-xs">
          This diff has {totalLines} lines. Showing diffs over 200 lines is not supported.
        </div>
      </div>
    );
  }

  return (
    <div className="w-full overflow-hidden rounded-md bg-black font-mono text-[11px] leading-normal">
      {hunks.map((hunk, hunkIndex) => (
        <div key={hunkIndex}>
          {/* Hunk Header */}
          {showHunkHeaders && (
            <HunkHeader header={hunk.header} />
          )}
          
          {/* Hunk Lines */}
          {hunk.lines.map((line, lineIndex) => (
            <DiffLine 
              key={`${hunkIndex}-${lineIndex}`}
              line={line}
              showLineNumber={showLineNumbers}
            />
          ))}
        </div>
      ))}
    </div>
  );
};

// Hunk Header Component
const HunkHeader = ({ header }: { header: string }) => {
  // Extract just the @@ part for cleaner display
  const match = header.match(/^(@@ -\d+,?\d* \+\d+,?\d* @@)/);
  const displayHeader = match ? match[1] : header;

  return (
    <div className="
      px-3 py-1.5
      bg-[rgba(130,80,223,0.1)]
      text-[#d2a8ff]
      text-[10px]
      border-y border-[#30363d]
      select-none
    ">
      {displayHeader}
    </div>
  );
};

// Single Diff Line Component
const DiffLine = ({ 
  line, 
  showLineNumber 
}: { 
  line: ParsedDiffLine; 
  showLineNumber: boolean;
}) => {
  
  // Determine styles based on line type
  const styles = {
    added: {
      bg: 'bg-[rgba(46,160,67,0.15)]',
      text: 'text-[#7ee787]',
      marker: '+',
      lineNoBg: 'bg-[rgba(46,160,67,0.1)]',
    },
    removed: {
      bg: 'bg-[rgba(248,81,73,0.15)]',
      text: 'text-[#ff7b72]',
      marker: '-',
      lineNoBg: 'bg-[rgba(248,81,73,0.1)]',
    },
    context: {
      bg: 'bg-transparent',
      text: 'text-[#e6edf3]',
      marker: ' ',
      lineNoBg: 'bg-transparent',
    },
  };

  const style = styles[line.type];

  return (
    <div className={`flex ${style.bg} hover:brightness-110 transition-all`}>
      {/* Line Number */}
      {showLineNumber && (
        <span className={`
          w-10 shrink-0 
          px-2 
          text-right 
          text-[#6e7681] 
          select-none
          border-r border-[#30363d]
          ${style.lineNoBg}
        `}>
          {line.type !== 'removed' ? line.lineNo : ''}
        </span>
      )}
      
      {/* Marker (+/-/space) */}
      <span className={`
        w-5 shrink-0 
        text-center 
        select-none
        ${style.text}
        opacity-70
      `}>
        {style.marker}
      </span>
      
      {/* Content */}
      <span className={`
        flex-1 
        px-1
        whitespace-pre-wrap 
        break-all
        ${style.text}
      `}>
        {line.content}
        
        {/* No newline indicator */}
        {line.noNewline && (
          <span 
            className="ml-2 text-[#6e7681] opacity-60 text-[9px]" 
            title="No newline at end of file"
          >
            ↵
          </span>
        )}
      </span>
    </div>
  );
};

export default DiffViewer;