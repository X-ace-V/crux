import { memo } from 'react';
import FadeClip from '../../common/FadeClip';
/** Renders glob/grep search results — displays the pattern used and matching output. */

export type SearchType = 'glob' | 'grep';

interface SearchToolProps {
  type: SearchType;
  pattern: string;
  result: string;
}

const SearchTool = ({ type, pattern, result }: SearchToolProps) => {
  const label = type === 'glob' ? 'searching file' : 'searching content';

  return (
    <div className="w-full rounded-xl bg-black text-[#A0A0A0] p-2.5 font-mono text-[11px] flex flex-col gap-1.5">
      <div className="flex items-start text-[#A0A0A0]">
        <span className="shrink-0 text-[11px]">{label} : </span>
        <FadeClip className="ml-2 text-white italic flex-1 min-w-0 text-[11px]">{`${pattern}`}</FadeClip>
      </div>
      <div className="text-white/90 whitespace-pre-wrap font-mono text-[11px] leading-[1.3]">
        {result}
      </div>
    </div>
  );
};

export default memo(SearchTool);
