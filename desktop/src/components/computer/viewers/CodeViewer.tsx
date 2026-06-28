import { memo, useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { oneDark } from '@codemirror/theme-one-dark';
import { loadLanguage, type LanguageName } from '@uiw/codemirror-extensions-langs';
import { useTheme } from '../../../context/ThemeContext';

interface CodeViewerProps {
  content: string;
  language?: string;
  isEditing?: boolean;
  onChange?: (value: string) => void;
}

const MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

// Above this size we skip language tokenizing: CodeMirror still virtualizes the
// rendering (only visible lines are in the DOM), but parsing a multi-MB or
// minified file for highlighting can block the main thread. Plain text stays
// instant. ~1MB covers virtually every real source file with highlighting on.
const HIGHLIGHT_MAX = 1_000_000;

// Map our Prism-style language names (from getLanguageFromFilename) to the names
// the CodeMirror langs bundle understands.
const LANG_ALIAS: Record<string, LanguageName> = {
  python: 'python',
  javascript: 'js',
  jsx: 'jsx',
  typescript: 'ts',
  tsx: 'tsx',
  rust: 'rs',
  go: 'go',
  c: 'c',
  cpp: 'cpp',
  java: 'java',
  html: 'html',
  css: 'css',
  json: 'json',
  markdown: 'markdown',
  sql: 'sql',
  bash: 'sh',
  yaml: 'yaml',
};

const CodeViewer = ({ content, language = 'text', isEditing = false, onChange }: CodeViewerProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  // Transparent background + monospace + comfortable padding so CodeMirror sits
  // flush in the panel and matches the surrounding chrome.
  const baseTheme = useMemo(
    () =>
      EditorView.theme({
        '&': { height: '100%', backgroundColor: 'transparent', fontSize: '14px' },
        '&.cm-focused': { outline: 'none' },
        '.cm-scroller': { fontFamily: MONO, lineHeight: '1.5', padding: '12px 0', overflow: 'auto' },
        '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
        '.cm-content': { caretColor: isDark ? '#abb2bf' : '#383a42' },
      }),
    [isDark],
  );

  const extensions = useMemo(() => {
    // Wrap long lines so code stays readable without horizontal scrolling.
    const exts = [baseTheme, EditorView.lineWrapping];
    if (content.length <= HIGHLIGHT_MAX) {
      const lang = LANG_ALIAS[language];
      const support = lang ? loadLanguage(lang) : null;
      if (support) exts.push(support);
    }
    return exts;
  }, [baseTheme, language, content.length]);

  return (
    <div className="absolute inset-0 w-full h-full overflow-hidden">
      <CodeMirror
        value={content}
        height="100%"
        style={{ height: '100%' }}
        theme={isDark ? oneDark : 'light'}
        extensions={extensions}
        editable={isEditing}
        readOnly={!isEditing}
        onChange={(value) => onChange?.(value)}
        basicSetup={{
          lineNumbers: true,
          foldGutter: false,
          highlightActiveLine: isEditing,
          highlightActiveLineGutter: isEditing,
          autocompletion: isEditing,
        }}
      />
    </div>
  );
};

export default memo(CodeViewer);
