// prisma/seed.ts
// Seeds MCP connector configs from .env OAuth secrets into Neon Postgres.
// Run: npx tsx prisma/seed.ts

import 'dotenv/config';
import { prisma } from '../lib/prisma.js';
import { encrypt, ensureEncryptionKey } from '../lib/encryption.js';

// Ensure encryption key is available
ensureEncryptionKey();

interface SeedConfig {
  id: string;
  name: string;
  url?: string;
  authType: string;
  transportType?: string;
  clientIdEnv?: string;
  clientSecretEnv?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  scopes?: string[];
  extraAuthParams?: Record<string, string>;
  tokenContentType?: string;
  command?: string[];
  envTemplate?: Record<string, string>;
}

const SEED_CONFIGS: SeedConfig[] = [
  {
    id: 'github',
    name: 'GitHub',
    url: 'https://api.githubcopilot.com/mcp/',
    authType: 'custom_oauth',
    clientIdEnv: 'GITHUB_CLIENT_ID',
    clientSecretEnv: 'GITHUB_CLIENT_SECRET',
    authorizationUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['repo', 'read:org', 'read:user'],
  },
  {
    id: 'notion',
    name: 'Notion',
    url: 'https://mcp.notion.com/mcp',
    authType: 'opencode_oauth',
  },
  {
    id: 'context7',
    name: 'Context7',
    url: 'https://mcp.context7.com/mcp',
    authType: 'none',
  },
  {
    id: 'canva',
    name: 'Canva',
    url: 'https://mcp.canva.com/mcp',
    authType: 'opencode_oauth',
  },
  {
    id: 'excalidraw',
    name: 'Excalidraw',
    url: 'https://mcp.excalidraw.com/mcp',
    authType: 'none',
  },
  {
    id: 'stitch',
    name: 'Stitch',
    url: 'https://stitch.googleapis.com/mcp',
    authType: 'api_key',
  },
  {
    id: 'chrome-browser',
    name: 'Chrome Browser',
    url: 'http://127.0.0.1:3000/api/chrome-mcp',
    authType: 'none',
  },
  {
    id: 'remotion',
    name: 'Remotion Video',
    url: process.env.REMOTION_MCP_URL || 'https://still-feather-l5mwy.run.mcp-use.com/mcp',
    authType: 'none',
  },
  {
    id: 'framer',
    name: 'Framer',
    authType: 'mcp_url',
  },
  {
    id: 'gmail',
    name: 'Google Workspace',
    authType: 'custom_oauth',
    transportType: 'local',
    clientIdEnv: 'GOOGLE_CLIENT_ID',
    clientSecretEnv: 'GOOGLE_CLIENT_SECRET',
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.settings.basic',
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/presentations',
    ],
    extraAuthParams: { access_type: 'offline', prompt: 'consent', response_type: 'code' },
    tokenContentType: 'form',
    command: ['npx', 'tsx', 'google-workspace/index.ts'],
  },
];

async function seed() {
  console.log('[SEED] Starting MCP connector config seeding...');

  for (const config of SEED_CONFIGS) {
    // Encrypt client ID and secret if env vars are set
    let clientIdEnc: string | null = null;
    let clientSecretEnc: string | null = null;

    if (config.clientIdEnv) {
      const clientId = process.env[config.clientIdEnv];
      if (clientId) {
        clientIdEnc = encrypt(clientId);
        console.log(`[SEED] Encrypted ${config.clientIdEnv} for ${config.id}`);
      } else {
        console.warn(`[SEED] ${config.clientIdEnv} not set for ${config.id}`);
      }
    }

    if (config.clientSecretEnv) {
      const clientSecret = process.env[config.clientSecretEnv];
      if (clientSecret) {
        clientSecretEnc = encrypt(clientSecret);
        console.log(`[SEED] Encrypted ${config.clientSecretEnv} for ${config.id}`);
      } else {
        console.warn(`[SEED] ${config.clientSecretEnv} not set for ${config.id}`);
      }
    }

    await prisma.mcpConnectorConfig.upsert({
      where: { id: config.id },
      create: {
        id: config.id,
        name: config.name,
        url: config.url ?? null,
        authType: config.authType,
        transportType: config.transportType ?? 'remote',
        clientIdEnc,
        clientSecretEnc,
        authorizationUrl: config.authorizationUrl ?? null,
        tokenUrl: config.tokenUrl ?? null,
        scopes: config.scopes ? JSON.stringify(config.scopes) : null,
        extraAuthParams: config.extraAuthParams ? JSON.stringify(config.extraAuthParams) : null,
        tokenContentType: config.tokenContentType ?? null,
        command: config.command ? JSON.stringify(config.command) : null,
        envTemplate: config.envTemplate ? JSON.stringify(config.envTemplate) : null,
        isBuiltIn: true,
      },
      update: {
        name: config.name,
        url: config.url ?? null,
        authType: config.authType,
        transportType: config.transportType ?? 'remote',
        clientIdEnc,
        clientSecretEnc,
        authorizationUrl: config.authorizationUrl ?? null,
        tokenUrl: config.tokenUrl ?? null,
        scopes: config.scopes ? JSON.stringify(config.scopes) : null,
        extraAuthParams: config.extraAuthParams ? JSON.stringify(config.extraAuthParams) : null,
        tokenContentType: config.tokenContentType ?? null,
        command: config.command ? JSON.stringify(config.command) : null,
        envTemplate: config.envTemplate ? JSON.stringify(config.envTemplate) : null,
      },
    });

    console.log(`[SEED] Upserted: ${config.id} (${config.name})`);
  }

  console.log(`[SEED] Done — ${SEED_CONFIGS.length} connector configs seeded.`);
  console.log('[SEED] You can now remove GITHUB_CLIENT_ID/SECRET, GOOGLE_CLIENT_ID/SECRET, NOTION_CLIENT_ID/SECRET from .env');
}

seed()
  .catch((err) => {
    console.error('[SEED] Failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
