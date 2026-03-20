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
} from '../services/storage/database.js';
import { ensureApprovedUser } from '../channels/pairingStore.js';
import { WhatsAppService } from '../channels/whatsapp/whatsappService.js';
import { DiscordService } from '../channels/discord/discordService.js';
import { clearDiscordConfig } from '../channels/discord/discordConfig.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CHANNEL');


export const registerChannelRoutes = (fastify: FastifyInstance): void => {
  // --- Status ---
  fastify.get('/api/channels/status', async (_req: FastifyRequest, _reply: FastifyReply) => {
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
  fastify.get('/api/channels/whatsapp/qr', async (_req: FastifyRequest, _reply: FastifyReply) => {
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
  fastify.get('/api/channels/telegram/qr', async (_req: FastifyRequest, _reply: FastifyReply) => {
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
    { preHandler: requireAuth },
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
    { preHandler: requireAuth },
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
    { preHandler: requireAuth },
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
    { preHandler: requireAuth },
    async (req, _reply) => {
      const user = (req as any).authUser;
      await unlinkTelegramByCruxUser(user.id);
      return { success: true };
    },
  );

  // --- Telegram Auth (Flow B: Telegram → Web) ---
  fastify.get<{ Querystring: { token: string } }>(
    '/api/channels/telegram/auth',
    { preHandler: requireAuth },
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
      ensureApprovedUser('telegram', telegramUserId, link.telegramDisplayName || 'Telegram User', user.id);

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
  fastify.get('/api/channels/users', async (_req: FastifyRequest, _reply: FastifyReply) => {
    return { users: getAllUsers() };
  });

  // --- Discord ---
  fastify.post('/api/channels/discord/connect', {
    preHandler: requireAuth,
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
    preHandler: requireAuth,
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

  // --- Config ---
  fastify.get('/api/channels/config', async (_req: FastifyRequest, _reply: FastifyReply) => {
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
