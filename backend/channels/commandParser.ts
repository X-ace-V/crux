// channels/commandParser.ts
// Slash command parsing for messaging channels

import type { ParsedCommand } from '../types/channel.js';
import { getRegisteredProjects, type RegisteredProject } from '../services/skills/projectRegistry.js';

const KNOWN_COMMANDS = ['start', 'help', 'status', 'mcp', 'model', 'provider', 'current', 'session', 'projects', 'sessions', 'continue', 'exit', 'cancel', 'agent'];

// Also matches dynamic project-name commands (e.g. /my-app) beyond the static
// KNOWN_COMMANDS list. The slug is required for project matching — the
// registry is per-user, and a callsite without a slug only sees an empty list.
export const isCommand = (text: string, slug?: string): boolean => {
  if (!text.startsWith('/')) return false;
  const firstWord = text.slice(1).split(/\s/)[0].toLowerCase();
  if (KNOWN_COMMANDS.includes(firstWord)) return true;
  if (matchProjectCommand(firstWord, slug)) return true;
  return false;
};

export const parseCommand = (text: string): ParsedCommand => {
  const trimmed = text.trim();
  const parts = trimmed.slice(1).split(/\s+/); // remove leading /
  const command = (parts[0] || '').toLowerCase();
  const subcommand = (parts[1] || '').toLowerCase();
  const args = parts.slice(2).join(' ');

  return { command, subcommand, args, raw: trimmed };
};

export const matchProjectCommand = (commandWord: string, slug?: string): RegisteredProject | null => {
  const projects = getRegisteredProjects(slug);
  const lower = commandWord.toLowerCase();
  return projects.find((p) => p.name.toLowerCase() === lower) ?? null;
};

// Reconstructs a folder-name candidate from raw "/..." text: drops the leading
// slash and unescapes backslash-escapes so "/untitled\ folder" and "/untitled
// folder" both yield "untitled folder". parseCommand splits on whitespace, so
// without this a folder name with spaces could never be matched.
export const unescapeCommandName = (raw: string): string =>
  raw.replace(/^\//, '').replace(/\\(.)/g, '$1').trim();

// Matches the FULL (possibly multi-word) command text against a project name,
// where matchProjectCommand only sees the first whitespace-delimited word.
export const matchProjectByName = (name: string, slug?: string): RegisteredProject | null => {
  const projects = getRegisteredProjects(slug);
  const lower = name.toLowerCase();
  return projects.find((p) => p.name.toLowerCase() === lower) ?? null;
};


// Text fallback for /help — used when platform doesn't support interactive menus
export const generateHelpText = (): string => {
  return [
    '*Crux AI - Commands*',
    '',
    '/projects - List registered project folders',
    '/<folder-name> - Open a project session',
    '/sessions - List 10 most recent sessions',
    '/continue <title> - Resume a session (fuzzy match)',
    '/agent [desktop|cloud] - Show or switch the device answering you',
    '/exit - Exit current session',
    '/mcp <name> - Connect an MCP (or "list")',
    '/provider [name] - Switch AI provider',
    '/model [name] - Switch AI model',
    '/current - Show current provider & model',
    '/cancel - Cancel queued messages',
    '/status - Session info',
    '/help - This message',
    '',
    'Just type normally to chat with the AI assistant.',
  ].join('\n');
};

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
