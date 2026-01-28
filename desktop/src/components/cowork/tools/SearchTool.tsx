import ToolCard from './ToolCard';

export type SearchType = 'glob' | 'grep';

interface SearchToolProps {
  type: SearchType;
  pattern: string;
  result: string;
}

const SearchTool = ({ type, pattern, result }: SearchToolProps) => {
  
  const label = type === 'glob' ? 'searching file' : 'searching content';

  return (
    <ToolCard className="flex flex-col gap-1.5">
      
      {/* Header */}
      <div className="flex items-start text-[#A0A0A0]">
        <span className="shrink-0 text-[11px]">{label} : </span>
        <span className="ml-2 text-white italic truncate text-[11px]">{`${pattern}`}</span>
      </div>

      {/* Result */}
      <div className="text-white/90 whitespace-pre-wrap font-mono text-[11px] leading-[1.3]">
        {result}
      </div>

    </ToolCard>
  );
};

export default SearchTool;