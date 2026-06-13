/**
 * Workspace side-panel — shows an aggregated view of all file diffs.
 * Tool logs are now displayed inline in the chat via InlineSteps.
 */

import { useRef, memo } from 'react';
import FullDiffView from './FullDiffView';
import { useWorkspace } from '../../context/WorkspaceContext';
import useIsMobile from '../../hooks/useIsMobile';


const WorkspaceEnvironment = () => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();

  const { fileDiffs } = useWorkspace();

  return (
    <div className="
      glass-surface
      h-full w-full flex flex-col relative
      bg-light-bg dark:bg-dark-bg
      border-l border-light-sidebar/20 dark:border-dark-sidebar/20
      transition-colors duration-200
    ">

      {/* Scrollable diff content */}
      <div
        ref={scrollRef}
        className={`flex-1 overflow-y-auto overflow-x-hidden pb-4 space-y-2 custom-scrollbar ${isMobile ? 'px-4' : 'px-10'}`}
        style={{ paddingTop: '20px' }}
      >
        <FullDiffView diffs={fileDiffs.map(d => ({
            id: d.id,
            filename: d.path,
            operation: d.operation,
            diffContent: d.raw || d.hunks.map(h =>
              h.lines.map(l => {
                const prefix = l.type === 'added' ? '+' : l.type === 'removed' ? '-' : ' ';
                return prefix + l.content;
              }).join('\n')
            ).join('\n')
          }))}
        />
      </div>

    </div>
  );
};

export default memo(WorkspaceEnvironment);
