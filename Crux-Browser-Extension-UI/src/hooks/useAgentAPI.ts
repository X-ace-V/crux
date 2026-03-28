import { fetchJSON, uploadFile } from '../lib/api';
import type { Engine, SessionInfo, ActBody, AgentMessage } from '../types/api';

interface UploadResult {
  success: boolean;
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  path: string;
  size: number;
  isImage: boolean;
}

export function useAgentAPI() {
  return {
    uploadImage: (file: File) =>
      uploadFile<UploadResult>('/api/upload/image', file),

    getEngines: () =>
      fetchJSON<{ engines: Engine[] }>('GET', '/agent/engines'),

    createSession: (projectId: string, engineName?: string) =>
      fetchJSON<{ session: SessionInfo }>('POST', `/agent/projects/${projectId}/sessions`, {
        name: 'Browser Session',
        engineName: engineName || 'claude',
      }),

    deleteSession: (sessionId: string) =>
      fetchJSON<{ success: boolean }>('DELETE', `/agent/sessions/${sessionId}`),

    resetSession: (sessionId: string) =>
      fetchJSON<{ session: SessionInfo; deletedMessages: number }>(
        'POST', `/agent/sessions/${sessionId}/reset`,
      ),

    getHistory: (sessionId: string, limit = 100) =>
      fetchJSON<{ messages: AgentMessage[] }>(
        'GET', `/agent/sessions/${sessionId}/history?limit=${limit}`,
      ),

    sendMessage: (sessionId: string, body: ActBody) =>
      fetchJSON<{ requestId: string }>('POST', `/agent/chat/${sessionId}/act`, body),

    cancelRequest: (sessionId: string, requestId: string) =>
      fetchJSON<{ success: boolean }>(
        'DELETE', `/agent/chat/${sessionId}/cancel/${requestId}`,
      ),
  };
}
