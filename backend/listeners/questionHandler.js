// listeners/questionHandler.js
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';

export const handleQuestionAsked = (properties) => {
  const questionId = properties.id || properties.callId;
  const questions = properties.questions || [];

  console.log(`[QUESTION ASKED]: ${questionId}`);

  state.pendingQuestions.set(questionId, {
    id: questionId,
    questions,
    sessionId: state.session?.id,
    timestamp: Date.now(),
  });

  sendSSE('agent_question', {
    id: questionId,
    questions: questions.map((q) => ({
      question: q.question,
      options: q.options || [],
      multiple: q.multiple || false,
      header: q.header || '',
    })),
  });
};

export const answerQuestion = async (questionId, answers) => {
  const pending = state.pendingQuestions.get(questionId);
  if (!pending) {
    throw new Error(`No pending question with id: ${questionId}`);
  }

  if (!state.client || !state.session?.id) {
    throw new Error('Session not initialized');
  }

  console.log(`[QUESTION ANSWER]: ${questionId} -> ${JSON.stringify(answers)}`);

  // Try using the permissions endpoint to respond to question
  try {
    await state.client.postSessionByIdPermissionsByPermissionId({
      path: { 
        id: state.session.id, 
        permissionId: questionId 
      },
      body: { 
        allow: true,
        value: answers.join('\n')
      }
    });
  } catch (err) {
    console.log('[PERMISSIONS ENDPOINT FAILED, trying prompt]', err.message);
    // Fallback to prompt
    state.client.session.prompt({
      path: { id: state.session.id },
      body: {
        parts: [{ type: 'text', text: answers.join('\n') }],
      },
    }).catch(e => console.error('[ANSWER PROMPT ERROR]', e));
  }

  state.pendingQuestions.delete(questionId);
  return true;
};