import ToolCard from './ToolCard';
import CoworkCodeViewer from './CoworkCodeViewer';
import { parseFileContent, getLanguageFromPath } from '../../../utils/fileContentParser';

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

  // Parse content for read tool to remove <file> tags, line numbers, and footer
  const displayContent = type === 'read'
    ? parseFileContent(content).content
    : content;

  // Get language from file path for syntax highlighting
  const language = type === 'web' ? 'html' : getLanguageFromPath(target);

  return (
    <ToolCard className="flex flex-col gap-1.5">

      {/* Header Row */}
      <div className="flex items-center text-[#A0A0A0] text-[12px]">
        <span>{headerPrefix} : </span>
        {/* Slightly larger text for filename to make it pop, but still small */}
        <span className="ml-2 text-white/90 truncate text-[12px]">{`${target}`}</span>
      </div>

      {/* Content Area (Miniaturized Truncation) */}
      {/* Reduced max-h from 105px to 75px */}
      <div className="max-h-36.25 overflow-hidden relative">
        <CoworkCodeViewer content={displayContent} language={language} />

        {/* Fade Out Effect */}
        <div className="absolute bottom-0 left-0 w-full h-6 bg-linear-to-t from-black to-transparent pointer-events-none" />
      </div>
    </ToolCard>
  );
};

export default FileTool;