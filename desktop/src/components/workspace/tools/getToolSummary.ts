/**
 * Utility functions for extracting displayable summaries, inputs, and outputs
 * from raw tool events. Powers the ToolCard collapsed/expanded views.
 */

import type { ToolEvent } from '../../../types/workspace';

/**
 * Strip sandbox/absolute prefixes from file paths so the UI shows clean relative paths.
 * e.g. "C:\Users\ASUS\AppData\Local\Crux\sandboxes\f38b64ef-...\index.html" → "index.html"
 */
export const cleanPath = (filePath: string): string => {
  if (!filePath) return filePath;

  // Strip file:/// protocol prefix before matching
  const normalized = filePath.replace(/^file:\/\/\//, '/');

  // Match sandbox path pattern: ...sandboxes/<uuid>/rest
  const sandboxMatch = normalized.match(/[/\\]sandboxes[/\\][a-f0-9-]+[/\\](.+)$/i);
  if (sandboxMatch) return sandboxMatch[1].replace(/\\/g, '/');

  // Strip other sensitive absolute paths (home dirs, AppData, Library, etc.)
  const userDirMatch = normalized.match(/[/\\](?:Users|home)[/\\][^/\\]+[/\\](.+)$/i);
  if (userDirMatch) return userDirMatch[1].replace(/\\/g, '/');

  // Fallback: just show the filename if it's a long absolute path
  if (normalized.length > 60 && (normalized.includes('\\') || normalized.includes('/'))) {
    const parts = normalized.replace(/\\/g, '/').split('/');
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

  // Try explicit input object first — keys are ordered by display priority
  if (d.input && typeof d.input === 'object') {
    const inp = d.input as Record<string, any>;
    for (const key of ['url', 'command', 'filePath', 'path', 'query', 'pattern', 'ref', 'value', 'selector', 'name']) {
      if (inp[key] && typeof inp[key] === 'string') {
        return (key === 'filePath' || key === 'path' || key === 'url') ? cleanPath(inp[key]) : inp[key];
      }
    }
  }

  // Fallback to display-type–specific fields
  if (event.displayType === 'terminal') return d.command || '';
  if (event.displayType === 'file') return cleanPath(d.filePath) || d.url || '';
  if (event.displayType === 'web') return cleanPath(d.url) || cleanPath(d.filePath) || '';
  if (event.displayType === 'list') return d.pattern || cleanPath(d.path) || '';
  if (event.displayType === 'search') return d.pattern || '';
  if (event.displayType === 'diff') return cleanPath(d.filePath) || '';
  if (event.displayType === 'todo') {
    const count = d.todos?.length || 0;
    return count > 0 ? `${count} task${count !== 1 ? 's' : ''}` : '';
  }

  // Last resort: scan common keys on the raw data object
  for (const key of ['url', 'filePath', 'path', 'command', 'query', 'pattern', 'name', 'message', 'ref', 'value', 'selector']) {
    if (d[key] && typeof d[key] === 'string' && d[key].length < 200) {
      return (key === 'filePath' || key === 'path' || key === 'url') ? cleanPath(d[key]) : d[key];
    }
  }

  return '';
};

/** Extract input data for the ToolCard expanded view, sanitizing any file paths. */
const PATH_KEYS = new Set(['filePath', 'path', 'url']);

export const getToolInput = (event: ToolEvent): Record<string, any> => {
  const d = event.data;

  // Prefer explicit input field; sanitize path-like values either way
  if (d.input && typeof d.input === 'object') {
    const sanitized: Record<string, any> = {};
    for (const [key, val] of Object.entries(d.input as Record<string, any>)) {
      sanitized[key] = PATH_KEYS.has(key) && typeof val === 'string' ? cleanPath(val) : val;
    }
    return sanitized;
  }

  // Build from known input-like keys
  const result: Record<string, any> = {};
  for (const key of ['command', 'filePath', 'path', 'url', 'pattern', 'query', 'ref', 'tabId', 'selector', 'value', 'storeBase64']) {
    if (d[key] !== undefined) {
      result[key] = PATH_KEYS.has(key) && typeof d[key] === 'string'
        ? cleanPath(d[key])
        : d[key];
    }
  }
  return result;
};

/** Extract output data for the ToolCard expanded view. */
export const getToolOutput = (event: ToolEvent): Record<string, any> => {
  const d = event.data;

  // Prefer the structured output field when available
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
  // 'content' is intentionally excluded — it's often full-page HTML that overwhelms the card
  return result;
};
