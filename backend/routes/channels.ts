// routes/channels.ts
// Admin REST API for managing messaging channel integrations

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getAdapter, registerAdapter, removeAdapter } from '../channels/channelRouter.js';
import {
  getUsersForCruxUser,
  invalidateUserCacheByCruxUser,
} from '../channels/pairingStore.js';
import { TelegramService } from '../channels/telegram/telegramService.js';
import { sendSSE } from '../services/sse.js';
import { requireAuth } from '../auth/authMiddleware.js';
import {
  createTelegramLink,
  getTelegramLinkByToken,
  completeTelegramAuthToken,
  getLinkedTelegramByCruxUser,
  unlinkTelegramByCruxUser,
  getLinkedWhatsAppByCruxUser,
  unlinkWhatsAppByCruxUser,
  getLinkedDiscordByCruxUser,
  unlinkDiscordByCruxUser,
} from '../services/storage/channelLinks.js';
import { ensureApprovedUser } from '../channels/pairingStore.js';
import { WhatsAppService } from '../channels/whatsapp/whatsappService.js';
import { setPendingClaim, clearPendingClaimFor, hasPendingClaimFor } from '../channels/whatsapp/pendingClaim.js';
import { DiscordService } from '../channels/discord/discordService.js';
import { clearDiscordConfig } from '../channels/discord/discordConfig.js';
import { createLogger, errMsg } from '../utils/logger.js';
import { rl } from '../middleware/rateLimit.js';
import { authSuccessRedirect, authErrorRedirect } from '../utils/authPages.js';
import { getPublicBackendUrl } from '../utils/publicBackendUrl.js';

const log = createLogger('CHANNEL');

// ── Timing ──
const LINK_TOKEN_TTL_MS = 10 * 60 * 1000;

