// opencode-plugin/session-history-tools.ts
// Direct tool for the agent to recall past session summaries.
// Reads daily summary Markdown files from the Crux data directory.

import fs from 'fs';
import path from 'path';
import os from 'os';
import { z } from 'zod';
import { assertReadAllowed } from './path-guard.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SESSION_HISTORY');

/**
 * Resolve the daily-summaries directory (same logic as config.ts)
 */
const getDailySummariesDir = (): string => {
  const platform = os.platform();
  let cruxDir: string;
  switch (platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      cruxDir = path.join(localAppData, 'Crux');
      break;
    }
    case 'darwin':
      cruxDir = path.join(os.homedir(), 'Library', 'Application Support', 'Crux');
      break;
    default:
      cruxDir = path.join(os.homedir(), '.local', 'share', 'crux');
      break;
  }
  return path.join(cruxDir, 'daily-summaries');
};

const SUMMARIES_DIR = getDailySummariesDir();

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
          .filter(f => f.endsWith('.md'))
          .sort()
          .reverse(); // Most recent first

        if (files.length === 0) {
          return 'No session history available yet. Daily summaries are generated after sessions end.';
        }

        // If a specific date is requested
        if (args.date) {
          const targetFile = `${args.date}.md`;
          const filePath = path.join(SUMMARIES_DIR, targetFile);

          // Validate path stays within summaries directory
          assertReadAllowed(filePath, SUMMARIES_DIR);

          if (!fs.existsSync(filePath)) {
            const available = files.slice(0, 10).map(f => f.replace('.md', '')).join(', ');
            return `No summary found for ${args.date}. Available dates: ${available}`;
          }
          const content = fs.readFileSync(filePath, 'utf-8');
          return content;
        }

        // Return the most recent summaries (up to 5 days)
        const results: string[] = [];
        const limit = Math.min(files.length, 5);

        for (let i = 0; i < limit; i++) {
          const content = fs.readFileSync(path.join(SUMMARIES_DIR, files[i]), 'utf-8');
          results.push(content);
        }

        return results.join('\n\n---\n\n');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        log.error('Error:', message);
        return `Failed to retrieve session history: ${message}`;
      }
    },
  },
};
