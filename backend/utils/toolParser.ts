// utils/toolParser.ts

export type ToolStatus = 'pending' | 'running' | 'completed' | 'error' | string;
export type DisplayType = 'terminal' | 'file' | 'diff' | 'patch' | 'list' | 'search' | 'web' | 'todo' | 'raw' | 'default';

export interface ParsedTool {
  tool: string;
  status: ToolStatus;
  displayType: DisplayType;
  data: Record<string, any>;
}

export const parseToolData = (
  toolName: string,
  input: any,
  output: any,
  status: ToolStatus,
  metadata: any
): ParsedTool => {
  const parsed: ParsedTool = {
    tool: toolName,
    status,
    displayType: 'default',
    data: {},
  };

  switch (toolName) {
    case 'bash':
      parsed.displayType = 'terminal';
      parsed.data = {
        command: input?.command || input?.cmd || '',
        cwd: input?.cwd || '',
        stdout: output?.stdout || output?.output || (typeof output === 'string' ? output : ''),
        stderr: output?.stderr || '',
        exitCode: output?.exitCode ?? output?.code ?? null,
      };
      break;

    case 'read':
      parsed.displayType = 'file';
      parsed.data = {
        filePath: input?.path || input?.filePath || '',
        startLine: input?.startLine || null,
        endLine: input?.endLine || null,
        content: output?.content || (typeof output === 'string' ? output : ''),
      };
      break;

    case 'write':
      parsed.displayType = 'file';
      parsed.data = {
        filePath: input?.path || input?.filePath || '',
        content: input?.content || '',
        operation: 'created',
      };
      break;

    case 'edit':
      parsed.displayType = 'diff';
      parsed.data = {
        filePath: input?.filePath || input?.path || '',
        oldString: input?.oldString || input?.oldText || input?.old || '',
        newString: input?.newString || input?.newText || input?.new || '',
        diff: metadata?.diff || '',
        filediff: metadata?.filediff || null,
        additions: metadata?.filediff?.additions || 0,
        deletions: metadata?.filediff?.deletions || 0,
      };
      break;

    case 'patch':
      parsed.displayType = 'diff';
      parsed.data = {
        filePath: input?.path || input?.filePath || '',
        patch: input?.patch || input?.diff || '',
      };
      break;

    case 'glob':
      parsed.displayType = 'list';
      parsed.data = {
        pattern: input?.pattern || '',
        matches: Array.isArray(output) ? output : (output?.files || output?.matches || []),
      };
      break;

    case 'grep':
      parsed.displayType = 'search';
      parsed.data = {
        pattern: input?.pattern || '',
        path: input?.path || '',
        matches: Array.isArray(output) ? output : (output?.matches || []),
      };
      break;

    case 'list':
      parsed.displayType = 'list';
      parsed.data = {
        path: input?.path || '',
        entries: Array.isArray(output) ? output : (output?.entries || output?.files || []),
      };
      break;

    case 'webfetch':
      parsed.displayType = 'web';
      parsed.data = {
        url: input?.url || '',
        content: output?.content || output?.body || (typeof output === 'string' ? output : ''),
        status: output?.status || null,
      };
      break;

    case 'todowrite':
      parsed.displayType = 'todo';
      parsed.data = {
        todos: input?.todos || input?.items || [],
      };
      break;

    case 'todoread':
      parsed.displayType = 'todo';
      parsed.data = {
        todos: output?.todos || output?.items || (Array.isArray(output) ? output : []),
      };
      break;

    default:
      parsed.displayType = 'raw';
      parsed.data = { input, output };
  }

  return parsed;
};