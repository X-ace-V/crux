import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import WebSourcesRenderer from './citations/WebSourcesRenderer';
import SourcesToggle from './citations/SourcesToggle';
import CopyButton from '../common/CopyButton';
import ThinkingProcess from './ThinkingProcess';
import { useMemo } from 'react';
import { parseCitations } from './citations/CitationParser';
import type { Source, ArtifactFile } from '../../types/chat';
import { useEnvironment } from '../../context/EnvironmentContext';
import FileAttachmentGrid from '../uploads/FileAttachmentGrid';

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';
  const isWebSearch = !!message.isWebSearch;
  const isAgentMode = !!message.isAgentMode; 
  const { openThoughts } = useEnvironment();

  // Extract rich sources from thinkingSteps
  const richSources: Source[] = useMemo(() => {
    if (!message.thinkingSteps) return [];
    
    const sources: Source[] = [];
    for (const step of message.thinkingSteps) {
      for (const subEvent of step.subEvents) {
        if (subEvent.type === 'sources' && subEvent.sources) {
          sources.push(...subEvent.sources);
        }
      }
    }
    return sources;
  }, [message.thinkingSteps]);

  // Parse citations for web search messages
  const allCitations = useMemo(() => {
    if (!isWebSearch || !message.content) return [];
    const parsed = parseCitations(message.content, richSources);
    return parsed.allCitations;
  }, [message.content, isWebSearch, richSources]);

  if (isUser) {
    return (
      <div className="flex flex-col w-full items-end mb-6">
        {/* Render Attachments Grid ABOVE the text bubble */}
        {message.attachments && message.attachments.length > 0 && (
          <div className="mb-2 mr-1">
             <FileAttachmentGrid attachments={message.attachments} />
          </div>
        )}

        {/* Only render text bubble if there is content */}
        {message.content && (
          <div className="
            max-w-[60%] px-5 py-3 rounded-[20px] text-base font-family-satoshi
            bg-[#CAE8BD] text-light-text-primary
            dark:bg-dark-circle-bg dark:text-white
            whitespace-pre-wrap 
          ">
            {message.content}
          </div>
        )}
      </div>
    );
  }

  // Agent Message
  return (
    <div className="flex flex-col w-full justify-start mb-6 group">
      <div className="w-full font-family-satoshi">

        {/* Render Thinking Process if thinkingSteps exist */}
        {message.thinkingSteps && message.thinkingSteps.length > 0 && (
          <ThinkingProcess
            thinkingSteps={message.thinkingSteps}
            isStreaming={!!message.isStreaming}
            isAgentMode={!!message.isAgentMode}
            onThinkingClick={() => {
              const historyToShow = isAgentMode && message.fullThinkingHistory 
                ? message.fullThinkingHistory 
                : message.thinkingSteps || [];
              openThoughts(historyToShow);
            }}
          />
        )}

        {/* Render Content */}
        {message.content && (
          <div className="animate-fade-in">
            {isWebSearch ? (
              <WebSourcesRenderer content={message.content} richSources={richSources} />
            ) : (
              <MarkdownRenderer content={message.content} />
            )}
          </div>
        )}
      </div>

      {/* Bottom actions: Copy + Sources (for web search) + Artifacts (for agent mode) */}
      {!message.isStreaming && message.content && (
        <div className="mt-2 flex items-center justify-start gap-2 animate-fade-in">
          <CopyButton text={message.content} />
          
          {/* Sources toggle - only for web search */}
          {isWebSearch && allCitations.length > 0 && (
            <SourcesToggle citations={allCitations} maxDisplay={5} />
          )}

          {/* Artifacts button - only for agent mode */}
          {message.isAgentMode && message.artifacts && message.artifacts.length > 0 && (
            <ArtifactsButton artifacts={message.artifacts} />
          )}
        </div>
      )}
    </div>
  );
};

interface ArtifactsButtonProps {
  artifacts: ArtifactFile[];
}

const ArtifactsButton = ({ artifacts }: ArtifactsButtonProps) => {
  const { openComputerWithArtifacts } = useEnvironment();

  return (
    <button
      onClick={() => openComputerWithArtifacts(artifacts)}
      className="
        px-3 py-1.5 rounded-lg text-xs font-family-satoshi
        bg-[#E6FADE] text-light-text-primary hover:bg-[#D5E9CD]
        dark:bg-dark-circle-bg dark:text-white dark:hover:bg-[#4B4B4B]
        transition-colors cursor-pointer
      "
    >
      View {artifacts.length} generated {artifacts.length === 1 ? 'file' : 'files'}
    </button>
  );
};

export default MessageBubble;