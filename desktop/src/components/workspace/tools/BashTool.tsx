import { memo } from 'react';
/** Renders bash command execution results in a terminal-style monospace card. */

interface BashToolProps {
  command: string;
  output?: string;
}

const BashTool = ({ command, output }: BashToolProps) => {
  return (
    <div className="w-full rounded-xl bg-black text-[#A0A0A0] p-2.5 font-mono text-[11px] flex flex-col gap-1">
      <div className="text-[#A0A0A0] italic text-[10px]">bash</div>
      <div className="flex items-start">
        <span className="text-white shrink-0 text-[11px]">command : </span>
        <span className="ml-2 text-white break-all text-[11px]">{command}</span>
      </div>
      {output && (
        <div className="mt-0.5 pl-0 text-white/80 whitespace-pre-wrap font-mono text-[11px] leading-[1.3]">
          {output}
        </div>
      )}
    </div>
  );
};

export default memo(BashTool);
