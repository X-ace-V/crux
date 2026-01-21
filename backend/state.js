// state.js
export const state = {
  client: null,
  session: null,
  sseResponse: null,
  serverProcess: null,
  pendingQuestions: new Map(), // questionId -> question data
  messageParts: new Map(), // partId -> latest content (for dedup)
};

export const resetState = () => {
  state.client = null;
  state.session = null;
  state.pendingQuestions.clear();
  state.messageParts.clear();
};