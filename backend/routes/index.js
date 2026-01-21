// routes/index.js
import { browseRoute } from './browse.js';
import { eventsRoute } from './events.js';
import { initRoute } from './init.js';
import { chatRoute } from './chat.js';
import { answerRoute } from './answer.js';

export const registerRoutes = (fastify) => {
  fastify.get('/api/browse', browseRoute);
  fastify.get('/api/events', eventsRoute);
  fastify.post('/api/init', initRoute);
  fastify.post('/api/chat', chatRoute);
  fastify.post('/api/answer', answerRoute);
};