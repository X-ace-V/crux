// routes/channels.ts
// Admin REST API for managing messaging channel integrations

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getAdapter, registerAdapter, removeAdapter } from '../channels/channelRouter.js';
import {
  getAllUsers,
} from '../channels/pairingStore.js';
import { TelegramService } from '../channels/telegram/telegramService.js';
import { clearTelegramConfig } from '../channels/telegram/telegramConfig.js';
import { sendSSE } from '../services/sse.js';
import { requireAuth } from '../auth/authMiddleware.js';
import {
  createTelegramLink,
  getTelegramLinkByToken,
  completeTelegramAuthToken,
  getLinkedTelegramByCruxUser,
  unlinkTelegramByCruxUser,
  getLinkedDiscordByCruxUser,
  unlinkDiscordByCruxUser,
} from '../services/storage/database.js';
import { ensureApprovedUser } from '../channels/pairingStore.js';
import { WhatsAppService } from '../channels/whatsapp/whatsappService.js';
import { DiscordService } from '../channels/discord/discordService.js';
import { clearDiscordConfig } from '../channels/discord/discordConfig.js';
import { createLogger } from '../utils/logger.js';
import { rl } from '../middleware/rateLimit.js';

const log = createLogger('CHANNEL');


export const registerChannelRoutes = (fastify: FastifyInstance): void => {
  // --- Status ---
  fastify.get('/api/channels/status', { config: { rateLimit: rl('unauthenticated') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    const whatsapp = getAdapter('whatsapp');
    const telegram = getAdapter('telegram') as TelegramService | undefined;
    const discord = getAdapter('discord') as DiscordService | undefined;
    return {
      whatsapp: {
        enabled: !!whatsapp,
        connected: whatsapp?.isConnected() ?? false,
      },
      telegram: {
        enabled: !!telegram,
        connected: telegram?.isConnected() ?? false,
      },
      discord: {
        enabled: !!discord,
        connected: discord?.isConnected() ?? false,
        botUsername: discord?.getBotUsername?.() ?? null,
      },
    };
  });

  // --- WhatsApp QR ---
  fastify.get('/api/channels/whatsapp/qr', { config: { rateLimit: rl('unauthenticated') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    const whatsapp = getAdapter('whatsapp') as WhatsAppService | undefined;
    if (!whatsapp) {
      return { qr: null, status: 'disabled' };
    }
    return {
      qr: whatsapp.getQR?.() ?? null,
      status: whatsapp.isConnected() ? 'connected' : 'waiting_for_scan',
    };
  });

  // --- WhatsApp Connect (re-initialize adapter for fresh QR) ---
  fastify.post(
    '/api/channels/whatsapp/connect',
    { config: { rateLimit: rl('unauthenticated') } },
    async (_req: FastifyRequest, reply: FastifyReply) => {
      const existing = getAdapter('whatsapp');
      if (existing?.isConnected()) {
        return { status: 'already_connected' };
      }

      // Shut down stale adapter if present
      if (existing) {
        try { await existing.shutdown(); } catch {}
        removeAdapter('whatsapp');
      }

      try {
        const whatsapp = new WhatsAppService();
        registerAdapter(whatsapp);
        await whatsapp.initialize();
        return { status: 'waiting_for_scan' };
      } catch (err) {
        removeAdapter('whatsapp');
        const message = (err as Error)?.message || 'Failed to start WhatsApp';
        log.error('WhatsApp connect failed:', message);
        return reply.code(500).send({ error: message });
      }
    },
  );

  // --- WhatsApp Disconnect ---
  fastify.post(
    '/api/channels/whatsapp/disconnect',
    { config: { rateLimit: rl('unauthenticated') } },
    async (_req: FastifyRequest, _reply: FastifyReply) => {
      const whatsapp = getAdapter('whatsapp') as WhatsAppService | undefined;
      if (!whatsapp) {
        return { success: true, message: 'WhatsApp was not connected' };
      }

      try {
        await whatsapp.logout();
      } catch {}
      removeAdapter('whatsapp');

      sendSSE('whatsapp_status', { status: 'disconnected' });
      log.info('WhatsApp disconnected and logged out via API');

      return { success: true };
    },
  );

  // --- Telegram Connect (Bot API) ---
  fastify.post(
    '/api/channels/telegram/connect',
    { config: { rateLimit: rl('unauthenticated') } },
    async (_req: FastifyRequest, reply: FastifyReply) => {
      const botToken = process.env.TELEGRAM_BOT_TOKEN;
      if (!botToken) {
        return reply.code(400).send({
          error: 'TELEGRAM_BOT_TOKEN must be set in .env. Get it from @BotFather on Telegram.',
        });
      }

      // If already connected, shut down first
      const existing = getAdapter('telegram');
      if (existing) {
        try {
          await existing.shutdown();
          removeAdapter('telegram');
        } catch {}
      }

      try {
        const telegram = new TelegramService(botToken);
        registerAdapter(telegram);
        await telegram.initialize();

        return { status: 'connected', botUsername: telegram.getBotUsername() };
      } catch (err) {
        removeAdapter('telegram');
        const message = (err as Error)?.message || 'Failed to start Telegram bot';
        log.error('Telegram connect failed:', message);
        return reply.code(400).send({ error: message });
      }
    },
  );

  // --- Telegram Bot Link ---
  fastify.get('/api/channels/telegram/qr', { config: { rateLimit: rl('unauthenticated') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    const telegram = getAdapter('telegram') as TelegramService | undefined;
    if (!telegram || !telegram.isConnected()) {
      return { botUsername: null, botLink: null, status: 'disconnected' };
    }
    const botUsername = telegram.getBotUsername();
    return {
      botUsername,
      botLink: `https://t.me/${botUsername}`,
      status: 'connected',
    };
  });

  // --- Telegram Deep-Link Pairing ---
  fastify.post(
    '/api/channels/telegram/link',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const telegram = getAdapter('telegram') as TelegramService | undefined;
      if (!telegram || !telegram.isConnected()) {
        return reply.code(400).send({ error: 'Telegram bot is not connected' });
      }

      const user = (req as any).authUser;
      const link = await createTelegramLink(user.id, user.email ?? null);
      const botUsername = telegram.getBotUsername();

      return {
        linkToken: link.linkToken,
        botLink: `https://t.me/${botUsername}?start=${link.linkToken}`,
        expiresInSeconds: 600,
      };
    },
  );

  fastify.get<{ Querystring: { token: string } }>(
    '/api/channels/telegram/link/status',
    { preHandler: requireAuth, config: { rateLimit: rl('read') } },
    async (req, reply) => {
      const { token } = req.query;
      if (!token) {
        return reply.code(400).send({ error: 'token query parameter is required' });
      }

      const link = await getTelegramLinkByToken(token);
      if (!link) {
        return { status: 'expired' };
      }

      const createdAt = new Date(link.createdAt).getTime();
      const expired = link.status === 'pending' && Date.now() - createdAt > 10 * 60 * 1000;

      return {
        status: expired ? 'expired' : link.status,
        telegramDisplayName: link.telegramDisplayName,
        linkedAt: link.linkedAt,
      };
    },
  );

  // --- Telegram Link Status (for current user) ---
  fastify.get(
    '/api/channels/telegram/link/me',
    { preHandler: requireAuth, config: { rateLimit: rl('read') } },
    async (req, _reply) => {
      const user = (req as any).authUser;
      const link = await getLinkedTelegramByCruxUser(user.id);
      return {
        linked: !!link,
        telegramDisplayName: link?.telegramDisplayName || null,
      };
    },
  );

  // --- Telegram Unlink (current user) ---
  fastify.delete(
    '/api/channels/telegram/link/me',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req, _reply) => {
      const user = (req as any).authUser;
      await unlinkTelegramByCruxUser(user.id);
      return { success: true };
    },
  );

  // --- Telegram Auth (Flow B: Telegram → Web) ---
  fastify.get<{ Querystring: { token: string } }>(
    '/api/channels/telegram/auth',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req, reply) => {
      const { token } = req.query;
      if (!token) {
        return reply.code(400).send({ error: 'token query parameter is required' });
      }

      const link = await getTelegramLinkByToken(token);
      if (!link) {
        return reply.code(404).send({ error: 'Token not found or already used' });
      }

      if (link.status !== 'pending_auth') {
        return reply.code(400).send({ error: 'Token already used', status: link.status });
      }

      // Check 10-minute expiry
      const TOKEN_TTL_MS = 10 * 60 * 1000;
      const createdAt = new Date(link.createdAt).getTime();
      if (Date.now() - createdAt > TOKEN_TTL_MS) {
        return reply.code(410).send({ error: 'Token expired. Please start a new conversation in Telegram.' });
      }

      const user = (req as any).authUser;
      const telegramUserId = link.telegramUserId!;
      const completed = await completeTelegramAuthToken(token, telegramUserId, user.id, user.email ?? null);

      if (!completed) {
        return reply.code(500).send({ error: 'Failed to complete linking' });
      }

      // Create approved pairing store entry
      await ensureApprovedUser('telegram', telegramUserId, link.telegramDisplayName || 'Telegram User', user.id);

      // Notify the user on Telegram
      const telegram = getAdapter('telegram') as TelegramService | undefined;
      if (telegram?.isConnected()) {
        telegram.sendTextMessage(
          telegramUserId,
          'Your Crux account is now linked! You can start chatting.',
        ).catch(() => {});
      }

      sendSSE('telegram_linked', { linkToken: token, telegramUserId });

      const botUsername = (telegram as TelegramService | undefined)?.getBotUsername() || '';
      return { success: true, telegramDisplayName: link.telegramDisplayName, botUsername };
    },
  );

  // --- Telegram Disconnect ---
  fastify.post(
    '/api/channels/telegram/disconnect',
    { config: { rateLimit: rl('unauthenticated') } },
    async (_req: FastifyRequest, _reply: FastifyReply) => {
      const telegram = getAdapter('telegram');
      if (!telegram) {
        return { success: true, message: 'Telegram was not connected' };
      }

      try {
        await telegram.shutdown();
      } catch {}
      removeAdapter('telegram');
      clearTelegramConfig();

      sendSSE('telegram_status', { status: 'disconnected' });
      log.info('Telegram disconnected via API');

      return { success: true };
    },
  );

  // --- Users ---
  fastify.get('/api/channels/users', { config: { rateLimit: rl('unauthenticated') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    return { users: await getAllUsers() };
  });

  // --- Discord ---
  fastify.post('/api/channels/discord/connect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, reply: FastifyReply) => {
    const { botToken } = (req.body as any) || {};
    const token = botToken || process.env.DISCORD_BOT_TOKEN;

    if (!token) {
      return reply.code(400).send({ error: 'Bot token is required' });
    }

    // Check if already connected
    const existing = getAdapter('discord');
    if (existing?.isConnected()) {
      return { success: true, status: 'already_connected', botUsername: (existing as DiscordService).getBotUsername() };
    }

    try {
      const discord = new DiscordService(token);
      registerAdapter(discord);
      await discord.initialize();
      log.info('Discord bot connected via API');
      return { success: true, botUsername: discord.getBotUsername() };
    } catch (err) {
      return reply.code(500).send({ error: `Failed to connect Discord bot: ${(err as Error)?.message}` });
    }
  });

  fastify.post('/api/channels/discord/disconnect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    const discord = getAdapter('discord');
    if (!discord) {
      return { success: true, status: 'not_connected' };
    }

    try {
      await discord.shutdown();
    } catch { /* ignore */ }
    removeAdapter('discord');
    clearDiscordConfig();

    sendSSE('discord_status', { status: 'disconnected' });
    log.info('Discord disconnected via API');

    return { success: true };
  });

  // Discord OAuth linking — user clicks Connect, redirects to Discord, comes back linked
  fastify.get('/api/channels/discord/oauth/start', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, reply: FastifyReply) => {
    const userId = (req as any).authUser?.id;
    if (!userId) return reply.code(401).send({ error: 'Auth required' });

    const clientId = process.env.DISCORD_CLIENT_ID;
    if (!clientId) return reply.code(500).send({ error: 'DISCORD_CLIENT_ID not configured' });

    const redirectUri = `${process.env.BACKEND_URL || 'http://localhost:3000'}/api/channels/discord/oauth/callback`;
    const state = Buffer.from(JSON.stringify({ userId, ts: Date.now() })).toString('base64');

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'identify',
      state,
    });

    return reply.redirect(`https://discord.com/api/oauth2/authorize?${params.toString()}`);
  });

  // Discord OAuth callback — exchanges code for user info, completes link
  fastify.get('/api/channels/discord/oauth/callback', { config: { rateLimit: rl('unauthenticated') } }, async (req: FastifyRequest, reply: FastifyReply) => {
    const { code, state: stateParam, error: oauthError } = req.query as {
      code?: string; state?: string; error?: string;
    };

    if (oauthError || !code || !stateParam) {
      return reply.type('text/html').send(`
        <html><body>
          <h2>Discord authorization failed</h2>
          <p>${oauthError || 'Missing authorization code'}</p>
          <script>setTimeout(() => window.close(), 3000);</script>
        </body></html>
      `);
    }

    let userId: string;
    try {
      const decoded = JSON.parse(Buffer.from(stateParam, 'base64').toString('utf-8'));
      userId = decoded.userId;
      const age = Date.now() - decoded.ts;
      if (age > 10 * 60 * 1000) {
        return reply.type('text/html').send(`
          <html><body><h2>Link expired</h2><p>Please try again.</p>
          <script>setTimeout(() => window.close(), 3000);</script></body></html>
        `);
      }
    } catch {
      return reply.type('text/html').send(`
        <html><body><h2>Invalid request</h2>
        <script>setTimeout(() => window.close(), 3000);</script></body></html>
      `);
    }

    const clientId = process.env.DISCORD_CLIENT_ID!;
    const clientSecret = process.env.DISCORD_CLIENT_SECRET!;
    const redirectUri = `${process.env.BACKEND_URL || 'http://localhost:3000'}/api/channels/discord/oauth/callback`;

    try {
      // Exchange code for access token
      const { default: axios } = await import('axios');
      const tokenRes = await axios.post('https://discord.com/api/oauth2/token',
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );

      const accessToken = tokenRes.data.access_token;

      // Get Discord user info
      const userRes = await axios.get('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      const discordUserId = userRes.data.id;
      const displayName = userRes.data.global_name || userRes.data.username;

      // Create the approved link in the database
      const { prisma: p } = await import('../lib/prisma.js');
      await p.channelLink.upsert({
        where: { channelType_channelUserId: { channelType: 'discord', channelUserId: discordUserId } },
        create: { channelType: 'discord', channelUserId: discordUserId, displayName, cruxUserId: userId, status: 'approved' },
        update: { displayName, cruxUserId: userId, status: 'approved', lastMessageAt: new Date() },
      });

      await ensureApprovedUser('discord', discordUserId, displayName, userId);

      sendSSE('discord_linked', { discordUserId, displayName });
      log.info(`Discord OAuth linked: ${displayName} (${discordUserId}) -> Crux user ${userId}`);

      // Show success page that auto-closes (modal polls /link/me to detect)
      return reply.type('text/html').send(`
        <html><body>
          <h2>Discord connected!</h2>
          <p>You can close this window.</p>
          <script>setTimeout(() => window.close(), 1500);</script>
        </body></html>
      `);
    } catch (err) {
      log.error('Discord OAuth callback failed:', (err as Error)?.message);
      return reply.type('text/html').send(`
        <html><body>
          <h2>Connection failed</h2>
          <p>Could not complete Discord authorization. Please try again.</p>
          <script>setTimeout(() => window.close(), 3000);</script>
        </body></html>
      `);
    }
  });

  fastify.get('/api/channels/discord/link/me', {
    preHandler: requireAuth, config: { rateLimit: rl('read') },
  }, async (req: FastifyRequest, _reply: FastifyReply) => {
    const userId = (req as any).authUser?.id;
    if (!userId) return { linked: false };

    const link = await getLinkedDiscordByCruxUser(userId);
    return {
      linked: !!link,
      discordUserId: link?.discordUserId ?? null,
      displayName: link?.displayName ?? null,
    };
  });

  fastify.delete('/api/channels/discord/link/me', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, _reply: FastifyReply) => {
    const userId = (req as any).authUser?.id;
    if (!userId) return { success: false };

    const result = await unlinkDiscordByCruxUser(userId);
    if (result) sendSSE('discord_unlinked', { userId });
    return { success: result };
  });

  // --- Config ---
  fastify.get('/api/channels/config', { config: { rateLimit: rl('unauthenticated') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    const whatsapp = getAdapter('whatsapp');
    const telegram = getAdapter('telegram');
    const discord = getAdapter('discord');
    return {
      whatsappEnabled: !!whatsapp,
      telegramEnabled: !!telegram,
      discordEnabled: !!discord,
    };
  });
};
