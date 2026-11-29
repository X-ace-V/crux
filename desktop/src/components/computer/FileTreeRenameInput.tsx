import { useState, useRef, useEffect } from 'react';

interface FileTreeRenameInputProps {
  initialValue: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

/**
 * Inline rename field that replaces a tree row's name. Autofocuses and selects
 * the basename (the part before the last dot) like VS Code. Enter commits, Esc
 * cancels, blur cancels (unless Enter already fired). Clicks don't bubble to the
 * row so renaming doesn't also open/toggle the node.
 */
const FileTreeRenameInput = ({ initialValue, onSubmit, onCancel }: FileTreeRenameInputProps) => {
  const [value, setValue] = useState(initialValue);
  const ref = useRef<HTMLInputElement>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const dot = initialValue.lastIndexOf('.');
    if (dot > 0) el.setSelectionRange(0, dot);
    else el.select();
  }, [initialValue]);

  return (
    <input
      ref={ref}
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          committedRef.current = true;
          onSubmit(value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
      onBlur={() => {
        if (!committedRef.current) onCancel();
      }}
      spellCheck={false}
      autoComplete="off"
      className="flex-1 min-w-0 bg-transparent outline-none text-sm text-light-text-primary dark:text-[#CCCCCC] border border-[#C96442]/70 rounded px-1 py-0.5"
    />
  );
};

export default FileTreeRenameInput;
