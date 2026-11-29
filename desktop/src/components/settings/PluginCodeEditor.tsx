/**
 * Code editor for the "Paste code" plugin source: line numbers, TS/TSX syntax
 * highlighting, and theme-aware colors. Thin wrapper over CodeMirror, matching
 * the setup in components/computer/viewers/CodeViewer.tsx.
 */

import { memo, useMemo } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView, placeholder as cmPlaceholder } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";
import { loadLanguage } from "@uiw/codemirror-extensions-langs";
import { useTheme } from "../../context/ThemeContext";

const MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

interface PluginCodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

const PluginCodeEditor = ({ value, onChange, placeholder }: PluginCodeEditorProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const baseTheme = useMemo(
    () =>
      EditorView.theme({
        "&": { height: "100%", backgroundColor: "transparent", fontSize: "13px" },
        "&.cm-focused": { outline: "none" },
        ".cm-scroller": { fontFamily: MONO, lineHeight: "1.6", padding: "8px 0", overflow: "auto" },
        ".cm-gutters": { backgroundColor: "transparent", border: "none" },
      }),
    [],
  );

  const extensions = useMemo(() => {
    const exts = [baseTheme, EditorView.lineWrapping];
    const support = loadLanguage("tsx");
    if (support) exts.push(support);
    if (placeholder) exts.push(cmPlaceholder(placeholder));
    return exts;
  }, [baseTheme, placeholder]);

  return (
    <div className="relative h-64 w-full rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke overflow-hidden bg-white dark:bg-[#2a2a2a]">
      <div className="absolute inset-0">
        <CodeMirror
          value={value}
          height="100%"
          style={{ height: "100%" }}
          theme={isDark ? oneDark : "light"}
          extensions={extensions}
          onChange={onChange}
          basicSetup={{
            lineNumbers: true,
            foldGutter: false,
            highlightActiveLine: true,
            highlightActiveLineGutter: true,
            autocompletion: false,
          }}
        />
      </div>
    </div>
  );
};

export default memo(PluginCodeEditor);
