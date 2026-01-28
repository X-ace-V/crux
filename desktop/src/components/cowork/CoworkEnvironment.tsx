import { useRef, useEffect } from 'react';
import FileTool, { type FileActionType } from './tools/FileTool';
import BashTool from './tools/BashTool';
import SearchTool, { type SearchType } from './tools/SearchTool';

// --- Dummy Data Types ---
type ToolEvent = 
  | { id: string; type: 'read' | 'write' | 'web'; target: string; content: string }
  | { id: string; type: 'bash'; command: string; output?: string }
  | { id: string; type: 'glob' | 'grep'; pattern: string; result: string };

// --- Dummy Data ---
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
  }
];

const CoworkEnvironment = () => {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom (optional, good for feeds)
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, []);

  return (
    <div className="
      h-full w-full flex flex-col
      bg-light-bg dark:bg-dark-bg
      border-l border-light-sidebar/20 dark:border-dark-sidebar/20
      transition-colors duration-200
    ">
      
      {/* Scrollable Feed Area */}
      <div 
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-10 pb-4 space-y-4 custom-scrollbar"
        style={{
          // 1. Initial content starts below the invisible header
          paddingTop: '60px', 
          
          // 2. Strict Masking Logic:
          maskImage: 'linear-gradient(to bottom, transparent 0px, transparent 40px, black 60px, black 100%)',
          WebkitMaskImage: 'linear-gradient(to bottom, transparent 0px, transparent 40px, black 60px, black 100%)'
        }}
      >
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

          return null;
        })}
      </div>

    </div>
  );
};

export default CoworkEnvironment;