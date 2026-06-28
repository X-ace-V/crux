import { useState, useEffect, useCallback, useRef } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { fetchProjectFiles, fetchFileContent, fetchFileBlob } from '../api/workspaceApi';
import type { FileEntry, FileSystemNode, FileType } from '../types/chat';
import type { FileDiff } from '../types/workspace';

// Size caps, mirrored from the backend (routes/files.ts). Local is a localhost
// disk read so it's generous; cloud streams over the device relay so it's
// bounded. Text uses the preview cap; images/PDFs use the larger stream cap.
const MB = 1024 * 1024;
const PREVIEW_CAP = { local: 25 * MB, cloud: 12 * MB };
const STREAM_CAP = { local: 50 * MB, cloud: 24 * MB };

const determineFileType = (filename: string): FileType => {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp', 'bmp', 'ico'].includes(ext)) return 'image';
  if (['pdf'].includes(ext)) return 'pdf';
  if (['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt'].includes(ext)) return 'office';
  if (['md'].includes(ext)) return 'code';
  if (['py', 'js', 'jsx', 'ts', 'tsx', 'json', 'html', 'css', 'sql', 'sh', 'yaml', 'yml', 'toml', 'xml', 'env', 'lock', 'cfg', 'ini', 'rs', 'go', 'c', 'cpp', 'h', 'java', 'rb', 'php', 'swift', 'kt', 'dart', 'lua', 'r', 'scss', 'less', 'vue', 'svelte'].includes(ext)) return 'code';
  return 'text';
};

// Module-scope caches (above the React tree) so the panel is instant when you
// switch chats or close/reopen it, instead of re-walking the workspace every
// time. The tree is kept per session; file contents are keyed by session+path.
const treeCache = new Map<string, { files: FileEntry[]; truncated: boolean }>();
const contentCache = new Map<string, FileSystemNode>();
const contentKey = (sessionId: string, path: string) => `${sessionId}::${path}`;
// Remember which file was open per session so switching chats and coming back
// restores it instead of resetting to "no file selected".
const openFileBySession = new Map<string, string>();

