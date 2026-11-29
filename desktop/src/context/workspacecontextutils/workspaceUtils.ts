/**
 * Pure helpers for converting stored session data back into runtime types.
 * Used when loading a session from the DB (tool calls → ToolEvents, raw diffs → hunks, etc.).
 */

import type { ToolEvent, FileDiff, ToolStatus, DisplayType, DiffHunk } from '../../types/workspace';

/** Parse a raw unified diff string into structured hunks. */
export const parseDiffToHunks = (diffString: string | undefined): DiffHunk[] => {
  if (!diffString) return [];

  const lines = diffString.split('\n');
  const hunks: DiffHunk[] = [];
  let currentHunk: DiffHunk | null = null;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -(\d+),?\d* \+(\d+),?\d* @@/);

    if (hunkMatch) {
      if (currentHunk) {
        hunks.push(currentHunk);
      }
      currentHunk = {
        oldStart: parseInt(hunkMatch[1], 10),
        newStart: parseInt(hunkMatch[2], 10),
        lines: [],
      };
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({ type: 'added', content: line.slice(1) });
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'removed', content: line.slice(1) });
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'context', content: line.slice(1) });
    }
  }

  if (currentHunk) {
    hunks.push(currentHunk);
  }

  return hunks;
};

/** Build ThinkingStep[] from reasoning markdown — splits on **bold** headers. */
import type { ThinkingStep, InlineBlock, Message } from '../../types/chat';
import type { StoredMessagePart } from '../../types/workspace';
import { getAgentInfo } from '../../hooks/useSessionStore';

export const buildThinkingStepsFromReasoning = (messageId: string, text: string): ThinkingStep[] => {
  if (!text || text.trim() === '') return [];

  const headerRegex = /^\*\*(.+?)\*\*$/gm;
  let match;
  const headers: { title: string; index: number }[] = [];

  while ((match = headerRegex.exec(text)) !== null) {
    headers.push({ title: match[1].trim(), index: match.index });
  }

  // No headers — wrap the entire text in a single "Thinking" step
  if (headers.length === 0) {
    return [{
      id: `loaded-reasoning-${messageId}-0`,
      title: 'Thinking',
      subEvents: [{ type: 'log', text: text.trim() }],
      isWorkspaceMode: true,
    }];
  }

  // One ThinkingStep per **header** section
  const steps: ThinkingStep[] = [];

  for (let i = 0; i < headers.length; i++) {
    const currentHeader = headers[i];
    const nextHeader = headers[i + 1];
    const startPos = currentHeader.index + currentHeader.title.length + 4;
    const endPos = nextHeader ? nextHeader.index : text.length;
    const content = text.slice(startPos, endPos).trim();

    steps.push({
      id: `loaded-reasoning-${messageId}-${i}`,
      title: currentHeader.title,
      subEvents: content ? [{ type: 'status', text: content }] : [],
      isWorkspaceMode: true,
    });
  }

  return steps;
};

/** Convert a stored tool call into a ToolEvent for the Workspace UI. */
export const convertToolCallToEvent = (tc: any, messageId: string): ToolEvent => {
  let toolData: Record<string, any> = {};

  if (tc.parsedData && Object.keys(tc.parsedData).length > 0) {
    toolData = tc.parsedData;
  } else {
    toolData = {
      ...tc.input,
      ...tc.output,
    };
  }

  return {
    id: tc.id,
    messageId: messageId,
    tool: tc.tool,
    status: (tc.status || 'completed') as ToolStatus,
    displayType: (tc.displayType || 'default') as DisplayType,
    title: tc.title,
    data: toolData,
    timestamp: tc.timestamp || Date.now(),
  };
};

/** Convert a stored file diff — re-parses hunks from raw text if the hunk array is empty. */
export const convertFileDiff = (diff: any): FileDiff => {
  let hunks = diff.hunks || [];

  if ((!hunks || hunks.length === 0) && diff.raw) {
    hunks = parseDiffToHunks(diff.raw);
  }

  return {
    id: diff.id,
    path: diff.path,
    operation: diff.operation || 'modified',
    summary: diff.summary || { added: 0, removed: 0 },
    hunks: hunks,
    raw: diff.raw,
    timestamp: diff.timestamp || Date.now(),
  };
};

