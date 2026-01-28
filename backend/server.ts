// server.ts
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { PORT } from './config.js';
import { registerRoutes } from './routes/index.js';

const fastify = Fastify({ logger: true });

await fastify.register(cors, { origin: '*' });

registerRoutes(fastify);

try {
  await fastify.listen({ port: PORT });
  console.log(`[SERVER] Running on http://localhost:${PORT}`);
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}