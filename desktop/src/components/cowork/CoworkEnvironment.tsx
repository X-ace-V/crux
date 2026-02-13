import { useState, useRef, useEffect } from 'react';
import FileTool from './tools/FileTool';
import BashTool from './tools/BashTool';
import SearchTool from './tools/SearchTool';
import TodoTool from './tools/TodoTool';
import DiffTool from './tools/DiffTool';
import FullDiffView from './FullDiffView';
import { useCowork } from '../../context/CoworkContext';


const CoworkEnvironment = () => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<'logs' | 'diff'>('logs');
  
  // Get real data from context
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
      
      {/* Tabbed Header */}
      <div className="absolute top-4 left-10 z-20 flex items-center gap-4">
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

      {/* Scrollable Feed Area */}
      <div 
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-10 pb-4 space-y-4 custom-scrollbar"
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
                
                if (event.displayType === 'file' || event.displayType === 'web') {
                  return (
                    <FileTool 
                      key={event.id}
                      type={event.data.operation === 'created' ? 'write' : event.displayType === 'web' ? 'web' : 'read'}
                      target={event.data.filePath || event.data.url || ''}
                      content={event.data.content || ''}
                    />
                  );
                }

                if (event.displayType === 'terminal') {
                  return (
                    <BashTool 
                      key={event.id}
                      command={event.data.command || ''}
                      output={event.data.stdout || event.data.stderr || ''}
                    />
                  );
                }

                if (event.displayType === 'list') {
                  const matches = event.data.matches || event.data.entries || [];
                  return (
                    <SearchTool 
                      key={event.id}
                      type="glob"
                      pattern={event.data.pattern || event.data.path || ''}
                      result={Array.isArray(matches) ? matches.join('\n') : String(matches)}
                    />
                  );
                }

                if (event.displayType === 'search') {
                  const matches = event.data.matches || [];
                  return (
                    <SearchTool 
                      key={event.id}
                      type="grep"
                      pattern={event.data.pattern || ''}
                      result={Array.isArray(matches) ? matches.join('\n') : String(matches)}
                    />
                  );
                }

                if (event.displayType === 'todo') {
                  const todos = event.data.todos || [];
                  return (
                    <TodoTool 
                      key={event.id}
                      tasks={todos.map((t: any) => ({
                        id: t.id || String(Math.random()),
                        text: t.content || t.text || '',
                        completed: t.status === 'completed' || t.completed || false,
                      }))}
                    />
                  );
                }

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

                // Default: raw display
                return (
                  <div key={event.id} className="p-2 bg-black rounded-md text-white/70 text-xs font-mono">
                    <div className="text-[#A0A0A0] mb-1">{event.tool}</div>
                    <pre className="whitespace-pre-wrap">{JSON.stringify(event.data, null, 2)}</pre>
                  </div>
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