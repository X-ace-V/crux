import DiffViewer from './tools/DiffViewer';

export interface FileDiff {
  id: string;
  filename: string;
  diffContent: string;
}

interface FullDiffViewProps {
  diffs: FileDiff[];
}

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
          className="rounded-md bg-black overflow-hidden"
        >
          
          {/* File Header */}
          <div className="
            px-3 py-2 
            bg-black
            flex items-center justify-between
          ">
            {/* Left: Icon + Filename */}
            <div className="flex items-center gap-2">
              <svg 
                className="w-4 h-4 text-[#8B949E]" 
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
              
              <span className="text-[#E6EDF3] text-[12px] font-mono">
                {file.filename}
              </span>
            </div>

            {/* Right: Diff Stats */}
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

          {/* Full Diff Content */}
          <div className="p-0">
            <DiffViewer content={file.diffContent} />
          </div>

        </div>
      ))}
    </div>
  );
};

export default FullDiffView;