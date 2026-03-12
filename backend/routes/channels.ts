// routes/channels.ts
// Admin REST API for managing messaging channel integrations

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getAdapter } from '../channels/channelRouter.js';
import {
  getAllUsers,
  getPendingUsers,
  approveByCode,
  blockUser,
  getDMPolicy,
  setDMPolicy,
} from '../channels/pairingStore.js';
import type { WhatsAppService } from '../channels/whatsapp/whatsappService.js';
import type { ChannelType, DMPolicy } from '../channels/types.js';

export const registerChannelRoutes = (fastify: FastifyInstance): void => {
  // --- Status ---
  fastify.get('/api/channels/status', async (_req: FastifyRequest, _reply: FastifyReply) => {
    const whatsapp = getAdapter('whatsapp');
    return {
      whatsapp: {
        enabled: !!whatsapp,
        connected: whatsapp?.isConnected() ?? false,
      },
      telegram: {
        enabled: false,
        connected: false,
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
    return {
      dmPolicy: getDMPolicy(),
      whatsappEnabled: !!whatsapp,
      telegramEnabled: false,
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