/** Build InlineBlock[] from stored message parts for chronological chat rendering. */
export const buildInlineBlocksFromParts = (
  messageId: string,
  parts: StoredMessagePart[]
): InlineBlock[] => {
  const sorted = [...parts].sort((a, b) => a.id.localeCompare(b.id));
  const blocks: InlineBlock[] = [];
  let lastType: string | null = null;
  let hasSeenTextBlock = false;

  // Replay the live-mode subagent attribution: each `task` tool call queues
  // a subagent name; the next text block in chronological order claims it.
  // This restores the colored agent labels on session load — the raw stored
  // parts don't carry agent metadata, so we re-derive it the same way live
  // SSE handling does.
  const pendingSubagents: string[] = [];

  for (const part of sorted) {
    if (part.type === 'reasoning' && part.text) {
      const steps = buildThinkingStepsFromReasoning(messageId, part.text);
      if (lastType === 'reasoning') {
        // Merge into existing reasoning block
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'reasoning') {
          blocks[blocks.length - 1] = {
            ...lastBlock,
            steps: [...lastBlock.steps, ...steps],
          };
        }
      } else {
        blocks.push({ type: 'reasoning', steps });
      }
      lastType = 'reasoning';
    } else if (part.type === 'tool') {
      // Extract detail from part data
      const pd = (part as any).parsedData || part.input || {};

      // Queue subagent name from `task` tool calls so the next text block
      // can claim it (FIFO). Mirrors the live-mode logic in useSessionStore.
      if ((part.tool === 'task' || pd.tool === 'task')) {
        const inp = ((part as any).parsedData?.input || (part as any).input || pd) as Record<string, any>;
        const subagentName =
          (typeof inp.subagent_type === 'string' && inp.subagent_type) ||
          (typeof inp.subagentType === 'string' && inp.subagentType) ||
          (typeof inp.agentName === 'string' && inp.agentName) ||
          (typeof inp.agent === 'string' && inp.agent) ||
          (typeof inp.subagent === 'string' && inp.subagent) ||
          undefined;
        if (subagentName) pendingSubagents.push(subagentName);
      }
      let detail: string | undefined;
      if (pd.command) detail = pd.command;
      else if (pd.filePath) {
        const m = pd.filePath.match(/[/\\]sandboxes[/\\][a-f0-9-]+[/\\](.+)$/i);
        detail = m ? m[1].replace(/\\/g, '/') : pd.filePath.split(/[/\\]/).pop();
      } else if (part.title) {
        const m = part.title.match(/[/\\]sandboxes[/\\][a-f0-9-]+[/\\](.+)$/i);
        detail = m ? m[1].replace(/\\/g, '/') : part.title;
      }
      // Extract input for inline expand view
      let toolInput: Record<string, any> | undefined;
      const inputSource = (part as any).parsedData?.input || (part as any).input;
      if (inputSource && typeof inputSource === 'object' && Object.keys(inputSource).length > 0) {
        toolInput = inputSource;
      } else if (Object.keys(pd).length > 0) {
        toolInput = pd;
      }

      const toolItem = {
        name: part.tool || 'unknown',
        status: part.status || 'completed',
        id: part.id,
        detail,
        input: toolInput,
        screenshotImageId: typeof pd.screenshotImageId === 'string' ? pd.screenshotImageId : undefined,
      };
      if (lastType === 'tool') {
        // Add to existing tools block
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'tools') {
          blocks[blocks.length - 1] = {
            ...lastBlock,
            items: [...lastBlock.items, toolItem],
          };
        }
      } else {
        blocks.push({ type: 'tools', items: [toolItem] });
      }
      lastType = 'tool';
    } else if (part.type === 'text' && part.text) {
      if (lastType === 'text') {
        // Append to existing text block (same agent continues)
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'text') {
          blocks[blocks.length - 1] = {
            ...lastBlock,
            content: lastBlock.content + '\n\n' + part.text,
          };
        }
      } else {
        // New text block. Claim the next pending subagent (FIFO) so the
        // colored label restores correctly when resuming a saved session.
        // If the queue is empty, fall back to the most recently claimed
        // agent — covers cases like the main agent's wrap-up paragraph
        // following a subagent's output (no claim → unlabeled, which is
        // exactly what we want for the main agent).
        const claimedAgent = pendingSubagents.shift();
        const agentInfo = claimedAgent ? getAgentInfo(claimedAgent) : undefined;

        const prefix = hasSeenTextBlock ? '---\n\n' : '';
        blocks.push({
          type: 'text',
          content: prefix + part.text,
          agentName: claimedAgent,
          agentDisplayName: agentInfo?.displayName,
          agentColor: agentInfo?.color,
        });
      }
      hasSeenTextBlock = true;
      lastType = 'text';
    }
    // Skip other part types (file_diff, mcp_app tools, etc.)
  }

  return blocks;
};

/**
 * Merge contiguous agent messages from a DB-loaded conversation into a single
 * bubble per turn, mirroring how live mode renders (one agent bubble per user
 * prompt, regardless of how many subagents contributed).
 *
 * Why this exists: a single user turn can persist as N separate stored agent
 * messages — one per spawned subagent plus one for the main agent's wrap-up.
 * Rendering each as its own `MessageBubble` makes every one show its own copy
 * button. Collapsing them into one bubble (with per-text-block `agentName`
 * labels preserved) yields exactly one copy button at the bottom of the turn,
 * matching live behavior. Tool indicators, reasoning blocks, mcpApps, etc.
 * combine into the same bubble in chronological order.
 */
