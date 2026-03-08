// services/remotionProxy.ts
// Compiles Remotion source code (JSX/TSX) into a playable HTML page using esbuild.
// Supports both single-file and multi-file projects via a virtual filesystem plugin.
// The compiled output runs in an iframe with React 18 + Remotion loaded from esm.sh CDN.

import * as esbuild from 'esbuild';
import path from 'path';

/**
 * esbuild plugin: rewrites react/remotion bare imports to require() calls
 * that our window.require shim resolves from pre-loaded ESM CDN modules.
 */
const cdnExternalsPlugin: esbuild.Plugin = {
  name: 'cdn-externals',
  setup(build) {
    const externals = [
      /^react$/,
      /^react\//,
      /^react-dom/,
      /^remotion$/,
      /^@remotion\//,
    ];
    build.onResolve({ filter: /.*/ }, (args) => {
      for (const pattern of externals) {
        if (pattern.test(args.path)) {
          return { path: args.path, external: true };
        }
      }
      return undefined;
    });
  },
};

/**
 * Resolve a path against the virtual files map, trying common extensions.
 */
function resolveInFileMap(importPath: string, files: Record<string, string>): string | null {
  const normalized = importPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '');

  if (files[normalized] !== undefined) return normalized;

  for (const ext of ['.tsx', '.ts', '.jsx', '.js']) {
    if (files[normalized + ext] !== undefined) return normalized + ext;
  }

  for (const ext of ['.tsx', '.ts', '.jsx', '.js']) {
    const indexPath = normalized + '/index' + ext;
    if (files[indexPath] !== undefined) return indexPath;
  }

  return null;
}

/**
 * Get esbuild loader for a file path.
 */
function getLoader(filePath: string): esbuild.Loader {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.tsx') return 'tsx';
  if (ext === '.ts') return 'ts';
  if (ext === '.jsx') return 'jsx';
  if (ext === '.css') return 'css';
  return 'js';
}

/**
 * Detect the entry point from a files map.
 * Priority: known filenames > files with default export + remotion > first file
 */
function detectEntryPoint(files: Record<string, string>): string | null {
  const keys = Object.keys(files);
  if (keys.length === 0) return null;
  if (keys.length === 1) return keys[0];

  const entryNames = [
    'src/Video.tsx', 'Video.tsx', 'src/index.tsx', 'index.tsx',
    'src/App.tsx', 'App.tsx', 'src/main.tsx', 'main.tsx',
    'src/Video.jsx', 'Video.jsx', 'src/index.jsx', 'index.jsx',
  ];
  for (const name of entryNames) {
    if (files[name] !== undefined) return name;
  }

  for (const [name, content] of Object.entries(files)) {
    if (content.includes('export default') &&
        (content.includes("from 'remotion'") || content.includes('from "remotion"') || content.includes('useCurrentFrame'))) {
      return name;
    }
  }

  for (const [name, content] of Object.entries(files)) {
    if (content.includes('export default')) return name;
  }

  return keys[0];
}

/**
 * esbuild plugin: virtual filesystem that resolves imports against an in-memory files map.
 * Handles entry points and relative imports (./...). Bare specifiers (react, remotion)
 * fall through to cdnExternalsPlugin.
 */
const virtualFsPlugin = (files: Record<string, string>): esbuild.Plugin => ({
  name: 'virtual-fs',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') {
        const found = resolveInFileMap(args.path, files);
        if (found) return { path: found, namespace: 'virtual' };
        return undefined;
      }

      if (args.path.startsWith('.')) {
        const dir = path.posix.dirname(args.importer);
        const joined = path.posix.join(dir, args.path);
        const found = resolveInFileMap(joined, files);
        if (found) return { path: found, namespace: 'virtual' };
        return undefined;
      }

      // Bare specifier — let cdnExternalsPlugin handle
      return undefined;
    });

    build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => {
      const content = files[args.path];
      if (content !== undefined) {
        return { contents: content, loader: getLoader(args.path) };
      }
      return undefined;
    });
  },
});

/**
 * Compile a multi-file Remotion project into an IIFE bundle.
 */
export const compileRemotionFiles = async (
  rawFiles: Record<string, string>,
  entryPoint?: string,
): Promise<string> => {
  // Normalize file keys: strip leading slashes (remotion-mcp-app uses /src/Video.tsx)
  const files: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawFiles)) {
    files[key.replace(/^\/+/, '')] = value;
  }

  const entry = entryPoint || detectEntryPoint(files);
  if (!entry) throw new Error('No entry point found in files');

  const resolved = resolveInFileMap(entry, files);
  if (!resolved) throw new Error(`Entry point "${entry}" not found in files map. Available: ${Object.keys(files).join(', ')}`);

  const result = await esbuild.build({
    entryPoints: [resolved],
    bundle: true,
    format: 'iife',
    globalName: '__REMOTION_BUNDLE__',
    write: false,
    plugins: [virtualFsPlugin(files), cdnExternalsPlugin],
    jsx: 'automatic',
    jsxImportSource: 'react',
    target: 'es2020',
    logLevel: 'silent',
  });

  if (result.errors.length > 0) {
    throw new Error(result.errors.map(e => e.text).join('\n'));
  }

  return result.outputFiles[0].text;
};

