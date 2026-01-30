const API_URL = 'http://localhost:5000';

/**
 * Upload files to provide context/intelligence to the agent
 */
export const uploadFiles = async (
  planId: string,
  files: File[]
): Promise<{ success: boolean; filenames: string[]; message: string }> => {
  const formData = new FormData();
  formData.append('plan_id', planId);
  
  files.forEach((file) => {
    formData.append('files', file);
  });

  const response = await fetch(`${API_URL}/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(`Upload failed: ${response.statusText}`);
  }

  return response.json();
};

/**
 * Stream chat response via SSE
 * Returns a ReadableStream for processing SSE events
 */
export const streamChat = async (
  planId: string | null,
  message: string,
  chatHistory: Array<{ role: string; content: string }> = []
): Promise<Response> => {
  const body: Record<string, unknown> = {
    message,
    chat_history: chatHistory,
  };

  // Only include plan_id if we have one (existing session)
  if (planId) {
    body.plan_id = planId;
  }

  const response = await fetch(`${API_URL}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`Chat request failed: ${response.statusText}`);
  }

  return response;
};

/**
 * Get all chat sessions for sidebar
 */
export const getSessions = async (): Promise<
  Array<{
    plan_id: string;
    title: string;
    created_at: string;
  }>
> => {
  const response = await fetch(`${API_URL}/sessions`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch sessions: ${response.statusText}`);
  }

  return response.json();
};

/**
 * Delete/suspend a session
 */
export const deleteSession = async (
  planId: string
): Promise<{ success: boolean; message: string }> => {
  const response = await fetch(`${API_URL}/session/${planId}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to delete session: ${response.statusText}`);
  }

  return response.json();
};