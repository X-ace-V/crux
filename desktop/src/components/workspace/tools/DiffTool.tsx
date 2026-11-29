import { memo } from 'react';
/**
 * Compact diff preview card — shows a truncated snippet (max 10 lines)
 * with a fade-out and a "See full diff" link to switch to the full diff tab.
 */

import FadeClip from '../../common/FadeClip';
import DiffViewer from './DiffViewer';
import { cleanPath } from './getToolSummary';

interface DiffToolProps {
  filename: string;
  diffContent: string;
  onSeeFullDiff: () => void;
}

const DiffTool = ({ filename, diffContent, onSeeFullDiff }: DiffToolProps) => {
  return (
    <div className="w-full rounded-xl bg-white dark:bg--dark-input text-black/60 dark:text-[#A0A0A0] p-2.5 font-mono text-[11px] flex flex-col gap-2">

      <div className="flex items-center justify-between text-black/40 dark:text-[#A0A0A0] min-w-0">
        <div className="flex items-center min-w-0 overflow-hidden">
          <span className="shrink-0">Diff : </span>
          <FadeClip className="ml-2 text-black/85 dark:text-white/90 flex-1 min-w-0 text-[12px]">{cleanPath(filename)}</FadeClip>
        </div>
      </div>

      <div className="relative">
        <DiffViewer
          content={diffContent}
          filename={filename}
          maxLines={10}
          truncated={true}
          showHunkHeaders={false}
        />

        <div className="absolute bottom-0 left-0 w-full h-6 bg-linear-to-t from-white dark:from--dark-input to-transparent pointer-events-none" />
      </div>

      <button
        onClick={onSeeFullDiff}
        className="
          self-start mt-1
          text-[10px] font-medium
          text-[#339cff] hover:text-[#339cff]/80
          transition-colors cursor-pointer
        "
      >
        See full diff
      </button>

    </div>
  );
};

export default memo(DiffTool);
