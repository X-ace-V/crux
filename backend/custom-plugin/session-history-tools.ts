// custom-plugin/session-history-tools.ts
// Direct tool for the agent to recall past session summaries.
// Reads daily summary Markdown files from the Crux data directory.

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { assertReadAllowed } from './path-guard.js';
import { getCruxDir, extractErrorMessage } from './shared.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SESSION_HISTORY');

const SUMMARIES_DIR = path.join(getCruxDir(), 'daily-summaries');
const MAX_RECENT_SUMMARIES = 5;
const MAX_AVAILABLE_DATES_SHOWN = 10;

export const sessionHistoryTools = {
  recall_sessions: {
    description: `Recall and retrieve summaries of the user's previous chat sessions. Use this tool when the user asks about past work, previous conversations, what they did before, session history, or wants to continue where they left off. Returns structured daily summaries containing session topics, user patterns, and key interactions. Call with no arguments to get the most recent summaries, or provide a specific date (YYYY-MM-DD) to look up a particular day.`,
    args: {
      date: z.string().optional().describe('Optional date in YYYY-MM-DD format to look up a specific day. If omitted, returns the most recent summaries.'),
    },
    async execute(args: { date?: string }) {
      try {
        if (!fs.existsSync(SUMMARIES_DIR)) {
          return 'No session history available yet. Daily summaries are generated after sessions end.';
        }

        const files = fs.readdirSync(SUMMARIES_DIR)
          .filter(file => file.endsWith('.md'))
          .sort()
          .reverse();

        if (files.length === 0) {
          return 'No session history available yet. Daily summaries are generated after sessions end.';
        }

        if (args.date) {
          const targetFile = `${args.date}.md`;
          const filePath = path.join(SUMMARIES_DIR, targetFile);

          // User-supplied date can contain path traversal (e.g., "../../etc/passwd") — enforce boundary
          assertReadAllowed(filePath, SUMMARIES_DIR);

          if (!fs.existsSync(filePath)) {
            const available = files.slice(0, MAX_AVAILABLE_DATES_SHOWN).map(file => file.replace('.md', '')).join(', ');
            return `No summary found for ${args.date}. Available dates: ${available}`;
          }
          const content = fs.readFileSync(filePath, 'utf-8');
          return content;
        }

        const results: string[] = [];
        const limit = Math.min(files.length, MAX_RECENT_SUMMARIES);

        for (let i = 0; i < limit; i++) {
          const content = fs.readFileSync(path.join(SUMMARIES_DIR, files[i]), 'utf-8');
          results.push(content);
        }

        return results.join('\n\n---\n\n');
      } catch (error) {
        const message = extractErrorMessage(error);
        log.error('Error:', message);
        return `Failed to retrieve session history: ${message}`;
      }
    },
  },
};