export const useProjectFiles = () => {
  const { sessionId, fileDiffs, isAgentWorking, runtime } = useWorkspace();
  const isCloud = runtime === 'cloud';

  const [files, setFiles] = useState<FileEntry[]>(() => (sessionId ? treeCache.get(sessionId)?.files ?? [] : []));
  const [activeFile, setActiveFile] = useState<FileSystemNode | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [truncated, setTruncated] = useState(() => (sessionId ? treeCache.get(sessionId)?.truncated ?? false : false));

  const prevSessionIdRef = useRef<string | null>(null);
  const prevAgentWorkingRef = useRef(false);
  const prevDiffsLengthRef = useRef(fileDiffs.length);
  // The session the diff baseline above belongs to — guards against replaying
  // one session's diffs as patches onto another after a switch.
  const patchSessionRef = useRef<string | null>(sessionId ?? null);
  // Stop polling when backend returns 404 (session was cleaned up / doesn't exist)
  const sessionGoneRef = useRef(false);
  // Live mirrors so callbacks can read current values without re-subscribing.
  const filesRef = useRef(files);
  filesRef.current = files;
  const fileDiffsRef = useRef(fileDiffs);
  fileDiffsRef.current = fileDiffs;
  // Image/PDF object URLs live only for the current session — base64 in the
  // module content cache would leak across sessions and bloat memory. We cache
  // the built node per path and revoke every URL on session switch / unmount.
  const mediaCacheRef = useRef<Map<string, FileSystemNode>>(new Map());
  const mediaUrlsRef = useRef<string[]>([]);
  const revokeMedia = useCallback(() => {
    for (const url of mediaUrlsRef.current) URL.revokeObjectURL(url);
    mediaUrlsRef.current = [];
    mediaCacheRef.current.clear();
  }, []);

  // Full re-walk of the workspace. The spinner only shows on a true cold load
  // (nothing cached yet) — revalidations are silent so the cached tree stays
  // on screen without a flash.
  const refreshFiles = useCallback(async (): Promise<number> => {
    if (!sessionId || sessionGoneRef.current) return 0;
    if (!treeCache.has(sessionId)) setIsLoading(true);
    try {
      const result = await fetchProjectFiles(sessionId);
      setFiles(result.files);
      setTruncated(result.truncated);
      treeCache.set(sessionId, { files: result.files, truncated: result.truncated });
      return result.files.length;
    } catch (err: any) {
      // If 404, the backend session is gone — stop all further polling
      if (err?.response?.status === 404) {
        console.warn('[useProjectFiles] Session gone (404), stopping file polling for:', sessionId);
        sessionGoneRef.current = true;
        setFiles([]);
        treeCache.delete(sessionId);
      } else {
        console.error('[useProjectFiles] Failed to fetch files:', err);
      }
      return 0;
    } finally {
      setIsLoading(false);
    }
  }, [sessionId]);

  // Apply just-arrived diffs to the cached tree instead of re-walking: add new
  // paths, drop deleted ones (the tree builder derives folders from paths, so a
  // single entry is enough). Also drop any stale cached content for the file.
  const applyDiffPatches = useCallback((diffs: FileDiff[]) => {
    if (!sessionId) return;
    let next = filesRef.current;
    let changed = false;
    for (const d of diffs) {
      if (!d?.path) continue;
      if (d.operation === 'deleted') {
        const filtered = next.filter((f) => f.path !== d.path);
        if (filtered.length !== next.length) { next = filtered; changed = true; }
        if (openFileBySession.get(sessionId) === d.path) openFileBySession.delete(sessionId);
      } else if (!next.some((f) => f.path === d.path)) {
        next = [...next, { path: d.path, size: 0, isDirectory: false }];
        changed = true;
      }
      contentCache.delete(contentKey(sessionId, d.path));
      const media = mediaCacheRef.current.get(d.path);
      if (media?.content) { URL.revokeObjectURL(media.content); mediaCacheRef.current.delete(d.path); }
    }
    if (changed) {
      setFiles(next);
      treeCache.set(sessionId, { files: next, truncated: treeCache.get(sessionId)?.truncated ?? false });
    }
  }, [sessionId]);

  const loadFileContent = useCallback(async (filePath: string) => {
    if (!sessionId) return;
    const fileName = filePath.split('/').pop() || filePath;
    const fileType = determineFileType(fileName);
    const baseNode = { id: `file-${filePath}`, name: fileName, type: 'file' as const, fileType };

    // Office files have no in-app viewer — skip the content fetch (we only need
    // the path for native open).
    if (fileType === 'office') {
      setActiveFile({ ...baseNode, content: '' });
      return;
    }

    const isMedia = fileType === 'image' || fileType === 'pdf';
    const cap = isMedia
      ? (isCloud ? STREAM_CAP.cloud : STREAM_CAP.local)
      : (isCloud ? PREVIEW_CAP.cloud : PREVIEW_CAP.local);

    // Too big to preview: show a graceful panel instead of attempting (and
    // failing) the fetch. The tree already knows the size, so this is instant.
    const size = filesRef.current.find((f) => f.path === filePath)?.size ?? 0;
    if (size > cap) {
      setActiveFile({ ...baseNode, content: '', tooLarge: true, byteSize: size });
      return;
    }

    // Images / PDFs: stream as raw bytes and view via an object URL — no base64
    // bloat, no preview-size cap. Cached per session for instant re-open.
    if (isMedia) {
      const cachedMedia = mediaCacheRef.current.get(filePath);
      if (cachedMedia) { setActiveFile(cachedMedia); return; }
      setIsLoadingFile(true);
      try {
        const blob = await fetchFileBlob(sessionId, filePath);
        const url = URL.createObjectURL(blob);
        mediaUrlsRef.current.push(url);
        const node: FileSystemNode = { ...baseNode, content: url };
        setActiveFile(node);
        mediaCacheRef.current.set(filePath, node);
      } catch (err: any) {
        if (err?.response?.status === 413) {
          setActiveFile({ ...baseNode, content: '', tooLarge: true, byteSize: size });
        } else {
          console.error('[useProjectFiles] Failed to load media:', err);
          setActiveFile({ id: 'error', name: fileName, type: 'file', fileType: 'text', content: `Error loading file: ${err instanceof Error ? err.message : 'Unknown error'}` });
        }
      } finally {
        setIsLoadingFile(false);
      }
      return;
    }

    // Text / code: serve from the content cache for an instant re-open. The
    // entry is dropped whenever a diff touches this path, so it's never stale.
    const cached = contentCache.get(contentKey(sessionId, filePath));
    if (cached) {
      setActiveFile(cached);
      return;
    }

    setIsLoadingFile(true);
    try {
      const result = await fetchFileContent(sessionId, filePath);
      const fileNode: FileSystemNode = { ...baseNode, content: result.content };
      setActiveFile(fileNode);
      contentCache.set(contentKey(sessionId, filePath), fileNode);
    } catch (err: any) {
      if (err?.response?.status === 413) {
        setActiveFile({ ...baseNode, content: '', tooLarge: true, byteSize: size });
      } else {
        console.error('[useProjectFiles] Failed to load file:', err);
        setActiveFile({ id: 'error', name: fileName, type: 'file', fileType: 'text', content: `Error loading file: ${err instanceof Error ? err.message : 'Unknown error'}` });
      }
    } finally {
      setIsLoadingFile(false);
    }
  }, [sessionId, isCloud]);

  // Ref so the session-switch effect can restore a file without depending on
  // loadFileContent's identity.
  const loadFileContentRef = useRef(loadFileContent);
  loadFileContentRef.current = loadFileContent;

  // Marks which session the current activeFile belongs to. Updated only after a
  // switch restores (in the switch effect below), so the open-file save never
  // stamps the outgoing session's file under the incoming session's id.
  const fileSessionRef = useRef<string | null>(sessionId ?? null);

  // Remember the open file for the session it actually belongs to (covers
  // clicks, create, and edit — every path that sets activeFile). Keyed on
  // activeFile only: on the switch frame activeFile is unchanged, so this
  // doesn't run with the stale file; it runs once the restore updates it.
  useEffect(() => {
    if (!fileSessionRef.current) return;
    if (activeFile && activeFile.id.startsWith('file-')) {
      openFileBySession.set(fileSessionRef.current, activeFile.id.slice(5));
    }
  }, [activeFile]);

  // Initial load + session switch: seed the cached tree instantly (no flicker),
  // then revalidate once in the background.
  useEffect(() => {
    if (sessionId && sessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = sessionId;
      fileSessionRef.current = sessionId; // activeFile now belongs to this session
      sessionGoneRef.current = false;
      revokeMedia(); // drop the previous session's image/PDF object URLs
      // Restore the file that was open in this session (instant from cache for
      // text); fall back to the empty state if none.
      const remembered = openFileBySession.get(sessionId);
      if (remembered) loadFileContentRef.current(remembered);
      else setActiveFile(null);
      const cached = treeCache.get(sessionId);
      setFiles(cached?.files ?? []);
      setTruncated(cached?.truncated ?? false);
      refreshFiles().then((count) => {
        if (count > 0) {
          window.dispatchEvent(new CustomEvent('session-files-loaded'));
        }
      });
    }
  }, [sessionId, refreshFiles, revokeMedia]);

  // Release any outstanding object URLs when the panel unmounts.
  useEffect(() => () => revokeMedia(), [revokeMedia]);

  // Live updates: patch the tree from new diffs as the agent works (no re-walk).
  useEffect(() => {
    // After a session switch the switch effect already revalidated the tree, so
    // just re-baseline to this session's diffs rather than replaying them.
    if (patchSessionRef.current !== sessionId) {
      patchSessionRef.current = sessionId ?? null;
      prevDiffsLengthRef.current = fileDiffs.length;
      return;
    }
    if (fileDiffs.length <= prevDiffsLengthRef.current) {
      prevDiffsLengthRef.current = fileDiffs.length; // shrunk (reload/clear) — re-baseline
      return;
    }
    const newDiffs = fileDiffs.slice(prevDiffsLengthRef.current);
    prevDiffsLengthRef.current = fileDiffs.length;
    applyDiffPatches(newDiffs);
  }, [fileDiffs, sessionId, applyDiffPatches]);

  // Agent-done: a single silent full reconcile per turn catches anything the
  // incremental patches missed (e.g. files the agent created without a diff).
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
