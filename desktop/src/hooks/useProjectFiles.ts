import { useState, useEffect, useCallback, useRef } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { fetchProjectFiles, fetchFileContent } from '../api/workspaceApi';
import type { FileEntry } from '../types/chat';
import type { FileSystemNode, FileType } from '../types/chat';

const determineFileType = (filename: string): FileType => {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp', 'bmp', 'ico'].includes(ext)) return 'image';
  if (['pdf'].includes(ext)) return 'pdf';
  if (['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt'].includes(ext)) return 'office';
  if (['md'].includes(ext)) return 'code';
  if (['py', 'js', 'jsx', 'ts', 'tsx', 'json', 'html', 'css', 'sql', 'sh', 'yaml', 'yml', 'toml', 'xml', 'env', 'lock', 'cfg', 'ini', 'rs', 'go', 'c', 'cpp', 'h', 'java', 'rb', 'php', 'swift', 'kt', 'dart', 'lua', 'r', 'scss', 'less', 'vue', 'svelte'].includes(ext)) return 'code';
  return 'text';
};

export const useProjectFiles = () => {
  const { sessionId, fileDiffs, isAgentWorking } = useWorkspace();

  const [files, setFiles] = useState<FileEntry[]>([]);
  const [activeFile, setActiveFile] = useState<FileSystemNode | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [truncated, setTruncated] = useState(false);

  const prevSessionIdRef = useRef<string | null>(null);
  const prevAgentWorkingRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevDiffsLengthRef = useRef(0);
  // Stop polling when backend returns 404 (session was cleaned up / doesn't exist)
  const sessionGoneRef = useRef(false);

  const refreshFiles = useCallback(async (): Promise<number> => {
    if (!sessionId || sessionGoneRef.current) return 0;
    setIsLoading(true);
    try {
      const result = await fetchProjectFiles(sessionId);
      setFiles(result.files);
      setTruncated(result.truncated);
      return result.files.length;
    } catch (err: any) {
      // If 404, the backend session is gone — stop all further polling
      if (err?.response?.status === 404) {
        console.warn('[useProjectFiles] Session gone (404), stopping file polling for:', sessionId);
        sessionGoneRef.current = true;
        setFiles([]);
      } else {
        console.error('[useProjectFiles] Failed to fetch files:', err);
      }
      return 0;
    } finally {
      setIsLoading(false);
    }
  }, [sessionId]);

  const loadFileContent = useCallback(async (filePath: string) => {
    if (!sessionId) return;
    const fileName = filePath.split('/').pop() || filePath;
    const earlyType = determineFileType(fileName);

    // Office files have no in-app viewer — skip the content fetch (they can
    // exceed the 5MB backend cap and we only need the path for native open).
    if (earlyType === 'office') {
      setActiveFile({
        id: `file-${filePath}`,
        name: fileName,
        type: 'file',
        fileType: 'office',
        content: '',
      });
      return;
    }

    setIsLoadingFile(true);
    try {
      const result = await fetchFileContent(sessionId, filePath);
      const fileType = determineFileType(fileName);

      let content = result.content;
      // For binary files (images, PDFs), construct a data URL from base64
      if (result.encoding === 'base64' && result.mimeType) {
        content = `data:${result.mimeType};base64,${result.content}`;
      }

      const fileNode: FileSystemNode = {
        id: `file-${filePath}`,
        name: fileName,
        type: 'file',
        fileType,
        content,
      };
      setActiveFile(fileNode);
    } catch (err) {
      console.error('[useProjectFiles] Failed to load file:', err);
      setActiveFile({
        id: 'error',
        name: fileName,
        type: 'file',
        fileType: 'text',
        content: `Error loading file: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
    } finally {
      setIsLoadingFile(false);
    }
  }, [sessionId]);

  // Initial load + session switch
  useEffect(() => {
    if (sessionId && sessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = sessionId;
      sessionGoneRef.current = false; // Reset for new session
      setActiveFile(null);
      setFiles([]);
      setTruncated(false);
      refreshFiles().then((count) => {
        if (count > 0) {
          window.dispatchEvent(new CustomEvent('session-files-loaded'));
        }
      });
    }
  }, [sessionId, refreshFiles]);

  // SSE-triggered refresh: debounce 500ms when new fileDiffs arrive
  useEffect(() => {
    if (fileDiffs.length > prevDiffsLengthRef.current) {
      prevDiffsLengthRef.current = fileDiffs.length;

      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        refreshFiles();
      }, 500);
    }

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [fileDiffs, refreshFiles]);

  // Agent-done refresh: when isAgentWorking transitions true→false
  useEffect(() => {
    // Agent activity proves the session exists. Cloud sessions 404 briefly right
    // after the relay (the remote session is created a moment after the prompt
    // is sent); without clearing this latch, that transient 404 would
    // permanently stop file polling and the Computer panel would stay empty for
    // the whole session even after files are created.
    if (isAgentWorking) {
      sessionGoneRef.current = false;
    }
    if (prevAgentWorkingRef.current && !isAgentWorking) {
      sessionGoneRef.current = false;
      refreshFiles();
    }
    prevAgentWorkingRef.current = isAgentWorking;
  }, [isAgentWorking, refreshFiles]);

  // Folder-connect retry: backoff-fetch when WorkspaceContext.connectFolder
  // signals a new folder session. Covers the case where the first /files
  // call lands before the in-memory session is fully registered (or any
  // other brief enumeration delay). Cancels remaining retries as soon as
  // files arrive.
  useEffect(() => {
    const activeTimers = new Set<ReturnType<typeof setTimeout>>();

    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail?.sessionId || detail.sessionId !== sessionId) return;

      const delays = [400, 1500, 3500];
      for (const ms of delays) {
        const t = setTimeout(async () => {
          activeTimers.delete(t);
          const count = await refreshFiles();
          if (count > 0) {
            for (const pending of activeTimers) clearTimeout(pending);
            activeTimers.clear();
          }
        }, ms);
        activeTimers.add(t);
      }
    };

    window.addEventListener('workspace-folder-connected', handler);
    return () => {
      window.removeEventListener('workspace-folder-connected', handler);
      for (const t of activeTimers) clearTimeout(t);
    };
  }, [sessionId, refreshFiles]);

  return {
    files,
    activeFile,
    isLoading,
    isLoadingFile,
    truncated,
    refreshFiles,
    loadFileContent,
    setActiveFile,
  };
};
