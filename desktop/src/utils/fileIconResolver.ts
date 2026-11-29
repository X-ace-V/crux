// fileIconResolver — maps a file/folder name to a Material Icon Theme SVG URL.
//
// Uses the real VSCode "Material Icon Theme" manifest (`material-icon-theme`)
// for the name→icon mapping (extensions, special filenames, named folders,
// open/closed folder states) and resolves each icon id to a bundled asset URL
// via Vite's glob. Only the icons actually rendered are fetched at runtime;
// all 1200+ SVGs are emitted as static assets, not inlined into the JS bundle.

import { generateManifest } from 'material-icon-theme';

const manifest = generateManifest();

// Lowercased lookup tables — the manifest keys are already lowercase, but we
// lowercase inputs too so matching is case-insensitive.
const fileExtensions: Record<string, string> = manifest.fileExtensions ?? {};
const fileNames: Record<string, string> = manifest.fileNames ?? {};
const folderNames: Record<string, string> = manifest.folderNames ?? {};
const folderNamesExpanded: Record<string, string> = manifest.folderNamesExpanded ?? {};

const DEFAULT_FILE = manifest.file ?? 'file';
const DEFAULT_FOLDER = manifest.folder ?? 'folder';
const DEFAULT_FOLDER_OPEN = manifest.folderExpanded ?? 'folder-open';

// name (without extension) → emitted asset URL, e.g. "python" → "/assets/python-x.svg".
// Icons are vendored from `material-icon-theme` into src/assets/file-icons
// (globbing node_modules directly is unsupported by Vite), so we glob the
// project-local copy. To refresh after bumping the dep, re-copy that folder
// from node_modules/material-icon-theme/icons.
const iconUrls: Record<string, string> = {};
const globbed = import.meta.glob('../assets/file-icons/*.svg', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;
for (const [path, url] of Object.entries(globbed)) {
  const iconName = path.slice(path.lastIndexOf('/') + 1, -4); // strip dir + ".svg"
  iconUrls[iconName] = url;
}

const urlFor = (iconName: string): string =>
  iconUrls[iconName] ?? iconUrls[DEFAULT_FILE] ?? '';

/** Resolve a file's icon id following VSCode's match order: exact name → extension. */
const fileIconName = (filename: string): string => {
  const lower = filename.toLowerCase();

  if (fileNames[lower]) return fileNames[lower];

  // Try progressively shorter compound extensions: "component.test.tsx" →
  // "test.tsx" → "tsx". The longest match wins, matching VSCode's behaviour.
  const segments = lower.split('.');
  for (let i = 1; i < segments.length; i++) {
    const ext = segments.slice(i).join('.');
    if (fileExtensions[ext]) return fileExtensions[ext];
  }

  return DEFAULT_FILE;
};

/** Resolve a folder's icon id, honouring named folders and open/closed state. */
const folderIconName = (foldername: string, expanded: boolean): string => {
  const lower = foldername.toLowerCase();
  const named = expanded ? folderNamesExpanded[lower] : folderNames[lower];
  if (named) return named;
  return expanded ? DEFAULT_FOLDER_OPEN : DEFAULT_FOLDER;
};

/** Asset URL for a file's Material icon. */
export const getFileIconUrl = (filename: string): string => urlFor(fileIconName(filename));

/** Asset URL for a folder's Material icon (open or closed). */
export const getFolderIconUrl = (foldername: string, expanded = false): string =>
  urlFor(folderIconName(foldername, expanded));