export const mergeConsecutiveAgentMessages = (messages: Message[]): Message[] => {
  const out: Message[] = [];
  for (const msg of messages) {
    const prev = out[out.length - 1];
    if (msg.role !== 'agent' || !prev || prev.role !== 'agent') {
      out.push(msg);
      continue;
    }
    // Merge `msg` into `prev`. Concat inline blocks (preserves per-block
    // agentName labels) and join content with a blank line so the copy
    // button's `message.content` carries the full turn.
    const mergedContent = [prev.content, msg.content].filter(Boolean).join('\n\n');
    const mergedInlineBlocks = [
      ...(prev.inlineBlocks || []),
      ...(msg.inlineBlocks || []),
    ];
    const mergedThinkingSteps = [
      ...(prev.thinkingSteps || []),
      ...(msg.thinkingSteps || []),
    ];
    const mergedMcpApps = [
      ...(prev.mcpApps || []),
      ...(msg.mcpApps || []),
    ];
    out[out.length - 1] = {
      ...prev,
      content: mergedContent,
      inlineBlocks: mergedInlineBlocks.length > 0 ? mergedInlineBlocks : undefined,
      thinkingSteps: mergedThinkingSteps.length > 0 ? mergedThinkingSteps : undefined,
      mcpApps: mergedMcpApps.length > 0 ? mergedMcpApps : undefined,
      // Inherit interrupted status if any segment was interrupted.
      status: prev.status === 'interrupted' || msg.status === 'interrupted' ? 'interrupted' : prev.status,
    };
  }
  // After merging, re-derive subagent attribution across the combined blocks.
  // The per-message attribution in `buildInlineBlocksFromParts` can only see
  // task tools and text inside ONE stored message — and subagent text lives
  // in its OWN stored message, separate from the main agent's stored message
  // that contains the spawning task tools. So labels go missing on resume
  // until we replay the FIFO claim on the merged inlineBlocks here.
  return out.map(m => {
    if (m.role !== 'agent' || !m.inlineBlocks) return m;
    const reattributed = reAttributeSubagents(m.inlineBlocks);
    const deduped = dedupeAdjacentTextBlocks(reattributed);
    // Rebuild `content` from the de-duped text blocks so the copy button
    // doesn't keep the duplicate paragraph either.
    const rebuiltContent = deduped
      .filter((b): b is Extract<InlineBlock, { type: 'text' }> => b.type === 'text')
      .map(b => b.content)
      .join('\n\n');
    return {
      ...m,
      inlineBlocks: deduped,
      content: rebuiltContent || m.content,
    };
  });
};

/** Drop adjacent text blocks whose normalized content matches the previous
 *  text block. Some streaming-then-persist flows store the assistant's wrap-up
 *  paragraph twice (once announced, once recapped after a tool result); without
 *  this dedupe the merged bubble renders the same paragraph back-to-back. */
const dedupeAdjacentTextBlocks = (blocks: InlineBlock[]): InlineBlock[] => {
  const out: InlineBlock[] = [];
  for (const block of blocks) {
    const prev = out[out.length - 1];
    if (
      block.type === 'text' &&
      prev && prev.type === 'text' &&
      normalizeForCompare(prev.content) === normalizeForCompare(block.content)
    ) {
      continue; // skip the duplicate
    }
    out.push(block);
  }
  return out;
};

const normalizeForCompare = (s: string): string =>
  s.replace(/\s+/g, ' ').trim();

/** FIFO replay of subagent attribution over a flat list of merged inline
 *  blocks. Each `task` tool item queues its `subagent_type`; each unlabeled
 *  text block claims the next pending name. Already-labeled text blocks pass
 *  through untouched and do NOT consume the queue, so per-message attribution
 *  that succeeded inside a single stored message still wins. */
const reAttributeSubagents = (blocks: InlineBlock[]): InlineBlock[] => {
  const pending: string[] = [];
  return blocks.map(block => {
    if (block.type === 'tools') {
      for (const item of block.items) {
        if (item.name === 'task' && item.input) {
          const inp = item.input as Record<string, any>;
          const subagentName =
            (typeof inp.subagent_type === 'string' && inp.subagent_type) ||
            (typeof inp.subagentType === 'string' && inp.subagentType) ||
            (typeof inp.agentName === 'string' && inp.agentName) ||
            (typeof inp.agent === 'string' && inp.agent) ||
            (typeof inp.subagent === 'string' && inp.subagent) ||
            undefined;
          if (subagentName) pending.push(subagentName);
        }
      }
      return block;
    }
    if (block.type === 'text' && !block.agentName && pending.length > 0) {
      const claimed = pending.shift()!;
      const info = getAgentInfo(claimed);
      return {
        ...block,
        agentName: claimed,
        agentDisplayName: info.displayName,
        agentColor: info.color,
      };
    }
    return block;
  });
};