export const registerChannelRoutes = (fastify: FastifyInstance): void => {
  // ── Status ──
  fastify.get('/api/channels/status', { config: { rateLimit: rl('polling') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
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

  // ── WhatsApp QR ──
  fastify.get('/api/channels/whatsapp/qr', { config: { rateLimit: rl('polling') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    const whatsapp = getAdapter('whatsapp') as WhatsAppService | undefined;
    if (!whatsapp) {
      return { qr: null, status: 'disabled' };
    }
    return {
      qr: whatsapp.getQR?.() ?? null,
      status: whatsapp.isConnected() ? 'connected' : 'waiting_for_scan',
    };
  });

  // ── WhatsApp Connect ──
  // Requires auth so we can register a pending-claim for the Crux user. When
  // an inbound WhatsApp message arrives, the auto-link path consumes that claim
  // (atomic, TTL'd) to associate the sender with the right Crux account.
  fastify.post(
    '/api/channels/whatsapp/connect',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const userId = (req as any).authUser?.id;
      if (!userId) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const claimResult = setPendingClaim(userId);
      if (!claimResult.ok) {
        return reply.code(409).send({
          error: 'Another WhatsApp pairing is in progress. Try again in a few minutes.',
          retryAfterMs: Math.max(0, claimResult.activeUntilMs - Date.now()),
        });
      }

      const existing = getAdapter('whatsapp');
      if (existing?.isConnected()) {
        return { status: 'already_connected' };
      }

      // Stale registry entry from a crashed init — drop it before re-creating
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
        clearPendingClaimFor(userId);
        const message = (err as Error)?.message || 'Failed to start WhatsApp';
        log.error('WhatsApp connect failed:', message);
        return reply.code(500).send({ error: message });
      }
    },
  );

  // ── WhatsApp Link Status (per-user) ──
  // Mirrors /channels/telegram/link/me and /channels/discord/link/me. Returns
  // linked=true if either:
  //   1. The user already has a channelLink row (created when their first
  //      inbound WhatsApp message hit consumePendingClaim), or
  //   2. The user holds a live pendingClaim AND the WhatsApp adapter is
  //      connected (QR pairing succeeded but the user hasn't sent the first
  //      message yet — without this branch, the UI flips back to "Disconnected"
  //      the moment loadChannelStatus refetches after a successful scan).
  fastify.get(
    '/api/channels/whatsapp/link/me',
    { preHandler: requireAuth, config: { rateLimit: rl('read') } },
    async (req, _reply) => {
      const user = (req as any).authUser;
      const link = await getLinkedWhatsAppByCruxUser(user.id);
      if (link) {
        return { linked: true, whatsappDisplayName: link.displayName };
      }
      const adapter = getAdapter('whatsapp');
      const pairingPending = adapter?.isConnected() === true && hasPendingClaimFor(user.id);
      return { linked: pairingPending, whatsappDisplayName: null };
    },
  );

  // ── WhatsApp Disconnect ──
  // Per-user unlink only — does NOT touch the shared adapter or wipe device auth.
  // The bot stays alive for everyone else linked to it.
  fastify.post(
    '/api/channels/whatsapp/disconnect',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, _reply: FastifyReply) => {
      const user = (req as any).authUser;
      const removed = await unlinkWhatsAppByCruxUser(user.id);
      invalidateUserCacheByCruxUser(user.id);
      // Drop any in-flight pending claim this user holds — they're disconnecting,
      // they shouldn't auto-link the next inbound sender to themselves.
      clearPendingClaimFor(user.id);
      log.info(`WhatsApp unlink for crux user ${user.id}: ${removed ? 'ok' : 'no rows'}`);
      return { success: true };
    },
  );

  // ── Telegram Connect ──
  // Shared bot — many Crux users link against the same bot. First caller spins
  // the bot up; later callers see it's already alive and return without touching it.
  // Per-user link state lives in channelLink, not in adapter ownership.
  fastify.post(
    '/api/channels/telegram/connect',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const botToken = process.env.TELEGRAM_BOT_TOKEN;
      if (!botToken) {
        return reply.code(400).send({
          error: 'TELEGRAM_BOT_TOKEN must be set in .env. Get it from @BotFather on Telegram.',
        });
      }

      const existing = getAdapter('telegram') as TelegramService | undefined;
      if (existing?.isConnected()) {
        return { status: 'already_connected', botUsername: existing.getBotUsername() };
      }

      // Stale registry entry from a crashed init — drop it before re-creating
      if (existing) {
        try { await existing.shutdown(); } catch {}
        removeAdapter('telegram');
      }

      try {
        const telegramSlug = (req as any).authUser?.slug || '';
        const telegram = new TelegramService(botToken, telegramSlug);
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

  // ── Telegram Bot Link ──
  fastify.get('/api/channels/telegram/qr', { config: { rateLimit: rl('polling') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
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

  // ── Telegram Deep-Link Pairing ──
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
        expiresInSeconds: LINK_TOKEN_TTL_MS / 1000,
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
      const expired = link.status === 'pending' && Date.now() - createdAt > LINK_TOKEN_TTL_MS;

      return {
        status: expired ? 'expired' : link.status,
        telegramDisplayName: link.telegramDisplayName,
        linkedAt: link.linkedAt,
      };
    },
  );

  // ── Telegram Link Status ──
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

  // ── Telegram Unlink ──
  fastify.delete(
    '/api/channels/telegram/link/me',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req, _reply) => {
      const user = (req as any).authUser;
      await unlinkTelegramByCruxUser(user.id);
      invalidateUserCacheByCruxUser(user.id);
      return { success: true };
    },
  );

  // ── Telegram Auth (Flow B: Telegram → Web) ──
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

      const createdAt = new Date(link.createdAt).getTime();
      if (Date.now() - createdAt > LINK_TOKEN_TTL_MS) {
        return reply.code(410).send({ error: 'Token expired. Please start a new conversation in Telegram.' });
      }

      const user = (req as any).authUser;
      const telegramUserId = link.telegramUserId!;
      const completed = await completeTelegramAuthToken(token, telegramUserId, user.id, user.email ?? null);

      if (!completed) {
        return reply.code(500).send({ error: 'Failed to complete linking' });
      }

      await ensureApprovedUser('telegram', telegramUserId, link.telegramDisplayName || 'Telegram User', user.id);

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

  // ── Users ──
  // Scoped to the requesting Crux user — never expose other users' channel links
  // (phone numbers, telegram IDs are PII).
  fastify.get(
    '/api/channels/users',
    { preHandler: requireAuth, config: { rateLimit: rl('read') } },
    async (req: FastifyRequest, _reply: FastifyReply) => {
      const user = (req as any).authUser;
      return { users: await getUsersForCruxUser(user.id) };
    },
  );

  // ── Discord ──
  fastify.post('/api/channels/discord/connect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, reply: FastifyReply) => {
    const { botToken } = (req.body as any) || {};
    const token = botToken || process.env.DISCORD_BOT_TOKEN;

    if (!token) {
      return reply.code(400).send({ error: 'Bot token is required' });
    }

    const existing = getAdapter('discord');
    if (existing?.isConnected()) {
      return { success: true, status: 'already_connected', botUsername: (existing as DiscordService).getBotUsername() };
    }

    try {
      const discordUsername = (req as any).authUser?.slug || '';
      const discord = new DiscordService(token, discordUsername);
      registerAdapter(discord);
      await discord.initialize();
      log.info('Discord bot connected via API');
      return { success: true, botUsername: discord.getBotUsername() };
    } catch (err: unknown) {
      return reply.code(500).send({ error: `Failed to connect Discord bot: ${errMsg(err)}` });
    }
  });

  fastify.post('/api/channels/discord/disconnect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, _reply: FastifyReply) => {
    const discord = getAdapter('discord');
    if (!discord) {
      return { success: true, status: 'not_connected' };
    }

    try {
      await discord.shutdown();
    } catch { /* ignore */ }
    removeAdapter('discord');
    const discordSlug = (req as any).authUser?.slug;
    if (discordSlug) clearDiscordConfig(discordSlug);

    sendSSE('discord_status', { status: 'disconnected' });
    log.info('Discord disconnected via API');

    return { success: true };
  });

  // Discord OAuth linking — called via authenticated AJAX from the Electron
  // renderer (cookies attach). Returns the discord.com authorize URL with the
  // userId encoded in `state`; the renderer opens that URL in the system
  // browser. This avoids navigating the system browser to a crux.org.in route
  // that requires session cookies the system browser doesn't have.
  fastify.get('/api/channels/discord/oauth/start', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, reply: FastifyReply) => {
    const userId = (req as any).authUser?.id;
    if (!userId) return reply.code(401).send({ error: 'Auth required' });

    const clientId = process.env.DISCORD_CLIENT_ID;
    if (!clientId) return reply.code(500).send({ error: 'DISCORD_CLIENT_ID not configured' });

    const redirectUri = `${getPublicBackendUrl()}/api/channels/discord/oauth/callback`;
    const state = Buffer.from(JSON.stringify({ userId, ts: Date.now() })).toString('base64');

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'identify',
      state,
    });

    return { authUrl: `https://discord.com/api/oauth2/authorize?${params.toString()}` };
  });

  // Discord OAuth callback — exchanges code for user info, completes link
  fastify.get('/api/channels/discord/oauth/callback', { config: { rateLimit: rl('unauthenticated') } }, async (req: FastifyRequest, reply: FastifyReply) => {
    const { code, state: stateParam, error: oauthError } = req.query as {
      code?: string; state?: string; error?: string;
    };

    if (oauthError || !code || !stateParam) {
      return reply.redirect(authErrorRedirect(oauthError || 'Missing authorization code'));
    }

    let userId: string;
    try {
      const decoded = JSON.parse(Buffer.from(stateParam, 'base64').toString('utf-8'));
      userId = decoded.userId;
      const tokenAge = Date.now() - decoded.ts;
      if (tokenAge > LINK_TOKEN_TTL_MS) {
        return reply.redirect(authErrorRedirect('Link expired. Please try again.'));
      }
    } catch {
      return reply.redirect(authErrorRedirect('Invalid request.'));
    }

    const clientId = process.env.DISCORD_CLIENT_ID!;
    const clientSecret = process.env.DISCORD_CLIENT_SECRET!;
    const redirectUri = `${getPublicBackendUrl()}/api/channels/discord/oauth/callback`;

    try {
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

      const userRes = await axios.get('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      const discordUserId = userRes.data.id;
      const displayName = userRes.data.global_name || userRes.data.username;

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
      return reply.redirect(authSuccessRedirect());
    } catch (err) {
      log.error('Discord OAuth callback failed:', (err as Error)?.message);
      return reply.redirect(authErrorRedirect('Could not complete Discord authorization. Please try again.'));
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
    if (result) {
      invalidateUserCacheByCruxUser(userId);
      sendSSE('discord_unlinked', { userId });
    }
    return { success: result };
  });

  // ── Config ──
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
