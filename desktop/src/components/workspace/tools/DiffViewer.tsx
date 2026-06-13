/**
 * Line-by-line diff renderer with per-line syntax highlighting, line numbers, and hunk headers.
 * Used by DiffTool for truncated previews and FullDiffView for the complete diff tab.
 */

import { useMemo, memo} from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useTheme } from '../../../context/ThemeContext';
import { parseDiff, getChangedLinesOnly } from '../../../utils/diffParser';
import { getLanguageFromPath } from '../../../utils/fileContentParser';
import type { ParsedDiffLine } from '../../../utils/diffParser';

interface DiffViewerProps {
  content: string;
  filename?: string;
  maxLines?: number;
  showLineNumbers?: boolean;
  showHunkHeaders?: boolean;
  truncated?: boolean;
}

const DiffViewer = ({
  content,
  filename,
  maxLines = 200,
  showLineNumbers = true,
  showHunkHeaders = true,
  truncated = false,
}: DiffViewerProps) => {

  const { theme } = useTheme();
  const language = filename ? getLanguageFromPath(filename) : 'text';

  const { hunks, isEmpty, isTooLarge } = useMemo(() => {
    const parsed = parseDiff(content, maxLines);

    if (parsed.hunks.length === 0) {
      return { hunks: [], isEmpty: true, isTooLarge: false, totalLines: 0 };
    }

    // In truncated mode, strip context lines and show only additions/deletions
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
          {showHunkHeaders && (
            <HunkHeader header={hunk.header} />
          )}

          {hunk.lines.map((line, lineIndex) => (
            <DiffLine
              key={`${hunkIndex}-${lineIndex}`}
              line={line}
              showLineNumber={showLineNumbers}
              language={language}
              theme={theme}
            />
          ))}
        </div>
      ))}

      {isTooLarge && !truncated && (
        <div className="px-3 py-2 text-center text-[#f85149] text-xs border-t border-[#d0d7de] dark:border-[#30363d]">
          File is too large
        </div>
      )}
    </div>
  );
};

/** Displays the @@ line-range header for each diff hunk. */
const HunkHeader = ({ header }: { header: string }) => {
  // Extract just the @@ range markers, dropping any trailing function context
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

// Inline Prism overrides — keeps highlighting from fighting the diff row layout
const highlightStyle = {
  margin: 0,
  padding: 0,
  fontSize: '11px',
  lineHeight: 'inherit',
  background: 'transparent',
  fontFamily: 'inherit',
  display: 'inline',
};

const DiffLine = ({
  line,
  showLineNumber,
  language,
  theme,
}: {
  line: ParsedDiffLine;
  showLineNumber: boolean;
  language: string;
  theme: string;
}) => {
  const isDark = theme === 'dark';

  // Per-type visual styling: background tints, +/- markers, and gutter colours
  const styles = {
    added: {
      bg: 'bg-[rgba(46,160,67,0.08)] dark:bg-[rgba(46,160,67,0.15)]',
      marker: '+',
      markerColor: 'text-[#1a7f37] dark:text-[#7ee787]',
      lineNoBg: 'bg-[rgba(46,160,67,0.05)] dark:bg-[rgba(46,160,67,0.1)]',
    },
    removed: {
      bg: 'bg-[rgba(248,81,73,0.08)] dark:bg-[rgba(248,81,73,0.15)]',
      marker: '-',
      markerColor: 'text-[#cf222e] dark:text-[#ff7b72]',
      lineNoBg: 'bg-[rgba(248,81,73,0.05)] dark:bg-[rgba(248,81,73,0.1)]',
    },
    context: {
      bg: 'bg-transparent',
      marker: ' ',
      markerColor: 'text-transparent',
      lineNoBg: 'bg-transparent',
    },
  };

  const style = styles[line.type];

  return (
    <div className={`flex ${style.bg} hover:brightness-110 transition-all`}>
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
          {/* Removed lines don't have a destination line number */}
          {line.type !== 'removed' ? line.lineNo : ''}
        </span>
      )}

      <span className={`
        w-5 shrink-0
        text-center
        select-none
        ${style.markerColor}
        opacity-70
      `}>
        {style.marker}
      </span>

      <span className="flex-1 px-1 whitespace-pre-wrap break-all [&_pre]:bg-transparent! [&_pre]:p-0! [&_pre]:m-0! [&_code]:bg-transparent!">
        {line.content ? (
          <SyntaxHighlighter
            language={language}
            style={isDark ? oneDark : oneLight}
            customStyle={highlightStyle}
            codeTagProps={{ style: { background: 'transparent', fontFamily: 'inherit' } }}
            PreTag="span"
            CodeTag="span"
          >
            {line.content}
          </SyntaxHighlighter>
        ) : (
          '\u00A0' // Non-breaking space keeps empty lines at full row height
        )}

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

export default memo(DiffViewer);
