import type { Message } from '../../types/chat';
import MarkdownRenderer from './MarkdownRenderer';
import WebSourcesRenderer from './citations/WebSourcesRenderer';
import SourcesToggle from './citations/SourcesToggle';
import CopyButton from '../common/CopyButton';
import ThinkingProcess from './ThinkingProcess';
import { useMemo } from 'react';
import { parseCitations } from './citations/CitationParser';
import type { Source } from '../../types/chat';

interface MessageBubbleProps {
  message: Message;
}

const MessageBubble = ({ message }: MessageBubbleProps) => {
  const isUser = message.role === 'user';
  const isWebSearch = !!message.isWebSearch;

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

  // Parse citations for web search messages (for SourcesToggle)
  const allCitations = useMemo(() => {
    if (!isWebSearch || !message.content) return [];
    const parsed = parseCitations(message.content, richSources);
    return parsed.allCitations;
  }, [message.content, isWebSearch, richSources]);

  if (isUser) {
    return (
      <div className="flex w-full justify-end mb-6">
        <div className="
          max-w-[60%] px-5 py-3 rounded-[20px] text-base font-family-satoshi
          bg-[#CAE8BD] text-[#3D3D3A]
          dark:bg-[#3B3B3B] dark:text-white
          whitespace-pre-wrap 
        ">
          {message.content}
        </div>
      </div>
    );
  }

  // Agent Message
  return (
    <div className="flex flex-col w-full justify-start mb-6 group">
      <div className="w-full font-family-satoshi">

        {/* 1. Render Thinking Process if thinkingSteps exist */}
        {message.thinkingSteps && message.thinkingSteps.length > 0 && (
          <ThinkingProcess
            thinkingSteps={message.thinkingSteps}
            isStreaming={!!message.isStreaming}
          />
        )}

        {/* 2. Render Content */}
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

      {/* 3. Bottom actions: Copy + Sources (for web search) */}
      {!message.isStreaming && message.content && (
        <div className="mt-2 flex items-center justify-start gap-2 animate-fade-in">
          <CopyButton text={message.content} />
          
          {/* Sources toggle - only for web search */}
          {isWebSearch && allCitations.length > 0 && (
            <SourcesToggle citations={allCitations} maxDisplay={3} />
          )}
        </div>
      )}
    </div>
  );
};

export default MessageBubble;