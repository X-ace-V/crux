// custom-plugin/recall-tool.ts
// Agent-callable recall over the user's personal facts. Use when the auto-gate
// in chat.ts didn't surface enough context and the agent knows it needs more
// to answer well ("what was my brother's name again?").
//
// Runs inside the opencode plugin runtime (Bun). Calls the backend's internal
// recall endpoint so all semantic logic lives in Node where the embedding
// model already runs — no model duplication in the plugin.

import { z } from 'zod';
import { createLogger } from '../utils/logger.js';

const log = createLogger('RECALL_TOOL');

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 15;

const BACKEND_RECALL_URL = `http://127.0.0.1:${process.env.CRUX_BACKEND_PORT || 3000}/api/internal/recall-facts`;

interface RemoteFact {
  id: string;
  category: string;
  factKey: string;
  value: string;
  confidence: number;
  sensitivity: string;
  lastConfirmed: string;
  score: number;
}

const formatFact = (fact: RemoteFact): string => {
  const dateLabel = fact.lastConfirmed.slice(0, 10);
  return `- [${fact.category}] ${fact.factKey}: ${fact.value} _(confidence ${fact.confidence.toFixed(2)}, last seen ${dateLabel})_`;
};

export const recallTool = {
  recall_about_user: {
    description: `Recall personal facts about the user - their name, relationships, preferences, workstyle, life context, milestones, values. Use this whenever you need context about the user as a person that isn't already in your prompt: if they say "remember my brother", "who am I again", "what were we talking about with my mom", or any time you feel the conversation would benefit from knowing them better. Returns the top matching stored facts ranked by semantic relevance. Does NOT search past chat content - use search_past_chats for episodic session recall.`,
    args: {
      query: z.string().describe('What you want to know about the user. Phrase it naturally, e.g. "my brother", "food preferences", "current projects", "what the user said about their health".'),
      limit: z.number().int().optional().describe(`Max facts to return (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT}).`),
    },
    async execute(args: { query: string; limit?: number }) {
      try {
        const username = process.env.CRUX_USERNAME;
        if (!username) {
          return 'Personal recall unavailable: CRUX_USERNAME is not set in the plugin environment.';
        }

        const limit = Math.max(1, Math.min(args.limit ?? DEFAULT_LIMIT, MAX_LIMIT));

        const response = await fetch(BACKEND_RECALL_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, query: args.query, limit }),
        });

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          log.warn(`recall-facts backend returned ${response.status}: ${text.slice(0, 200)}`);
          return `Failed to recall personal facts (backend status ${response.status}).`;
        }

        const data = await response.json() as { facts?: RemoteFact[] };
        const facts = data.facts ?? [];

        if (facts.length === 0) {
          return `No stored facts matched "${args.query}". The user may not have shared anything about this yet.`;
        }

        const header = `Found ${facts.length} relevant fact${facts.length === 1 ? '' : 's'} about the user:`;
        return `${header}\n\n${facts.map(formatFact).join('\n')}`;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.error('recall_about_user failed:', message);
        return `Failed to recall personal facts: ${message}`;
      }
    },
  },
};
