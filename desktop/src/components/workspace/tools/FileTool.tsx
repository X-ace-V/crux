import { memo } from 'react';
/**
 * Renders a file read/write or web-fetch preview with syntax-highlighted,
 * height-capped content that fades out when truncated.
 */

import FadeClip from '../../common/FadeClip';
import WorkspaceCodeViewer from './WorkspaceCodeViewer';
import { parseFileContent, getLanguageFromPath } from '../../../utils/fileContentParser';
import { cleanPath } from './getToolSummary';

export type FileActionType = 'read' | 'write' | 'web';

interface FileToolProps {
  type: FileActionType;
  target: string;
  content: string;
}

const FileTool = ({ type, target, content }: FileToolProps) => {
  let headerPrefix = '';
  if (type === 'read') headerPrefix = 'Reading';
  else if (type === 'write') headerPrefix = 'Writing';
  else if (type === 'web') headerPrefix = 'Web';

  // Read operations store metadata alongside content — extract just the body
  const displayContent = type === 'read'
    ? parseFileContent(content).content
    : content;

  const language = type === 'web' ? 'html' : getLanguageFromPath(target);

  return (
    <div className="w-full rounded-xl bg-black text-[#A0A0A0] p-2.5 font-mono text-[11px] flex flex-col gap-1.5">
      <div className="flex items-center text-[#A0A0A0] text-[12px] min-w-0 overflow-hidden">
        <span className="shrink-0">{headerPrefix} : </span>
        <FadeClip className="ml-2 text-white/90 flex-1 min-w-0 text-[12px]">{cleanPath(target)}</FadeClip>
      </div>
      <div className="max-h-36.25 overflow-hidden relative">
        <WorkspaceCodeViewer content={displayContent} language={language} />
        <div className="absolute bottom-0 left-0 w-full h-6 bg-linear-to-t from-black to-transparent pointer-events-none" />
      </div>
    </div>
  );
};

export default memo(FileTool);
