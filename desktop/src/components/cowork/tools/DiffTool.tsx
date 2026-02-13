import ToolCard from './ToolCard';
import DiffViewer from './DiffViewer';

interface DiffToolProps {
  filename: string;
  diffContent: string;
  onSeeFullDiff: () => void;
}

const DiffTool = ({ filename, diffContent, onSeeFullDiff }: DiffToolProps) => {
  return (
    <ToolCard className="flex flex-col gap-2">
      
      {/* Header */}
      <div className="flex items-center justify-between text-[#A0A0A0]">
        <div className="flex items-center">
          <span>Diff : </span>
          <span className="ml-2 text-white/90 truncate text-[12px]">{`${filename}`}</span>
        </div>
      </div>

      {/* Truncated Diff Content (Max 10 lines) */}
      <div className="relative">
        <DiffViewer 
          content={diffContent} 
          maxLines={10} 
          truncated={true}
          showHunkHeaders={false}
        />
        
        {/* Fade Out Effect */}
        <div className="absolute bottom-0 left-0 w-full h-6 bg-linear-to-t from-black to-transparent pointer-events-none" />
      </div>

      {/* Action Button */}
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

    </ToolCard>
  );
};

export default DiffTool;