import type { ToolEvent } from '../../../types/cowork';

/**
 * Strip sandbox/absolute prefix from file paths, showing only the relative portion.
 * e.g. "C:\Users\ASUS\AppData\Local\Crux\sandboxes\f38b64ef-...\index.html" → "index.html"
 */
const cleanPath = (filePath: string): string => {
  if (!filePath) return filePath;
  // Match sandbox path pattern: ...sandboxes/<uuid>/rest
  const sandboxMatch = filePath.match(/[/\\]sandboxes[/\\][a-f0-9-]+[/\\](.+)$/i);
  if (sandboxMatch) return sandboxMatch[1].replace(/\\/g, '/');
  // Fallback: just show the filename if it's a long absolute path
  if (filePath.length > 60 && (filePath.includes('\\') || filePath.includes('/'))) {
    const parts = filePath.replace(/\\/g, '/').split('/');
    return parts[parts.length - 1];
  }
  return filePath;
};

/**
 * Extract the most useful one-line summary from a tool event.
 * Used by the unified ToolCard collapsed view.
 */
export const getToolSummary = (event: ToolEvent): string => {
  const d = event.data;

  // If there's an explicit input object, pull the best key from it
  if (d.input && typeof d.input === 'object') {
    const inp = d.input as Record<string, any>;
    for (const key of ['url', 'command', 'filePath', 'path', 'query', 'pattern', 'ref', 'value', 'selector', 'name']) {
      if (inp[key] && typeof inp[key] === 'string') {
        return (key === 'filePath' || key === 'path') ? cleanPath(inp[key]) : inp[key];
      }
    }
  }

  // Terminal / bash
  if (event.displayType === 'terminal') return d.command || '';
  if (event.displayType === 'file') return cleanPath(d.filePath) || d.url || '';
  if (event.displayType === 'web') return d.url || cleanPath(d.filePath) || '';
  if (event.displayType === 'list') return d.pattern || cleanPath(d.path) || '';
  if (event.displayType === 'search') return d.pattern || '';
  if (event.displayType === 'diff') return cleanPath(d.filePath) || '';
  if (event.displayType === 'todo') {
    const count = d.todos?.length || 0;
    return count > 0 ? `${count} task${count !== 1 ? 's' : ''}` : '';
  }

  // Generic fallback
  for (const key of ['url', 'filePath', 'path', 'command', 'query', 'pattern', 'name', 'message', 'ref', 'value', 'selector']) {
    if (d[key] && typeof d[key] === 'string' && d[key].length < 200) {
      return (key === 'filePath' || key === 'path') ? cleanPath(d[key]) : d[key];
    }
  }

  return '';
};

/**
 * Extract input data for the expanded view.
 */
export const getToolInput = (event: ToolEvent): Record<string, any> => {
  const d = event.data;

  // Prefer explicit input field
  if (d.input && typeof d.input === 'object') return d.input;

  // Build from known input-like keys
  const result: Record<string, any> = {};
  for (const key of ['command', 'filePath', 'path', 'url', 'pattern', 'query', 'ref', 'tabId', 'selector', 'value', 'storeBase64']) {
    if (d[key] !== undefined) {
      result[key] = (key === 'filePath' || key === 'path') && typeof d[key] === 'string'
        ? cleanPath(d[key])
        : d[key];
    }
  }
  return result;
};

/**
 * Extract output data for the expanded view.
 */
export const getToolOutput = (event: ToolEvent): Record<string, any> => {
  const d = event.data;

  // Prefer explicit output field
  if (d.output !== undefined) {
    if (typeof d.output === 'string') {
      try { return JSON.parse(d.output); } catch { return { result: d.output }; }
    }
    return d.output;
  }

  // Build from known output-like keys
  const result: Record<string, any> = {};
  for (const key of ['stdout', 'stderr', 'result', 'matches', 'entries', 'diff', 'todos', 'message', 'success']) {
    if (d[key] !== undefined) result[key] = d[key];
  }
  // Skip 'content' for output — it's often the full page HTML/text, too noisy
  return result;
};
