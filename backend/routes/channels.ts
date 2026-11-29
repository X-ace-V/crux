// routes/channels.ts
// Desktop settings API for the local channels (all install-token protected).

import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  ChannelSetupError,
  connectDiscord,
  connectEmail,
  connectWhatsApp,
  getWhatsAppQR,
  connectTelegram,
  disconnectChannel,
  getChannelsStatus,
  newPairingCode,
} from '../channels/channelManager.js';
import type { ChannelType } from '../types/channel.js';
import { rl } from '../middleware/rateLimit.js';
import { clearPairingCode } from '../channels/channelPairing.js';

const CHANNELS: ChannelType[] = ['telegram', 'discord', 'whatsapp', 'email'];

const setupError = (reply: FastifyReply, err: unknown) => {
  if (err instanceof ChannelSetupError) return reply.code(400).send({ error: err.message });
  throw err;
};

export const registerChannelRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/api/channels/status', { config: { rateLimit: rl('read') } }, async () => getChannelsStatus());

  fastify.post('/api/channels/telegram/connect', { config: { rateLimit: rl('write') } }, async (req, reply) => {
    try {
      await connectTelegram((req.body as { botToken?: unknown } | undefined)?.botToken);
      return getChannelsStatus().telegram;
    } catch (err) {
      return setupError(reply, err);
    }
  });

  fastify.post('/api/channels/discord/connect', { config: { rateLimit: rl('write') } }, async (req, reply) => {
    try {
      await connectDiscord((req.body as { botToken?: unknown } | undefined)?.botToken);
      return getChannelsStatus().discord;
    } catch (err) {
      return setupError(reply, err);
    }
  });

  fastify.post('/api/channels/email/connect', { config: { rateLimit: rl('write') } }, async (req, reply) => {
    try {
      await connectEmail(req.body);
      return getChannelsStatus().email;
    } catch (err) {
      return setupError(reply, err);
    }
  });

  fastify.post('/api/channels/whatsapp/connect', { config: { rateLimit: rl('write') } }, async (_req, reply) => {
    try {
      await connectWhatsApp();
      return getWhatsAppQR();
    } catch (err) {
      return setupError(reply, err);
    }
  });

  // Polled by the QR modal; polling also keeps unscanned QR codes regenerating.
  fastify.get('/api/channels/whatsapp/qr', { config: { rateLimit: rl('read') } }, async () => getWhatsAppQR());

  fastify.post<{ Params: { channel: string } }>(
    '/api/channels/:channel/pairing-code',
    { config: { rateLimit: rl('write') } },
    async (req, reply) => {
      const { channel } = req.params;
      if (channel !== 'telegram' && channel !== 'discord') return reply.code(404).send({ error: 'Unknown channel' });
      try {
        return newPairingCode(channel);
      } catch (err) {
        return setupError(reply, err);
      }
    },
  );

  // The desktop revokes the pending code when the pairing window closes.
  fastify.delete<{ Params: { channel: string } }>(
    '/api/channels/:channel/pairing-code',
    { config: { rateLimit: rl('write') } },
    async (req, reply) => {
      const { channel } = req.params;
      if (channel !== 'telegram' && channel !== 'discord') return reply.code(404).send({ error: 'Unknown channel' });
      clearPairingCode(channel);
      return { ok: true };
    },
  );

  fastify.delete<{ Params: { channel: string } }>(
    '/api/channels/:channel',
    { config: { rateLimit: rl('write') } },
    async (req, reply) => {
      const channel = req.params.channel as ChannelType;
      if (!CHANNELS.includes(channel)) return reply.code(404).send({ error: 'Unknown channel' });
      try {
        await disconnectChannel(channel);
        return { ok: true };
      } catch (err) {
        return setupError(reply, err);
      }
    },
  );
};
