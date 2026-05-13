// routes/telegramAuthEntry.ts
// Server-side handler for GET /telegram-auth/:token — the URL the Telegram
// /start link points to. Mirrors the structure of the Discord OAuth callback
// in channels.ts: validate the token, complete the link, redirect to the
// universal /auth/callback page via authSuccessRedirect / authErrorRedirect.
//
// No custom Telegram UI here. The success/error UX is whatever
// /auth/callback decides to render — same destination GitHub, Notion, Discord
// and email-verify all hit, so the brand stays consistent across providers.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../auth/auth.js';
import { authSuccessRedirect, authErrorRedirect } from '../utils/authPages.js';
import {
  getTelegramLinkByToken,
  completeTelegramAuthToken,
} from '../services/storage/channelLinks.js';
import { ensureApprovedUser } from '../channels/pairingStore.js';
import { getAdapter } from '../channels/channelRouter.js';
import { TelegramService } from '../channels/telegram/telegramService.js';
import { sendSSE } from '../services/sse.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('TG-AUTH-ENTRY');

// Same TTL as the API endpoint in routes/channels.ts — keep in sync.
const LINK_TOKEN_TTL_MS = 10 * 60 * 1000;

export const telegramAuthEntryRoute = async (
  req: FastifyRequest<{ Params: { token: string } }>,
  reply: FastifyReply,
): Promise<void> => {
  const { token } = req.params;
  if (!token) {
    return reply.redirect(authErrorRedirect('Missing link token.', { type: 'telegram-link' }));
  }

  // Telegram links are clicked in the user's browser, which often has no Crux
  // session cookie (Electron and the system browser keep separate cookie jars
  // by OS design). Asking the user to sign in *again* in the browser when
  // they're already signed in two inches away in the desktop app is bad UX.
  // Instead, hand off to the desktop app via the crux:// custom protocol —
  // the React app at /telegram-auth/:token completes the link using the local
  // backend's already-authenticated session. The handoff page also offers a
  // "Download Crux" fallback for users who don't have the app installed yet.
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session) {
    return reply.redirect(authSuccessRedirect({
      type: 'telegram-deeplink',
      token,
    }));
  }

  const link = await getTelegramLinkByToken(token);
  if (!link) {
    return reply.redirect(authErrorRedirect('Token not found or already used.', { type: 'telegram-link' }));
  }
  if (link.status !== 'pending_auth') {
    return reply.redirect(authErrorRedirect('Token already used.', { type: 'telegram-link' }));
  }
  const createdAt = new Date(link.createdAt).getTime();
  if (Date.now() - createdAt > LINK_TOKEN_TTL_MS) {
    return reply.redirect(authErrorRedirect('Token expired. Please /start a new conversation in Telegram.', { type: 'telegram-link' }));
  }

  const user = session.user as { id: string; email?: string | null };
  const telegramUserId = link.telegramUserId!;

  try {
    const completed = await completeTelegramAuthToken(token, telegramUserId, user.id, user.email ?? null);
    if (!completed) {
      return reply.redirect(authErrorRedirect('Failed to complete linking.', { type: 'telegram-link' }));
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
    log.info(`Telegram linked: ${link.telegramDisplayName || telegramUserId} -> ${user.id}`);

    return reply.redirect(authSuccessRedirect({
      type: 'telegram-link',
      displayName: link.telegramDisplayName || '',
      botUsername: telegram?.getBotUsername() || '',
    }));
  } catch (err) {
    log.error('telegram link entry failed:', err);
    return reply.redirect(authErrorRedirect('Could not complete Telegram authorization. Please try again.', { type: 'telegram-link' }));
  }
};