/**
 * Build a complete HTML page that:
 * 1. Loads React 18 + Remotion from esm.sh CDN
 * 2. Shims require() for the IIFE bundle
 * 3. Runs the compiled bundle
 * 4. Renders the component with @remotion/player
 *
 * Accepts either a files map (multi-file) or a single source string (single-file).
 */
export interface RemotionMeta {
  durationInFrames?: number;
  fps?: number;
  width?: number;
  height?: number;
}

export const buildPlayerHTML = async (
  filesOrSource: Record<string, string> | string,
  entryPoint?: string,
  meta?: RemotionMeta,
): Promise<string> => {
  const files = typeof filesOrSource === 'string'
    ? { 'Video.tsx': filesOrSource }
    : filesOrSource;

  const bundle = await compileRemotionFiles(files, entryPoint);

  // Scan the compiled IIFE bundle for all require("...") calls to know which
  // extra @remotion/* packages to pre-load (e.g. @remotion/transitions).
  const allRequires = new Set<string>();
  const requireRegex = /require\(["']([^"']+)["']\)/g;
  let reqMatch;
  while ((reqMatch = requireRegex.exec(bundle)) !== null) {
    allRequires.add(reqMatch[1]);
  }

  // Build import map with ?external= for named packages AND trailing-slash
  // prefix entries for sub-paths. This is critical:
  //
  // - ?external=react,react-dom on remotion makes it emit `import 'react'` (bare)
  //   → import map resolves to shared instance ✓
  // - ?external=react,react-dom,remotion on @remotion/* makes them share remotion ✓
  // - Trailing-slash entries (e.g. "remotion/" → "https://esm.sh/remotion@4/")
  //   catch internal sub-path imports like "remotion/no-react" that esm.sh emits ✓
  //
  // Without the trailing-slash entries, the browser fails with
  // "Failed to resolve module specifier 'remotion/no-react'"

  const EXT_REACT = 'external=react,react-dom';
  const EXT_ALL = 'external=react,react-dom,remotion';

  // esm.sh URL builder for @remotion/* packages detected in the bundle
  function esmUrl(pkg: string): string {
    const scoped = pkg.match(/^(@remotion\/[^/]+)(\/.*)?$/);
    if (scoped) return `https://esm.sh/${scoped[1]}@4${scoped[2] || ''}?${EXT_ALL}`;
    return `https://esm.sh/${pkg}`;
  }

  const importMapEntries: Record<string, string> = {
    // React — exact + trailing-slash for sub-paths (jsx-runtime, etc.)
    'react': 'https://esm.sh/react@18.3.1',
    'react/': 'https://esm.sh/react@18.3.1/',
    'react-dom': 'https://esm.sh/react-dom@18.3.1',
    'react-dom/': 'https://esm.sh/react-dom@18.3.1/',
    // Remotion core — exact + trailing-slash for sub-paths (remotion/no-react, etc.)
    'remotion': `https://esm.sh/remotion@4?${EXT_REACT}`,
    'remotion/': 'https://esm.sh/remotion@4/',
    // Remotion player
    '@remotion/player': `https://esm.sh/@remotion/player@4?${EXT_ALL}`,
  };

  // Add specific entries for every @remotion/* package found in the bundle
  for (const pkg of allRequires) {
    if (pkg.startsWith('@remotion/') && !importMapEntries[pkg]) {
      importMapEntries[pkg] = esmUrl(pkg);
      // Also add trailing-slash for the base package to catch sub-path imports
      const baseMatch = pkg.match(/^(@remotion\/[^/]+)/);
      if (baseMatch) {
        const baseSlash = baseMatch[1] + '/';
        if (!importMapEntries[baseSlash]) {
          importMapEntries[baseSlash] = `https://esm.sh/${baseMatch[1]}@4/`;
        }
      }
    }
  }

  // Extra @remotion/* packages to pre-load at runtime (for the require shim)
  const corePackages = new Set([
    'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime',
    'react/jsx-dev-runtime', 'remotion', '@remotion/player',
  ]);
  const extraPkgs = Array.from(allRequires).filter(
    pkg => pkg.startsWith('@remotion/') && !corePackages.has(pkg)
  );

  const importMapJson = JSON.stringify({ imports: importMapEntries }, null, 2);
  const extraPkgsJson = JSON.stringify(extraPkgs);

  const metaJson = JSON.stringify({
    durationInFrames: meta?.durationInFrames || 150,
    fps: meta?.fps || 30,
    width: meta?.width || 1920,
    height: meta?.height || 1080,
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Remotion Player</title>
  <script type="importmap">${importMapJson}</script>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #0a0a0a; }
    #root { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
    .loading { color: #888; font-family: system-ui, sans-serif; font-size: 14px; }
    .error { color: #f44; font-family: system-ui, sans-serif; font-size: 13px; padding: 20px; text-align: center; max-width: 500px; line-height: 1.5; }
  </style>
</head>
<body>
  <div id="root"><div class="loading">Loading Remotion player...</div></div>

  <script>
    window.__REMOTION_META__ = ${metaJson};
    window.onerror = function(msg, src, line, col, err) {
      document.getElementById('root').innerHTML =
        '<div class="error">Runtime error:<br><br>' + msg + '</div>';
    };
    window.onunhandledrejection = function(e) {
      document.getElementById('root').innerHTML =
        '<div class="error">Promise error:<br><br>' + (e.reason?.message || e.reason || 'Unknown') + '</div>';
    };
  </script>

  <script type="module">
    const root = document.getElementById('root');
    const showError = (msg) => { root.innerHTML = '<div class="error">' + msg + '</div>'; };

    // Phase 1: Load core modules via import map (bare specifier imports)
    // ?external= makes esm.sh emit bare specifiers → import map resolves them
    // to the shared single instance. Trailing-slash entries in the import map
    // catch sub-path imports (remotion/no-react, react/jsx-runtime, etc.)
    let React, ReactJsxRuntime, ReactDOM, Remotion, RemotionPlayer;
    try {
      [React, ReactJsxRuntime, ReactDOM, Remotion, RemotionPlayer] = await Promise.all([
        import('react'),
        import('react/jsx-runtime'),
        import('react-dom/client'),
        import('remotion'),
        import('@remotion/player'),
      ]);
    } catch (err) {
      showError('Failed to load core modules:<br><br>' + (err.message || err));
      throw err;
    }

    // Phase 2: Load extra @remotion/* packages via import map
    const extraPkgs = ${extraPkgsJson};
    const extraModules = {};
    if (extraPkgs.length > 0) {
      const el = root.querySelector('.loading');
      if (el) el.textContent = 'Loading ' + extraPkgs.length + ' extra packages...';
      const loaded = await Promise.all(
        extraPkgs.map(pkg =>
          import(pkg).catch(err => {
            console.warn('[Remotion] Failed to load ' + pkg + ':', err);
            return {};
          })
        )
      );
      extraPkgs.forEach((pkg, i) => { extraModules[pkg] = loaded[i]; });
    }

    // Phase 3: Build require() shim for the IIFE bundle
    const moduleMap = {
      'react': React,
      'react/jsx-runtime': ReactJsxRuntime,
      'react-dom': { createRoot: ReactDOM.createRoot },
      'react-dom/client': ReactDOM,
      'remotion': Remotion,
      '@remotion/player': RemotionPlayer,
      ...extraModules,
    };
    window.require = (name) => {
      const mod = moduleMap[name];
      if (!mod) console.warn('[Remotion] Unknown require:', name);
      return mod || {};
    };
    window.React = React;

    // Phase 4: Execute the compiled IIFE bundle
    try {
      ${bundle}
    } catch (err) {
      showError('Bundle execution error:<br><br>' + err.message);
      throw err;
    }

    // Phase 5: Find exported component and render
    const mod = typeof __REMOTION_BUNDLE__ !== 'undefined' ? __REMOTION_BUNDLE__ : undefined;
    const Comp = mod?.default
      || mod?.[Object.keys(mod || {}).find(k => k !== '__esModule' && typeof mod[k] === 'function')]
      || null;

    if (!Comp) {
      showError('No Remotion component found.<br>Make sure your code has a default export.');
    } else {
      const Player = RemotionPlayer.Player || RemotionPlayer.default?.Player;
      if (!Player) {
        showError('Remotion Player export not found.<br><br>Keys: ' + Object.keys(RemotionPlayer).join(', '));
      } else {
        try {
          const meta = window.__REMOTION_META__ || {};
          const createRoot = ReactDOM.createRoot || ReactDOM.default?.createRoot;
          root.innerHTML = '';
          createRoot(root).render(
            React.createElement(Player, {
              component: Comp,
              compositionWidth: meta.width || 1920,
              compositionHeight: meta.height || 1080,
              durationInFrames: meta.durationInFrames || 150,
              fps: meta.fps || 30,
              controls: true,
              autoPlay: true,
              loop: true,
              acknowledgeRemotionLicense: true,
              style: { width: '100%', height: '100%' },
            })
          );
        } catch (err) {
          showError('Render error:<br><br>' + err.message);
        }
      }
    }
  </script>
</body>
</html>`;
};
