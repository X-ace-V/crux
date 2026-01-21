// routes/answer.js
import { answerQuestion } from '../listeners/questionHandler.js';

export const answerRoute = async (req, reply) => {
  const { questionId, answers } = req.body;

  if (!questionId || !answers) {
    return reply.code(400).send({ error: 'Missing questionId or answers' });
  }

  try {
    answerQuestion(questionId, answers); // Don't await - it's fire and forget
    return { success: true };
  } catch (error) {
    console.error('[ANSWER ERROR]', error);
    return reply.code(500).send({ error: error.message });
  }
};