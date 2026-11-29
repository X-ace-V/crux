import { useState, useRef, useEffect } from 'react';
import FileIcon from '../common/FileIcon';

interface FileTreeCreateInputProps {
  type: 'file' | 'folder';
  depth: number;
  error: string | null;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

/**
 * VS Code-style inline create row: a temporary tree node with a file/folder icon
 * and an autofocused text field. Enter commits, Esc cancels, blur cancels (unless
 * Enter was already pressed). Renders at the target depth so it sits inside the
 * folder it will be created in (or at the root).
 */
const FileTreeCreateInput = ({ type, depth, error, onSubmit, onCancel }: FileTreeCreateInputProps) => {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // Once Enter fires we've handed off to the parent — don't let the ensuing
  // blur cancel the in-flight create (or, on error, the retry-able input).
  const committedRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const paddingLeft = `${depth * 12 + 18}px`;

  return (
    <div className="mb-1">
      <div className="flex items-center py-1 mx-3" style={{ paddingLeft }}>
        <FileIcon
          name={value || type}
          isFolder={type === 'folder'}
          className="w-4 h-4 mr-2 shrink-0"
        />
        <input
          ref={inputRef}
          value={value}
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
          placeholder={type === 'folder' ? 'Folder name' : 'File name'}
          spellCheck={false}
          autoComplete="off"
          className="flex-1 min-w-0 bg-transparent outline-none text-sm text-light-text-primary dark:text-[#CCCCCC] border border-[#C96442]/70 rounded px-1 py-0.5"
        />
      </div>
      {error && (
        <div className="text-[11px] text-red-500 mx-3 pb-1" style={{ paddingLeft }}>
          {error}
        </div>
      )}
    </div>
  );
};

export default FileTreeCreateInput;
