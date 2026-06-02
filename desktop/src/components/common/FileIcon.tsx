import { memo } from 'react';
import { getFileIconUrl, getFolderIconUrl } from '../../utils/fileIconResolver';

interface FileIconProps {
  /** File or folder name — extension/special-name drives the icon. */
  name: string;
  /** Folders render a folder glyph (with open/closed state) instead of a file glyph. */
  isFolder?: boolean;
  /** For folders: show the open variant when the tree node is expanded. */
  expanded?: boolean;
  /** Sizing/spacing classes for the icon box (default: w-4 h-4). */
  className?: string;
}

/**
 * VSCode-style icon from the Material Icon Theme. Resolves a colorful SVG by
 * filename for files (extensions + special names like Dockerfile, package.json)
 * and by folder name for folders (named folders + open/closed states). The SVGs
 * are theme-agnostic, so there are no separate light/dark variants. Shared by
 * the file tree and the viewer tab.
 */
const FileIcon = ({ name, isFolder = false, expanded = false, className = 'w-4 h-4' }: FileIconProps) => {
  const src = isFolder ? getFolderIconUrl(name, expanded) : getFileIconUrl(name);

  return <img src={src} alt="" className={`${className} shrink-0`} />;
};

export default memo(FileIcon);
