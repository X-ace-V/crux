// routes/channels.ts
// Admin REST API for managing messaging channel integrations

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getAdapter, registerAdapter, removeAdapter } from '../channels/channelRouter.js';
import {
  getAllUsers,
  getPendingUsers,
  approveByCode,
  blockUser,
  getDMPolicy,
  setDMPolicy,
} from '../channels/pairingStore.js';
import { TelegramService } from '../channels/telegram/telegramService.js';
import { clearTelegramConfig } from '../channels/telegram/telegramConfig.js';
import { sendSSE } from '../services/sse.js';
import type { WhatsAppService } from '../channels/whatsapp/whatsappService.js';
import type { ChannelType, DMPolicy } from '../channels/types.js';

export const registerChannelRoutes = (fastify: FastifyInstance): void => {
  // --- Status ---
  fastify.get('/api/channels/status', async (_req: FastifyRequest, _reply: FastifyReply) => {
    const whatsapp = getAdapter('whatsapp');
    const telegram = getAdapter('telegram') as TelegramService | undefined;
    return {
      whatsapp: {
        enabled: !!whatsapp,
        connected: whatsapp?.isConnected() ?? false,
      },
      telegram: {
        enabled: !!telegram,
        connected: telegram?.isConnected() ?? false,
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

  // --- Telegram Connect (QR code flow) ---
  fastify.post(
    '/api/channels/telegram/connect',
    async (_req: FastifyRequest, reply: FastifyReply) => {
      // Check env vars
      if (!process.env.TELEGRAM_API_ID || !process.env.TELEGRAM_API_HASH) {
        return reply.code(400).send({
          error: 'TELEGRAM_API_ID and TELEGRAM_API_HASH must be set in .env. Get them from https://my.telegram.org/apps',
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
        const telegram = new TelegramService();
        registerAdapter(telegram);

        // Start QR login in background (non-blocking)
        telegram.startQRLogin().catch((err) => {
          console.error('[TELEGRAM] QR login background error:', err);
        });

        return { status: 'qr_pending' };
      } catch (err) {
        removeAdapter('telegram');
        const message = (err as Error)?.message || 'Failed to start Telegram';
        console.error('[TELEGRAM] Connect failed:', message);
        return reply.code(400).send({ error: message });
      }
    },
  );

  // --- Telegram QR polling ---
  fastify.get('/api/channels/telegram/qr', async (_req: FastifyRequest, _reply: FastifyReply) => {
    const telegram = getAdapter('telegram') as TelegramService | undefined;
    if (!telegram) {
      return { qr: null, status: 'disabled' };
    }
    return {
      qr: telegram.getQR?.() ?? null,
      status: telegram.isConnected() ? 'connected' : 'waiting_for_scan',
    };
  });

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
      console.log('[TELEGRAM] Disconnected via API');

      return { success: true };
    },
  );

  // --- Users ---
  fastify.get('/api/channels/users', async (_req: FastifyRequest, _reply: FastifyReply) => {
    return { users: getAllUsers() };
  });

  fastify.get('/api/channels/users/pending', async (_req: FastifyRequest, _reply: FastifyReply) => {
    return { users: getPendingUsers() };
  });

  // --- Pairing ---
  fastify.post(
    '/api/channels/pairing/approve',
    async (req: FastifyRequest<{ Body: { code: string } }>, reply: FastifyReply) => {
      const { code } = req.body;
      if (!code) return reply.code(400).send({ error: 'code is required' });

      const user = approveByCode(code);
      if (!user) {
        return reply.code(404).send({ error: 'Invalid or expired pairing code' });
      }

      // Notify the user on their channel
      const adapter = getAdapter(user.channelType);
      if (adapter) {
        adapter.sendTextMessage(
          user.channelUserId,
          'Your account has been approved! You can now chat with Crux AI.\n\nType /help to see available commands.',
        ).catch(() => {});
      }

      return { success: true, user };
    },
  );

  fastify.post(
    '/api/channels/pairing/block',
    async (
      req: FastifyRequest<{ Body: { channelType: ChannelType; channelUserId: string } }>,
      reply: FastifyReply,
    ) => {
      const { channelType, channelUserId } = req.body;
      if (!channelType || !channelUserId) {
        return reply.code(400).send({ error: 'channelType and channelUserId are required' });
      }

      const success = blockUser(channelType, channelUserId);
      if (!success) {
        return reply.code(404).send({ error: 'User not found' });
      }

      return { success: true };
    },
  );

  // --- Config ---
  fastify.get('/api/channels/config', async (_req: FastifyRequest, _reply: FastifyReply) => {
    const whatsapp = getAdapter('whatsapp');
    const telegram = getAdapter('telegram');
    return {
      dmPolicy: getDMPolicy(),
      whatsappEnabled: !!whatsapp,
      telegramEnabled: !!telegram,
    };
  });

  fastify.patch(
    '/api/channels/config',
    async (
      req: FastifyRequest<{ Body: { dmPolicy?: DMPolicy } }>,
      reply: FastifyReply,
    ) => {
      const { dmPolicy } = req.body;

      if (dmPolicy) {
        const validPolicies: DMPolicy[] = ['pairing', 'allowlist', 'open', 'disabled'];
        if (!validPolicies.includes(dmPolicy)) {
          return reply.code(400).send({ error: `Invalid DM policy. Must be one of: ${validPolicies.join(', ')}` });
        }
        setDMPolicy(dmPolicy);
      }

      return { success: true, dmPolicy: getDMPolicy() };
    },
  );
};
