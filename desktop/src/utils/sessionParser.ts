import type { Message, ThinkingStep, SearchMode, Source } from '../types/chat';

/**
 * Parse web search session data into Message array
 */
export const parseWebSearchSession = (data: any): Message[] => {
  const messages: Message[] = [];

  for (const turn of data.turns) {
    // User message
    messages.push({
      role: 'user',
      content: turn.user_query
    });

    // Parse thinking steps
    const thinkingSteps = parseThinkingSteps(turn.logs || []);
    
    // Parse sources
    const sources = parseSources(turn.sources || []);

    // Add default thinking step if we have sources but no steps
    if (sources.length > 0 && thinkingSteps.length === 0) {
      thinkingSteps.push({
        id: `step-default-${turn.id}`,
        title: 'Searching the web...',
        subEvents: []
      });
    }

    // Attach sources to thinking steps
    attachSourcesToSteps(thinkingSteps, sources, turn.logs || []);

    // Agent message
    messages.push({
      role: 'agent',
      content: turn.ai_response,
      isStreaming: false,
      isWebSearch: true,
      mode: turn.mode as SearchMode,
      thinkingSteps
    });
  }

  return messages;
};

/**
 * Parse Chat mode chat session data into Message array
 */
export const parseChatSession = (data: any): Message[] => {
  const messages: Message[] = [];

  for (const turn of data.messages || data.turns || []) {
    if (turn.role === 'user' || turn.type === 'user') {
      messages.push({
        role: 'user',
        content: turn.content || turn.message
      });
    } else {
      messages.push({
        role: 'agent',
        content: turn.content || turn.response,
        isStreaming: false
      });
    }
  }

  return messages;
};

/**
 * Parse logs into ThinkingStep array
 */
const parseThinkingSteps = (logs: any[]): ThinkingStep[] => {
  const steps: ThinkingStep[] = [];
  let currentStep: ThinkingStep | null = null;

  for (const log of logs) {
    if (log.type === 'task_start') {
      currentStep = {
        id: `step-${log.id}`,
        title: log.message,
        subEvents: []
      };
      steps.push(currentStep);
    } else if (log.type === 'step_log' || log.type === 'log') {
      if (currentStep) {
        currentStep.subEvents.push({
          type: 'status',
          text: log.message
        });
      } else {
        currentStep = {
          id: `step-${log.id}`,
          title: log.message,
          subEvents: []
        };
        steps.push(currentStep);
      }
    } else if (log.type === 'search_result_log' && currentStep) {
      const match = log.message.match(/SEARCH_QUERY:(.+):SOURCE_COUNT:(\d+)/);
      if (match) {
        currentStep.subEvents.push({
          type: 'status',
          text: match[1]
        });
      }
    }
  }

  return steps;
};

/**
 * Parse raw sources into Source array
 */
const parseSources = (rawSources: any[]): Source[] => {
  return rawSources.map((s: any) => ({
    title: s.title,
    url: s.url,
    description: s.description
  }));
};

/**
 * Attach sources to thinking steps based on search queries
 */
const attachSourcesToSteps = (
  steps: ThinkingStep[],
  sources: Source[],
  logs: any[]
): void => {
  if (steps.length === 0 || sources.length === 0) return;

  const searchQueryLogs = logs.filter((l: any) => l.type === 'search_result_log');
  const numQueries = searchQueryLogs.length || 1;
  const sourcesPerQuery = Math.ceil(sources.length / numQueries);

  const lastStep = steps[steps.length - 1];
  let sourceIndex = 0;
  const newSubEvents: typeof lastStep.subEvents = [];

  for (const subEvent of lastStep.subEvents) {
    newSubEvents.push(subEvent);

    if (
      subEvent.type === 'status' &&
      subEvent.text &&
      !subEvent.text.includes('Analyzing') &&
      !subEvent.text.includes('Synthesizing')
    ) {
      const slice = sources.slice(sourceIndex, sourceIndex + sourcesPerQuery);
      if (slice.length > 0) {
        newSubEvents.push({
          type: 'sources',
          sources: slice
        });
        sourceIndex += sourcesPerQuery;
      }
    }
  }

  // Remaining sources
  if (sourceIndex < sources.length) {
    newSubEvents.push({
      type: 'sources',
      sources: sources.slice(sourceIndex)
    });
  }

  lastStep.subEvents = newSubEvents;
};