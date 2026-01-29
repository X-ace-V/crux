import { useState, useRef, useEffect } from 'react';
import FileTool, { type FileActionType } from './tools/FileTool';
import BashTool from './tools/BashTool';
import SearchTool, { type SearchType } from './tools/SearchTool';
import TodoTool, { type TodoItem } from './tools/TodoTool';
import DiffTool from './tools/DiffTool';
import FullDiffView, { type FileDiff } from './FullDiffView';

// --- Dummy Data Types ---
type ToolEvent = 
  | { id: string; type: 'read' | 'write' | 'web'; target: string; content: string }
  | { id: string; type: 'bash'; command: string; output?: string }
  | { id: string; type: 'glob' | 'grep'; pattern: string; result: string }
  | { id: string; type: 'todo'; tasks: TodoItem[] }
  | { id: string; type: 'diff'; filename: string; diffContent: string };

// --- Dummy Diff Data ---
const DUMMY_DIFFS: FileDiff[] = [
  {
    id: 'd1',
    filename: 'src/App.tsx',
    diffContent: `@@ -2,12 +2,14 @@ import { useRef, useEffect } from 'react';
 import FileTool, { type FileActionType } from './tools/FileTool';
 import BashTool from './tools/BashTool';
 import SearchTool, { type SearchType } from './tools/SearchTool';
+import TodoTool, { type TodoItem } from './tools/TodoTool';

 // --- Dummy Data Types ---
 type ToolEvent =
   | { id: string; type: 'read' | 'write' | 'web'; target: string; content: string }
   | { id: string; type: 'bash'; command: string; output?: string }
-  | { id: string; type: 'glob' | 'grep'; pattern: string; result: string };
+  | { id: string; type: 'glob' | 'grep'; pattern: string; result: string }
+  | { id: string; type: 'todo'; tasks: TodoItem[] };`
  },
  {
    id: 'd2',
    filename: 'src/components/Header.tsx',
    diffContent: `@@ -1,5 +1,9 @@
 import React from 'react';
+import { useTheme } from '../context/ThemeContext';

 const Header = () => {
+  const { isDark } = useTheme();
+
   return (
-    <header className="h-12 bg-white">
+    <header className={\`h-12 \${isDark ? 'bg-black' : 'bg-white'}\`}>`
  }
];

// --- Dummy Events ---
const DUMMY_EVENTS: ToolEvent[] = [
  {
    id: '1',
    type: 'bash',
    command: 'ls -a',
    output: '.git\nhello.txt\nsrc/\npackage.json'
  },
  {
    id: '2',
    type: 'read',
    target: 'hello.txt',
    content: `file content not the whole content but some we will truncate after maybe 4 5 lines
file content not the whole content but some we will truncate after maybe 4 5 lines
file content not the whole content but some we will truncate after maybe 4 5 lines
file content not the whole content but some we will truncate after maybe 4 5 lines
This line should be faded out or hidden.`
  },
  {
    id: '3',
    type: 'write',
    target: 'src/App.tsx',
    content: `import React from 'react';
import { BrowserRouter } from 'react-router-dom';

function App() {
  return (
    <BrowserRouter>
      {/* This content represents a file write operation */}
    </BrowserRouter>
  );
}`
  },
  {
    id: '4',
    type: 'web',
    target: 'https://example.com',
    content: `<!DOCTYPE html>
<html>
<head>
    <title>Example Domain</title>
</head>
<body>
    <h1>Example Domain</h1>
    <p>This domain is for use in illustrative examples in documents.</p>
</body>
</html>`
  },
  {
    id: '5',
    type: 'glob',
    pattern: '**/*.txt, *',
    result: 'src/types.ts\nsrc/index.tsx\nREADME.md'
  },
  {
    id: '6',
    type: 'grep',
    pattern: 'google, maybe some more content',
    result: 'Found matches in 3 files:\n- src/api.ts:24\n- src/utils.ts:10\n- package.json:15'
  },
  {
    id: '7',
    type: 'todo',
    tasks: [
      { id: 't1', text: 'Initialize project structure', completed: true },
      { id: 't2', text: 'Configure TypeScript', completed: true },
      { id: 't3', text: 'Setup Tailwind CSS', completed: false },
      { id: 't4', text: 'Implement routing', completed: false },
    ]
  },
  {
    id: '8',
    type: 'diff',
    filename: 'src/App.tsx',
    diffContent: DUMMY_DIFFS[0].diffContent
  }
];

const CoworkEnvironment = () => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<'logs' | 'diff'>('logs');

  // Auto-scroll to bottom
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, []);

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
            {DUMMY_EVENTS.map((event) => {
              
              if (event.type === 'read' || event.type === 'write' || event.type === 'web') {
                return (
                  <FileTool 
                    key={event.id}
                    type={event.type as FileActionType}
                    target={event.target}
                    content={event.content}
                  />
                );
              }

              if (event.type === 'bash') {
                return (
                  <BashTool 
                    key={event.id}
                    command={event.command}
                    output={event.output}
                  />
                );
              }

              if (event.type === 'glob' || event.type === 'grep') {
                return (
                  <SearchTool 
                    key={event.id}
                    type={event.type as SearchType}
                    pattern={event.pattern}
                    result={event.result}
                  />
                );
              }

              if (event.type === 'todo') {
                return (
                  <TodoTool 
                    key={event.id}
                    tasks={event.tasks}
                  />
                );
              }

              if (event.type === 'diff') {
                return (
                  <DiffTool
                    key={event.id}
                    filename={event.filename}
                    diffContent={event.diffContent}
                    onSeeFullDiff={() => setActiveTab('diff')}
                  />
                );
              }

              return null;
            })}
          </>
        ) : (
          <FullDiffView diffs={DUMMY_DIFFS} />
        )}
      </div>

    </div>
  );
};

export default CoworkEnvironment;