// channels/commandParser.ts
// Slash command parsing for messaging channels

import type { ParsedCommand } from './types.js';
import { getRegisteredProjects, type RegisteredProject } from '../services/skills/projectRegistry.js';

const KNOWN_COMMANDS = ['start', 'help', 'status', 'mcp', 'model', 'provider', 'current', 'session', 'projects', 'sessions', 'continue', 'exit', 'cancel'];

/**
 * Check if a message starts with a known slash command.
 * Also returns true for dynamic project-name commands (e.g. /my-app).
 */
export const isCommand = (text: string): boolean => {
  if (!text.startsWith('/')) return false;
  const firstWord = text.slice(1).split(/\s/)[0].toLowerCase();
  if (KNOWN_COMMANDS.includes(firstWord)) return true;
  // Check for dynamic project-name command
  if (matchProjectCommand(firstWord)) return true;
  return false;
};

/**
 * Parse a slash command into structured form
 */
export const parseCommand = (text: string): ParsedCommand => {
  const trimmed = text.trim();
  const parts = trimmed.slice(1).split(/\s+/); // remove leading /
  const command = (parts[0] || '').toLowerCase();
  const subcommand = (parts[1] || '').toLowerCase();
  const args = parts.slice(2).join(' ');

  return { command, subcommand, args, raw: trimmed };
};

/**
 * Match a command word against registered project names (case-insensitive).
 * Returns the matched project or null.
 */
export const matchProjectCommand = (commandWord: string): RegisteredProject | null => {
  const projects = getRegisteredProjects();
  const lower = commandWord.toLowerCase();
  return projects.find((p) => p.name.toLowerCase() === lower) ?? null;
};

/**
 * Generate help text shown when user sends /help
 */
export const generateHelpText = (): string => {
  return [
    '*Crux AI -- Commands*',
    '',
    '/projects -- List registered project folders',
    '/<folder-name> -- Open a project session',
    '/sessions -- List 10 most recent sessions',
    '/continue <title> -- Resume a session (fuzzy match)',
    '/exit -- Exit current session',
    '/mcp <name> -- Connect an MCP (or "list")',
    '/provider [name] -- Switch AI provider',
    '/model [name] -- Switch AI model',
    '/current -- Show current provider & model',
    '/cancel -- Cancel queued messages',
    '/status -- Session info',
    '/help -- This message',
    '',
    'Just type normally to chat with the AI assistant.',
  ].join('\n');
};

/**
 * Generate welcome text shown when user sends /start
 */
export const generateStartText = (): string => {
  return [
    'Welcome to *Crux AI*!',
    '',
    'I\'m your AI assistant, available right here in your chat.',
    '',
    'Just send me any message and I\'ll help!',
    '',
    'Type /help to see available commands.',
  ].join('\n');
};

/**
 * Generate status text
 */
export const generateStatusText = (
  isApproved: boolean,
  sessionId: string | null,
  model: string,
  provider: string,
): string => {
  const lines = [
    '*Session Status*',
    '',
    `Status: ${isApproved ? 'Approved' : 'Pending approval'}`,
  ];

  if (sessionId) {
    lines.push(`Session: \`${sessionId.substring(0, 8)}...\``);
  }

  if (model && provider) {
    lines.push(`Model: ${provider}/${model}`);
  }

  return lines.join('\n');
};
