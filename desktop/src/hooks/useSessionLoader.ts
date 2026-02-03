import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import type { Message, Attachment } from '../types/chat';
import { parseWebSearchSession, parseChatSession } from '../utils/sessionParser';
import { handleWebSearchMessage } from '../handlers/webSearchHandler';
import { handleAgentModeMessage } from '../handlers/agentModeHandler';
import { handleChatMessage } from '../handlers/chatHandler';

const WEBSEARCH_API_URL = 'http://localhost:5000/api';
const CHAT_API_URL = 'http://localhost:5000';

export const useSessionLoader = (disabled: boolean = false) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const { sessionId: urlSessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  // Session ID ref
  const sessionIdRef = useRef<string | null>(urlSessionId || null);
  
  // Track if we just created this session
  const justCreatedSessionRef = useRef(false);

  // Client ID for agent mode
  const clientIdRef = useRef(`client-${Math.random().toString(36).substring(2, 9)}`);

  // Sync ref when URL changes
  useEffect(() => {
    sessionIdRef.current = urlSessionId || null;
  }, [urlSessionId]);

  // Load history when navigating to existing session
  useEffect(() => {
    // Don't run in cowork mode
    if (disabled) return;

    if (urlSessionId) {
      if (justCreatedSessionRef.current) {
        justCreatedSessionRef.current = false;
        return;
      }
      loadSessionHistory(urlSessionId);
    } else {
      setMessages([]);
      justCreatedSessionRef.current = false;
    }
  }, [urlSessionId, disabled]);

  /**
   * Load session history from backend
   */
  const loadSessionHistory = async (sessionId: string) => {
    try {
      setIsLoading(true);

      // Try web search endpoint first
      let response = await fetch(`${WEBSEARCH_API_URL}/session/${sessionId}`);
      let isWebSearch = true;

      // If not found, try chat endpoint
      if (!response.ok) {
        response = await fetch(`${CHAT_API_URL}/session/${sessionId}`);
        isWebSearch = false;
      }

      if (!response.ok) {
        console.error('Failed to load session:', response.status);
        return;
      }

      const data = await response.json();
      const parsedMessages = isWebSearch 
        ? parseWebSearchSession(data) 
        : parseChatSession(data);
      
      setMessages(parsedMessages);
    } catch (error) {
      console.error('Error loading session history:', error);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Send a message
   */
  const sendMessage = async (
    text: string,
    mode?: string,
    attachments: Attachment[] = []
  ) => {
    if (disabled) {
      console.warn('[useSessionLoader] sendMessage called while disabled');
      return;
    }
    
    const newUserMsg: Message = {
      role: 'user',
      content: text,
      attachments
    };

    setMessages(prev => [...prev, newUserMsg]);
    setIsLoading(true);

    const callbacks = {
      onUpdateMessages: setMessages,
      onSetLoading: setIsLoading,
      onSessionInit: (newSessionId: string) => {
        sessionIdRef.current = newSessionId;
        justCreatedSessionRef.current = true;
        navigate(`/c/${newSessionId}`, { replace: true });
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('new-chat-created'));
        }, 2000);
      }
    };

    if (mode === 'agent') {
      await handleAgentModeMessage(text, clientIdRef.current, callbacks);
    } else if (mode === 'instant' || mode === 'deep' || mode === 'finance' || mode === 'academic') {
      await handleWebSearchMessage(text, mode, sessionIdRef.current || '', callbacks);
    } else {
      await handleChatMessage(text, sessionIdRef.current, attachments, callbacks);
    }
  };

  return {
    messages,
    isLoading,
    sendMessage
  };
};