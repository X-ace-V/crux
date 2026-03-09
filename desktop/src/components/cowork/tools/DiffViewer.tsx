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
  
  const { hunks, isEmpty, isTooLarge } = useMemo(() => {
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
      <div className="w-full rounded-md bg-white dark:bg-black p-4 text-center text-[#6e7681] text-xs">
        No changes
      </div>
    );
  }

  return (
    <div className="w-full overflow-hidden rounded-md bg-white dark:bg-black font-mono text-[11px] leading-normal">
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

      {/* Truncation footer - only in full diff view, not preview */}
      {isTooLarge && !truncated && (
        <div className="px-3 py-2 text-center text-[#f85149] text-xs border-t border-[#d0d7de] dark:border-[#30363d]">
          File is too large
        </div>
      )}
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
      bg-[rgba(130,80,223,0.06)] dark:bg-[rgba(130,80,223,0.1)]
      text-[#8250df] dark:text-[#d2a8ff]
      text-[10px]
      border-y border-[#d0d7de] dark:border-[#30363d]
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
      bg: 'bg-[rgba(46,160,67,0.08)] dark:bg-[rgba(46,160,67,0.15)]',
      text: 'text-[#1a7f37] dark:text-[#7ee787]',
      marker: '+',
      lineNoBg: 'bg-[rgba(46,160,67,0.05)] dark:bg-[rgba(46,160,67,0.1)]',
    },
    removed: {
      bg: 'bg-[rgba(248,81,73,0.08)] dark:bg-[rgba(248,81,73,0.15)]',
      text: 'text-[#cf222e] dark:text-[#ff7b72]',
      marker: '-',
      lineNoBg: 'bg-[rgba(248,81,73,0.05)] dark:bg-[rgba(248,81,73,0.1)]',
    },
    context: {
      bg: 'bg-transparent',
      text: 'text-[#1f2328] dark:text-[#e6edf3]',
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
          border-r border-[#d0d7de] dark:border-[#30363d]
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