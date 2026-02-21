#!/usr/bin/env node
// index.ts
// Browser MCP Server - Entry point
// Tools are defined in tools.ts

console.error('[browser-mcp] Starting...');

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { configureFromEnv } from './connection.js';
import { toolDefinitions, handleToolCall } from './tools.js';

// Initialize configuration from environment
const config = configureFromEnv();
console.error('[browser-mcp] Using backend API for browser extension commands');

// ---------------------------------------------------------------------------
// MCP Server Setup
// ---------------------------------------------------------------------------

const server = new Server(
  { name: 'browser-mcp', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

// ---------------------------------------------------------------------------
// Register Tool Definitions
// ---------------------------------------------------------------------------

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: toolDefinitions,
}));

// ---------------------------------------------------------------------------
// Register Tool Handler
// ---------------------------------------------------------------------------

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  return handleToolCall(name, args);
});

// ---------------------------------------------------------------------------
// Start Server
// ---------------------------------------------------------------------------

async function main() {
  console.error('[browser-mcp] Initializing server...');
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[browser-mcp] Server running on stdio');
}

main().catch((error) => {
  console.error('[browser-mcp] Fatal error:', error);
  process.exit(1);
});
