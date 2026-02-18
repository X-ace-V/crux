// utils/fileContentParser.ts

export interface ParsedFileContent {
  content: string;      // Clean file content (no line numbers, no tags)
  totalLines: number;   // Total line count
}

/**
 * Parse raw file content from backend Read tool
 * Strips <file> tags, line number prefixes, and footer
 *
 * Input format:
 * <file>
 * 00001| line content
 * 00002| line content
 * ...
 * (End of file - total N lines)
 * </file>
 *
 * Output: Clean file content without tags, line numbers, or footer
 */
export function parseFileContent(rawContent: string): ParsedFileContent {
  if (!rawContent || rawContent.trim() === '') {
    return { content: '', totalLines: 0 };
  }

  let content = rawContent;

  // Remove <file> and </file> tags
  content = content.replace(/^<file>\n?/i, '');
  content = content.replace(/\n?<\/file>$/i, '');

  // Remove footer like "(End of file - total 211 lines)"
  content = content.replace(/\n?\(End of file - total \d+ lines?\)\n?$/i, '');

  // Remove line number prefixes: "00001| " → ""
  // Each line starts with 5 digits, a pipe, and optionally a space
  const lines = content.split('\n');
  const cleanedLines = lines.map(line => line.replace(/^\d{5}\| ?/, ''));

  const cleanContent = cleanedLines.join('\n').trim();

  return {
    content: cleanContent,
    totalLines: cleanedLines.length,
  };
}

/**
 * Get programming language from file path for syntax highlighting
 */
export function getLanguageFromPath(filePath: string): string {
  if (!filePath) return 'text';

  const ext = filePath.split('.').pop()?.toLowerCase() || '';

  const languageMap: Record<string, string> = {
    // Web
    'html': 'html',
    'htm': 'html',
    'css': 'css',
    'scss': 'scss',
    'sass': 'sass',
    'less': 'less',
    // JavaScript/TypeScript
    'js': 'javascript',
    'jsx': 'jsx',
    'ts': 'typescript',
    'tsx': 'tsx',
    'mjs': 'javascript',
    'cjs': 'javascript',
    // Data
    'json': 'json',
    'xml': 'xml',
    'yaml': 'yaml',
    'yml': 'yaml',
    'toml': 'toml',
    // Programming languages
    'py': 'python',
    'rb': 'ruby',
    'go': 'go',
    'rs': 'rust',
    'java': 'java',
    'kt': 'kotlin',
    'swift': 'swift',
    'c': 'c',
    'cpp': 'cpp',
    'h': 'c',
    'hpp': 'cpp',
    'cs': 'csharp',
    'php': 'php',
    // Shell
    'sh': 'bash',
    'bash': 'bash',
    'zsh': 'bash',
    'ps1': 'powershell',
    // Config/Docs
    'md': 'markdown',
    'mdx': 'markdown',
    'sql': 'sql',
    'graphql': 'graphql',
    'gql': 'graphql',
    'dockerfile': 'dockerfile',
    'env': 'bash',
    'gitignore': 'bash',
    'txt': 'text',
  };

  return languageMap[ext] || 'text';
}
