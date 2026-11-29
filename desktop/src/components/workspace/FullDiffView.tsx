import { memo } from 'react';
/**
 * Aggregated diff view for the "Diff" tab — lists every changed file with
 * operation badges (created/deleted), +/- stats, and full diff content.
 */

import FadeClip from '../common/FadeClip';
import DiffViewer from './tools/DiffViewer';
import { cleanPath } from './tools/getToolSummary';

export interface FileDiff {
  id: string;
  filename: string;
  diffContent: string;
  operation?: 'created' | 'modified' | 'deleted';
}

interface FullDiffViewProps {
  diffs: FileDiff[];
}

/** Count additions/deletions from raw unified diff text, ignoring the +++ / --- file headers. */
const getDiffStats = (diffContent: string) => {
  const lines = diffContent.split('\n');
  let additions = 0;
  let deletions = 0;

  lines.forEach(line => {
    if (line.startsWith('+') && !line.startsWith('+++')) additions++;
    if (line.startsWith('-') && !line.startsWith('---')) deletions++;
  });
  
  return { additions, deletions };
};

const FullDiffView = ({ diffs }: FullDiffViewProps) => {
  
  if (diffs.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-[#666] text-sm">
        No file changes yet
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {diffs.map((file) => (
        <div 
          key={file.id} 
          className="rounded-md bg-white dark:bg-black overflow-hidden"
        >
          
          <div className="
            px-3 py-2
            bg-white dark:bg-black
            flex items-center justify-between
          ">
            <div className="flex items-center gap-2 min-w-0 overflow-hidden">
              <svg
                className="w-4 h-4 text-[#8B949E] shrink-0"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                />
              </svg>

              <FadeClip className="text-[#1f2328] dark:text-[#E6EDF3] text-[12px] font-mono flex-1 min-w-0">
                {cleanPath(file.filename)}
              </FadeClip>

              {/* Only show badge for created/deleted — "modified" is the implicit default */}
              {file.operation && file.operation !== 'modified' && (
                <span className={`
                  text-[9px] px-1.5 py-0.5 rounded font-medium uppercase
                  ${file.operation === 'created'
                    ? 'bg-[rgba(46,160,67,0.15)] text-[#1a7f37] dark:bg-[rgba(46,160,67,0.2)] dark:text-[#7ee787]'
                    : 'bg-[rgba(248,81,73,0.15)] text-[#cf222e] dark:bg-[rgba(248,81,73,0.2)] dark:text-[#ff7b72]'
                  }
                `}>
                  {file.operation}
                </span>
              )}
            </div>

            {(() => {
              const stats = getDiffStats(file.diffContent);
              return (
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <span className="text-[#3fb950]">+{stats.additions}</span>
                  <span className="text-[#f85149]">-{stats.deletions}</span>
                </div>
              );
            })()}
          </div>

          <div className="p-0">
            <DiffViewer
              content={file.diffContent}
              filename={file.filename}
              maxLines={200}
              showLineNumbers={true}
              showHunkHeaders={true}
              truncated={false}
            />
          </div>

        </div>
      ))}
    </div>
  );
};

export default memo(FullDiffView);