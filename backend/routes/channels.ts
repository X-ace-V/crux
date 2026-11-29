// routes/channels.ts
// Admin REST API for managing messaging channel integrations

import crypto from 'crypto';
import nodemailer from 'nodemailer';
import dns from 'dns/promises';
import { ImapFlow } from 'imapflow';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import net from 'net';
import { isPrivateIp } from '../lib/ssrfGuard.js';
import { getAdapter, getOwnedAdapter, registerAdapter, removeAdapter, SHARED_OWNER } from '../channels/channelRouter.js';
import {
  getUsersForCruxUser,
  invalidateUserCacheByCruxUser,
} from '../channels/pairingStore.js';
import { TelegramService } from '../channels/telegram/telegramService.js';
import { sendSSE } from '../services/sse.js';
import { requireAuth } from '../auth/authMiddleware.js';
import { signChannelOAuthState, verifyChannelOAuthState } from '../auth/channelOAuthState.js';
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
  unlinkEmailByCruxUser,
} from '../services/storage/channelLinks.js';
import { ensureApprovedUser } from '../channels/pairingStore.js';
import { WhatsAppService, wipeWhatsAppAuthState } from '../channels/whatsapp/whatsappService.js';
import { setPendingClaim, clearPendingClaimFor, hasPendingClaimFor } from '../channels/whatsapp/pendingClaim.js';
import { DiscordService } from '../channels/discord/discordService.js';
import { clearDiscordConfig } from '../channels/discord/discordConfig.js';
import {
  saveUserChannelCredentials,
  getUserChannelCredentials,
  markUserChannelConnected,
  deleteUserChannelCredentials,
} from '../services/storage/userChannelCredentials.js';
import { EmailService } from '../channels/email/emailService.js';
import {
  saveEmailAccount,
  getEmailAccount,
  getEmailAccountPublic,
  getEmailVerifyState,
  markEmailVerified,
  markEmailConnected,
  deleteEmailAccount,
  hashVerifyCode,
} from '../services/storage/emailAccounts.js';
import { createLogger, errMsg } from '../utils/logger.js';
import { rl } from '../middleware/rateLimit.js';
import { authSuccessRedirect, authErrorRedirect } from '../utils/authPages.js';
import { getPublicBackendUrl } from '../utils/publicBackendUrl.js';
import { backendSecret } from '../config/env.js';

const log = createLogger('CHANNEL');

// ── Timing ──
const LINK_TOKEN_TTL_MS = 10 * 60 * 1000;

