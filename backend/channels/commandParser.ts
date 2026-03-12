// channels/commandParser.ts
// Slash command parsing for messaging channels

import type { ParsedCommand } from './types.js';

const KNOWN_COMMANDS = ['start', 'help', 'status', 'mcp', 'model', 'session'];

/**
 * Check if a message starts with a known slash command
 */
export const isCommand = (text: string): boolean => {
  if (!text.startsWith('/')) return false;
  const firstWord = text.slice(1).split(/\s/)[0].toLowerCase();
  return KNOWN_COMMANDS.includes(firstWord);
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
 * Generate help text shown when user sends /help
 */
export const generateHelpText = (): string => {
  return [
    '*Crux AI -- Commands*',
    '',
    '/start -- Welcome message & pairing info',
    '/help -- Show this help message',
    '/status -- Current session & connection info',
    '/mcp list -- List connected MCP integrations',
    '/model -- Show current AI model',
    '/session new -- Start a fresh conversation',
    '/session info -- Current session details',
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
    'To get started, your account needs to be paired.',
    'A pairing code has been sent -- share it with the admin to get approved.',
    '',
    'Once approved, just send me any message and I\'ll help!',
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
