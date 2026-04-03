/**
 * Main Cowork side-panel with a tabbed layout: "Logs" shows a live feed of
 * tool activity, "Diff" shows an aggregated view of all file changes.
 */

import { useState, useRef, useEffect } from 'react';
import ToolCard from './tools/ToolCard';
import DiffTool from './tools/DiffTool';
import FullDiffView from './FullDiffView';
import { useCowork } from '../../context/CoworkContext';
import { getToolSummary, getToolInput, getToolOutput } from './tools/getToolSummary';
import useIsMobile from '../../hooks/useIsMobile';


const CoworkEnvironment = () => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<'logs' | 'diff'>('logs');
  const isMobile = useIsMobile();

  const { toolEvents, fileDiffs, isAgentWorking } = useCowork();

  // Auto-scroll to bottom when new events arrive
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [toolEvents.length]);

  return (
    <div className="
      h-full w-full flex flex-col relative
      bg-light-bg dark:bg-dark-bg
      border-l border-light-sidebar/20 dark:border-dark-sidebar/20
      transition-colors duration-200
    ">

      {/* Logs / Diff tab switcher — floats above the scrollable area */}
      <div className={`absolute top-4 z-20 flex items-center gap-4 ${isMobile ? 'left-4' : 'left-10'}`}>
        <button
          onClick={() => setActiveTab('logs')}
          className={`text-sm font-medium transition-colors cursor-pointer ${
            activeTab === 'logs'
              ? 'text-black dark:text-white'
              : 'text-[#666] hover:text-[#999]'
          }`}
        >
          Logs
        </button>
        <button
          onClick={() => setActiveTab('diff')}
          className={`text-sm font-medium transition-colors cursor-pointer ${
            activeTab === 'diff'
              ? 'text-black dark:text-white'
              : 'text-[#666] hover:text-[#999]'
          }`}
        >
          Diff
        </button>
      </div>

      {/* Scrollable content — CSS mask fades the top so cards slide under the tabs */}
      <div
        ref={scrollRef}
        className={`flex-1 overflow-y-auto overflow-x-hidden pb-4 space-y-2 custom-scrollbar ${isMobile ? 'px-4' : 'px-10'}`}
        style={{
          paddingTop: '60px',
          maskImage: 'linear-gradient(to bottom, transparent 0px, transparent 40px, black 60px, black 100%)',
          WebkitMaskImage: 'linear-gradient(to bottom, transparent 0px, transparent 40px, black 60px, black 100%)'
        }}
      >
        {activeTab === 'logs' ? (
          <>
            {toolEvents.length === 0 ? (
              <div className="h-32 flex items-center justify-center text-[#666] text-sm">
                {isAgentWorking ? 'Agent is working...' : 'No tool activity yet'}
              </div>
            ) : (
              toolEvents.map((event) => {
                // Skip mcp_app events (rendered inline in chat) — except web_search which also shows as a log
                if (event.displayType === 'mcp_app' && event.data?.appType !== 'web_search') return null;

                // Diff events use a dedicated component with truncated preview + "See full diff"
                if (event.displayType === 'diff') {
                  return (
                    <DiffTool
                      key={event.id}
                      filename={event.data.filePath || ''}
                      diffContent={event.data.diff || ''}
                      onSeeFullDiff={() => setActiveTab('diff')}
                    />
                  );
                }

                // Everything else renders in the generic ToolCard
                return (
                  <ToolCard
                    key={event.id}
                    toolName={event.tool}
                    summary={getToolSummary(event)}
                    status={event.status}
                    input={getToolInput(event)}
                    output={getToolOutput(event)}
                  />
                );
              })
            )}
          </>
        ) : (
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
        )}
      </div>

    </div>
  );
};

export default CoworkEnvironment;