export const registerChannelRoutes = (fastify: FastifyInstance): void => {
  // ── Status ──
  // Scoped to the requesting Crux user — each user owns their own bots/phone
  // pair, so status is per-user.
  fastify.get(
    '/api/channels/status',
    { preHandler: requireAuth, config: { rateLimit: rl('polling') } },
    async (req: FastifyRequest, _reply: FastifyReply) => {
      const userId = (req as any).authUser?.id;
      const whatsapp = userId ? getAdapter(userId, 'whatsapp') : undefined;
      const telegram = userId ? (getAdapter(userId, 'telegram') as TelegramService | undefined) : undefined;
      const discord = userId ? (getAdapter(userId, 'discord') as DiscordService | undefined) : undefined;
      const emailAdapter = userId ? (getOwnedAdapter(userId, 'email') as EmailService | undefined) : undefined;
      const emailAccount = userId ? await getEmailAccountPublic(userId) : null;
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
        email: {
          enabled: !!emailAccount,
          connected: emailAdapter?.isConnected() ?? false,
          verified: emailAccount?.verified ?? false,
          agentAddress: emailAdapter?.getAgentAddress?.() ?? emailAccount?.agentAddress ?? null,
        },
      };
    },
  );

  // ── WhatsApp QR ──
  // Auth required — each user polls their own QR. Without auth, anyone could
  // peek at any user's QR code (which is single-use, but still PII).
  fastify.get(
    '/api/channels/whatsapp/qr',
    { preHandler: requireAuth, config: { rateLimit: rl('polling') } },
    async (req: FastifyRequest, _reply: FastifyReply) => {
      const userId = (req as any).authUser?.id;
      const whatsapp = userId ? (getAdapter(userId, 'whatsapp') as WhatsAppService | undefined) : undefined;
      if (!whatsapp) {
        return { qr: null, status: 'disabled' };
      }
      return {
        qr: whatsapp.getQR?.() ?? null,
        status: whatsapp.isConnected() ? 'connected' : 'waiting_for_scan',
      };
    },
  );

  // ── WhatsApp Connect ──
  // Requires auth so we can register a pending-claim for the Crux user. When
  // an inbound WhatsApp message arrives, the auto-link path consumes that claim
  // (atomic, TTL'd) to associate the sender with the right Crux account.
  fastify.post(
    '/api/channels/whatsapp/connect',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const userId = (req as any).authUser?.id;
      const userSlug = (req as any).authUser?.slug;
      if (!userId) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!userSlug) {
        // Auth state lives in Crux/<slug>/channels/whatsapp-auth — without a
        // slug there is nowhere safe to persist the phone pairing.
        return reply.code(500).send({ error: 'Account has no slug - cannot store WhatsApp pairing' });
      }

      setPendingClaim(userId);
      // Per-user claim store — no cross-user conflicts. Same user re-clicking
      // just refreshes their TTL.

      const existing = getAdapter(userId, 'whatsapp');
      if (existing?.isConnected()) {
        return { status: 'already_connected' };
      }

      // Stale registry entry from a crashed init — drop it before re-creating
      if (existing) {
        try { await existing.shutdown(); } catch {}
        removeAdapter(userId, 'whatsapp');
      }

      try {
        const whatsapp = new WhatsAppService(userId, userSlug);
        registerAdapter(whatsapp);
        await whatsapp.initialize();
        return { status: 'waiting_for_scan' };
      } catch (err) {
        removeAdapter(userId, 'whatsapp');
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
      const adapter = getAdapter(user.id, 'whatsapp');
      const pairingPending = adapter?.isConnected() === true && hasPendingClaimFor(user.id);
      return { linked: pairingPending, whatsappDisplayName: null };
    },
  );

  // ── WhatsApp Disconnect ──
  // Per-user: tears down this user's WhatsApp adapter (their own phone pair),
  // wipes their auth dir, and drops their channel link rows. Other users'
  // WhatsApp adapters are untouched.
  fastify.post(
    '/api/channels/whatsapp/disconnect',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, _reply: FastifyReply) => {
      const user = (req as any).authUser;
      const adapter = getAdapter(user.id, 'whatsapp') as WhatsAppService | undefined;
      if (adapter) {
        try {
          await adapter.logout();
        } catch (err) {
          log.warn(`WhatsApp logout failed for ${user.id}:`, err);
        }
        removeAdapter(user.id, 'whatsapp');
      }
      // Wipe the on-disk pairing by slug regardless of whether an adapter was
      // loaded — otherwise leftover creds.json silently re-pairs the old phone
      // on the next connect/boot and the user can't switch numbers.
      if (user.slug) wipeWhatsAppAuthState(user.slug);
      const removed = await unlinkWhatsAppByCruxUser(user.id);
      invalidateUserCacheByCruxUser(user.id);
      clearPendingClaimFor(user.id);
      log.info(`WhatsApp disconnect for crux user ${user.id}: ${removed ? 'ok' : 'no rows'}`);
      return { success: true };
    },
  );

  // ── Telegram Connect ──
  // Per-user, bring-your-own-bot. Each Crux user supplies their own bot token
  // from @BotFather; Crux spins up an isolated TelegramService instance for
  // that user. Tokens are persisted (encrypted) so a server restart can
  // resurrect each user's bot without prompting them again.
  //
  // Request: { botToken: string } — required on first connect. Subsequent
  // calls can omit it and Crux will reuse the stored token.
  fastify.post(
    '/api/channels/telegram/connect',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const user = (req as any).authUser;
      if (!user?.id) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const { botToken: bodyToken } = (req.body as any) || {};
      const sharedToken = (backendSecret('TELEGRAM_BOT_TOKEN') || '').trim() || null;
      let botToken: string | null = bodyToken || null;
      if (!botToken) {
        const stored = await getUserChannelCredentials(user.id, 'telegram');
        // Fall back to the shared bot token from the environment (e.g. Render's
        // TELEGRAM_BOT_TOKEN) so a single deploy-wide bot serves every user
        // who hasn't supplied their own token and QR linking works out of the box.
        botToken = stored?.botToken ?? sharedToken;
      }
      if (!botToken) {
        return reply.code(400).send({
          error: 'Telegram bot token is required. Get one from @BotFather on Telegram and send it as { botToken: "..." }.',
        });
      }

      // Shared deploy-wide bot: the SHARED_OWNER singleton (started at boot)
      // already polls this token — a second instance would 409 it. Nothing
      // per-user to start or persist; the user links against the shared bot.
      if (sharedToken && botToken === sharedToken) {
        const shared = getOwnedAdapter(SHARED_OWNER, 'telegram') as TelegramService | undefined;
        if (!shared?.isConnected()) {
          return reply.code(503).send({ error: 'Shared Telegram bot is not running - check TELEGRAM_BOT_TOKEN on the server.' });
        }
        return { status: 'connected', botUsername: shared.getBotUsername() };
      }

      // Owner-strict lookup — getAdapter's shared fallback would report the
      // deploy bot as "already_connected" and silently ignore the user's own token.
      const existing = getOwnedAdapter(user.id, 'telegram') as TelegramService | undefined;
      if (existing?.isConnected()) {
        return { status: 'already_connected', botUsername: existing.getBotUsername() };
      }

      // Stale registry entry from a crashed init — drop it before re-creating
      if (existing) {
        try { await existing.shutdown(); } catch {}
        removeAdapter(user.id, 'telegram');
      }

      try {
        const telegram = new TelegramService(botToken, user.id, user.slug || '');
        registerAdapter(telegram);
        await telegram.initialize();

        // Persist the (newly verified) token + username so the next restart
        // can resurrect this user's bot lazily.
        await saveUserChannelCredentials(user.id, 'telegram', botToken, telegram.getBotUsername());
        await markUserChannelConnected(user.id, 'telegram', telegram.getBotUsername(), true);

        return { status: 'connected', botUsername: telegram.getBotUsername() };
      } catch (err) {
        removeAdapter(user.id, 'telegram');
        const message = (err as Error)?.message || 'Failed to start Telegram bot';
        log.error('Telegram connect failed:', message);
        return reply.code(400).send({ error: message });
      }
    },
  );

  // ── Telegram Bot Link ──
  fastify.get(
    '/api/channels/telegram/qr',
    { preHandler: requireAuth, config: { rateLimit: rl('polling') } },
    async (req: FastifyRequest, _reply: FastifyReply) => {
      const userId = (req as any).authUser?.id;
      const telegram = userId ? (getAdapter(userId, 'telegram') as TelegramService | undefined) : undefined;
      if (!telegram || !telegram.isConnected()) {
        return { botUsername: null, botLink: null, status: 'disconnected' };
      }
      const botUsername = telegram.getBotUsername();
      return {
        botUsername,
        botLink: `https://t.me/${botUsername}`,
        status: 'connected',
      };
    },
  );

  // ── Telegram Deep-Link Pairing ──
  fastify.post(
    '/api/channels/telegram/link',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const user = (req as any).authUser;
      const telegram = getAdapter(user.id, 'telegram') as TelegramService | undefined;
      if (!telegram || !telegram.isConnected()) {
        return reply.code(400).send({ error: 'Telegram bot is not connected' });
      }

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
      const user = (req as any).authUser;
      const { token } = req.query;
      if (!token) {
        return reply.code(400).send({ error: 'token query parameter is required' });
      }

      const link = await getTelegramLinkByToken(token);
      // Scope to the caller — a link created by another user must not leak its
      // status/display name to whoever guesses or replays the token.
      if (!link || link.userId !== user.id) {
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
  // Per-user: tears down this user's Telegram bot, drops stored credentials,
  // and removes their channelLink rows. Doesn't touch any other user.
  fastify.delete(
    '/api/channels/telegram/link/me',
    { preHandler: requireAuth, config: { rateLimit: rl('write') } },
    async (req, _reply) => {
      const user = (req as any).authUser;
      // Owner-strict — the shared fallback would hand back the deploy-wide
      // bot here and one user's unlink would kill it for everyone. Shared-bot
      // users disconnect by dropping their ChannelLink row below.
      const adapter = getOwnedAdapter(user.id, 'telegram');
      if (adapter) {
        try { await adapter.shutdown(); } catch { /* ignore */ }
        removeAdapter(user.id, 'telegram');
      }
      await deleteUserChannelCredentials(user.id, 'telegram');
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

      const telegram = getAdapter(user.id, 'telegram') as TelegramService | undefined;
      if (telegram?.isConnected()) {
        telegram.sendTextMessage(
          telegramUserId,
          'Your Crux account is now linked! You can start chatting.',
        ).catch(() => {});
      }

      sendSSE('telegram_linked', { linkToken: token, telegramUserId, ownerCruxUserId: user.id });

      const botUsername = telegram?.getBotUsername() || '';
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
  // Per-user, bring-your-own-bot. Same pattern as Telegram: token comes from
  // request body on first connect, stored encrypted for restart resurrection.
  fastify.post('/api/channels/discord/connect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, reply: FastifyReply) => {
    const user = (req as any).authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Authentication required' });

    const { botToken: bodyToken } = (req.body as any) || {};
    const sharedToken = (backendSecret('DISCORD_BOT_TOKEN') || '').trim() || null;
    let token: string | null = bodyToken || null;
    if (!token) {
      const stored = await getUserChannelCredentials(user.id, 'discord');
      // Shared-bot fallback to the env token (e.g. Render's DISCORD_BOT_TOKEN),
      // same rationale as Telegram — a deploy-wide bot serves users who
      // haven't pasted their own token.
      token = stored?.botToken ?? sharedToken;
    }
    if (!token) {
      return reply.code(400).send({
        error: 'Discord bot token is required. Get one from the Discord Developer Portal and send it as { botToken: "..." }.',
      });
    }

    // Shared deploy-wide bot — same single-instance rule as Telegram: the
    // SHARED_OWNER singleton already runs this token; nothing per-user to
    // start or persist.
    if (sharedToken && token === sharedToken) {
      const shared = getOwnedAdapter(SHARED_OWNER, 'discord') as DiscordService | undefined;
      if (!shared?.isConnected()) {
        return reply.code(503).send({ error: 'Shared Discord bot is not running - check DISCORD_BOT_TOKEN on the server.' });
      }
      return { success: true, status: 'connected', botUsername: shared.getBotUsername() };
    }

    // Owner-strict — the shared fallback would report the deploy bot as
    // "already_connected" and silently ignore the user's own token.
    const existing = getOwnedAdapter(user.id, 'discord');
    if (existing?.isConnected()) {
      return { success: true, status: 'already_connected', botUsername: (existing as DiscordService).getBotUsername() };
    }

    if (existing) {
      try { await existing.shutdown(); } catch {}
      removeAdapter(user.id, 'discord');
    }

    try {
      const discord = new DiscordService(token, user.id, user.slug || '');
      registerAdapter(discord);
      await discord.initialize();

      await saveUserChannelCredentials(user.id, 'discord', token, discord.getBotUsername());
      await markUserChannelConnected(user.id, 'discord', discord.getBotUsername(), true);

      log.info(`Discord bot connected for owner=${user.id}`);
      return { success: true, botUsername: discord.getBotUsername() };
    } catch (err: unknown) {
      removeAdapter(user.id, 'discord');
      return reply.code(500).send({ error: `Failed to connect Discord bot: ${errMsg(err)}` });
    }
  });

  fastify.post('/api/channels/discord/disconnect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, _reply: FastifyReply) => {
    const user = (req as any).authUser;
    if (!user?.id) {
      return { success: true, status: 'not_connected' };
    }

    // Owner-strict — never tear down the SHARED_OWNER deploy bot on a user
    // disconnect. Shared-bot users have no owned instance; their disconnect
    // is the credential/link cleanup below.
    const discord = getOwnedAdapter(user.id, 'discord');
    if (discord) {
      try {
        await discord.shutdown();
      } catch { /* ignore */ }
      removeAdapter(user.id, 'discord');
    }
    await deleteUserChannelCredentials(user.id, 'discord');
    const discordSlug = user?.slug;
    if (discordSlug) clearDiscordConfig(discordSlug);
    if (user?.id) await unlinkDiscordByCruxUser(user.id);

    sendSSE('discord_status', { status: 'disconnected', ownerCruxUserId: user.id });
    log.info(`Discord disconnected for owner=${user.id}`);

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
    const state = signChannelOAuthState(userId);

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

    // verifyChannelOAuthState rejects forged/tampered/expired state — its
    // signature is what binds this callback to the user who started the flow.
    const userId = verifyChannelOAuthState(stateParam);
    if (!userId) {
      return reply.redirect(authErrorRedirect('Invalid or expired link. Please try again.'));
    }

    const clientId = process.env.DISCORD_CLIENT_ID!;
    const clientSecret = backendSecret('DISCORD_CLIENT_SECRET')!;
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

      sendSSE('discord_linked', { discordUserId, displayName, ownerCruxUserId: userId });
      log.info(`Discord OAuth linked for Crux user ${userId}`);

      // Unlike Telegram's t.me link, Discord has no obvious "open the bot"
      // path after linking — users are left unable to find the bot. Surface
      // the bot id so the success page can render a deep-link straight into
      // the bot DM (https://discord.com/users/<botId>). getAdapter covers both
      // bring-your-own and the shared deploy-wide bot.
      const discordAdapter = getAdapter(userId, 'discord') as DiscordService | undefined;
      return reply.redirect(authSuccessRedirect({
        type: 'discord-link',
        displayName,
        botId: discordAdapter?.getBotId?.() || '',
        botUsername: discordAdapter?.getBotUsername?.() || '',
      }));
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
      sendSSE('discord_unlinked', { userId, ownerCruxUserId: userId });
    }
    return { success: result };
  });

  // Reject a caller-supplied mail host that resolves to any internal address —
  // the IMAP/SMTP sockets below would otherwise let a client port-scan the
  // internal network. Mirrors the SSRF guard's private-range check (lib/ssrfGuard).
  const assertPublicMailHost = async (host: string): Promise<void> => {
    const addresses = net.isIP(host)
      ? [host]
      : (await dns.lookup(host, { all: true })).map((entry) => entry.address);
    if (addresses.length === 0 || addresses.some(isPrivateIp)) {
      throw new Error('host not allowed');
    }
  };

  // ── Email Connect (BYOK mailbox) ──
  // The user provisions a dedicated mailbox for their agent and supplies its
  // IMAP+SMTP credentials. We validate both, store them encrypted, then email a
  // one-time code to the user's OWN address — the only sender ever allowed to
  // talk to the agent. Verifying that code (below) starts the IMAP listener.
  fastify.post('/api/channels/email/connect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, reply: FastifyReply) => {
    const user = (req as any).authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Authentication required' });

    const b = (req.body as any) || {};
    const agentAddress = String(b.agentAddress || '').trim();
    const ownerAddress = String(b.ownerAddress || '').trim();
    const imapHost = String(b.imapHost || '').trim();
    const smtpHost = String(b.smtpHost || '').trim();
    const imapPort = Number(b.imapPort) || 993;
    const smtpPort = Number(b.smtpPort) || 465;
    const password = String(b.password || '');

    const isEmail = (s: string): boolean => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
    if (!isEmail(agentAddress) || !isEmail(ownerAddress)) {
      return reply.code(400).send({ error: 'agentAddress and ownerAddress must be valid email addresses.' });
    }
    if (!imapHost || !smtpHost || !password) {
      return reply.code(400).send({ error: 'imapHost, smtpHost and password are required.' });
    }

    // Block hosts that resolve to internal addresses before opening any socket,
    // so a client can't use these connections to probe the internal network.
    try {
      await assertPublicMailHost(imapHost);
      await assertPublicMailHost(smtpHost);
    } catch {
      return reply.code(400).send({ error: 'imapHost and smtpHost must be public mail servers.' });
    }

    // 1) Validate IMAP login before storing anything.
    const imap = new ImapFlow({
      host: imapHost, port: imapPort, secure: imapPort === 993,
      auth: { user: agentAddress, pass: password }, logger: false,
    });
    try {
      await imap.connect();
      await imap.logout();
    } catch (err) {
      log.warn(`Email connect: IMAP login failed for owner=${user.id}: ${errMsg(err)}`);
      return reply.code(400).send({ error: 'IMAP login failed. Check the host, port and credentials.' });
    }

    // 2) Store the account (unverified) with a fresh confirmation code.
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await saveEmailAccount(
      user.id,
      { agentAddress, ownerAddress, imapHost, imapPort, smtpHost, smtpPort, secret: password },
      hashVerifyCode(code),
      expiresAt,
    );

    // 3) Email the code from the agent mailbox to the owner — proves the owner
    // controls that address AND validates the SMTP credentials in one step.
    try {
      const transport = nodemailer.createTransport({
        host: smtpHost, port: smtpPort, secure: smtpPort === 465,
        auth: { user: agentAddress, pass: password },
      });
      await transport.sendMail({
        from: agentAddress,
        to: ownerAddress,
        subject: 'Crux - Confirm your agent email',
        text: `Your Crux agent email confirmation code is: ${code}\n\nEnter it in Crux to finish connecting. This code expires in 10 minutes.`,
      });
    } catch (err) {
      await deleteEmailAccount(user.id).catch(() => {});
      log.warn(`Email connect: SMTP send failed for owner=${user.id}: ${errMsg(err)}`);
      return reply.code(400).send({ error: 'SMTP send failed. Check the host, port and credentials.' });
    }

    log.info(`Email connect: verification code sent for owner=${user.id}`);
    return { status: 'verification_sent', ownerAddress };
  });

  // ── Email Verify ──
  // Confirms the owner controls ownerAddress, then opens the IMAP IDLE listener.
  fastify.post('/api/channels/email/verify', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, reply: FastifyReply) => {
    const user = (req as any).authUser;
    if (!user?.id) return reply.code(401).send({ error: 'Authentication required' });
    const code = String(((req.body as any) || {}).code || '').trim();
    if (!code) return reply.code(400).send({ error: 'code is required' });

    const state = await getEmailVerifyState(user.id);
    if (!state || !state.verifyCodeHash) {
      return reply.code(400).send({ error: 'No pending email verification. Connect first.' });
    }
    if (state.verifyExpiresAt && state.verifyExpiresAt.getTime() < Date.now()) {
      return reply.code(410).send({ error: 'Verification code expired. Reconnect to get a new one.' });
    }
    if (hashVerifyCode(code) !== state.verifyCodeHash) {
      return reply.code(400).send({ error: 'Incorrect code.' });
    }

    await markEmailVerified(user.id);

    const account = await getEmailAccount(user.id);
    if (!account) return reply.code(500).send({ error: 'Account missing after verification.' });

    // Drop a stale adapter from a prior attempt before re-creating.
    const existing = getOwnedAdapter(user.id, 'email');
    if (existing) { try { await existing.shutdown(); } catch { /* ignore */ } removeAdapter(user.id, 'email'); }

    try {
      const service = new EmailService(account);
      registerAdapter(service);
      await service.initialize();
      await markEmailConnected(user.id, true);
      log.info(`Email channel connected for owner=${user.id}`);
      return { status: 'connected', agentAddress: account.agentAddress };
    } catch (err) {
      removeAdapter(user.id, 'email');
      await markEmailConnected(user.id, false).catch(() => {});
      return reply.code(500).send({ error: `Failed to start email listener: ${errMsg(err)}` });
    }
  });

  // ── Email Status (per-user) ──
  fastify.get('/api/channels/email/link/me', {
    preHandler: requireAuth, config: { rateLimit: rl('read') },
  }, async (req: FastifyRequest, _reply: FastifyReply) => {
    const user = (req as any).authUser;
    const account = user?.id ? await getEmailAccountPublic(user.id) : null;
    const adapter = user?.id ? (getOwnedAdapter(user.id, 'email') as EmailService | undefined) : undefined;
    return {
      linked: !!account?.verified,
      connected: adapter?.isConnected() ?? false,
      agentAddress: account?.agentAddress ?? null,
      ownerAddress: account?.ownerAddress ?? null,
    };
  });

  // ── Email Disconnect ──
  fastify.post('/api/channels/email/disconnect', {
    preHandler: requireAuth, config: { rateLimit: rl('write') },
  }, async (req: FastifyRequest, _reply: FastifyReply) => {
    const user = (req as any).authUser;
    if (!user?.id) return { success: true };
    const adapter = getOwnedAdapter(user.id, 'email');
    if (adapter) { try { await adapter.shutdown(); } catch { /* ignore */ } removeAdapter(user.id, 'email'); }
    await deleteEmailAccount(user.id);
    await unlinkEmailByCruxUser(user.id);
    invalidateUserCacheByCruxUser(user.id);
    sendSSE('email_status', { status: 'disconnected', ownerCruxUserId: user.id });
    log.info(`Email disconnected for owner=${user.id}`);
    return { success: true };
  });

  // ── Config ──
  // Channels are per-user, bring-your-own-credentials. Reports availability
  // as a capability flag (always true for hosted-multi-user) — the per-user
  // /status endpoint is what reports each user's own connection state.
  fastify.get('/api/channels/config', { config: { rateLimit: rl('unauthenticated') } }, async (_req: FastifyRequest, _reply: FastifyReply) => {
    return {
      whatsappEnabled: true,
      telegramEnabled: true,
      discordEnabled: true,
      emailEnabled: true,
    };
  });
};
