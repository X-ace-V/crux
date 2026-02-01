// routes/index.ts
import type { FastifyInstance } from 'fastify';
import { browseRoute } from './browse.js';
import { eventsRoute } from './events.js';
import { initRoute } from './init.js';
import { chatRoute } from './chat.js';
import { chatSimpleRoute } from './chat-simple.js';

export const registerRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/api/browse', browseRoute);
  fastify.get('/api/events', eventsRoute);
  fastify.post('/api/init', initRoute);
  fastify.post('/api/chat', chatRoute);
  fastify.post('/api/chat-simple', chatSimpleRoute);  
};