import ToolCard from './ToolCard';

interface BashToolProps {
  command: string;
  output?: string;
}

const BashTool = ({ command, output }: BashToolProps) => {
  return (
    <ToolCard className="flex flex-col gap-1">
      
      {/* Header */}
      <div className="text-[#A0A0A0] italic text-[10px]">
        bash
      </div>

      {/* Command */}
      <div className="flex items-start">
        <span className="text-white shrink-0 text-[11px]">command : </span>
        <span className="ml-2 text-white break-all text-[11px]">{command}</span>
      </div>

      {/* Output */}
      {output && (
        <div className="mt-0.5 pl-0 text-white/80 whitespace-pre-wrap font-mono text-[11px] leading-[1.3]">
          {output}
        </div>
      )}

    </ToolCard>
  );
};

export default BashTool;