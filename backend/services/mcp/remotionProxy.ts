// services/mcp/remotionProxy.ts

import * as esbuild from 'esbuild';
import path from 'path';

const SOURCE_FILE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'] as const;
const ENTRY_POINT_CANDIDATES = [
  'src/Video.tsx', 'Video.tsx', 'src/index.tsx', 'index.tsx',
  'src/App.tsx', 'App.tsx', 'src/main.tsx', 'main.tsx',
  'src/Video.jsx', 'Video.jsx', 'src/index.jsx', 'index.jsx',
];
const DEFAULT_REMOTION_META = {
  durationInFrames: 150,
  fps: 30,
  width: 1920,
  height: 1080,
};
const CORE_REMOTION_PACKAGES = new Set([
  'react',
  'react-dom',
  'react-dom/client',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'remotion',
  '@remotion/player',
]);
const REACT_EXTERNAL_QUERY = 'external=react,react-dom';
const REMOTION_EXTERNAL_QUERY = 'external=react,react-dom,remotion';

// ── Plugins ──

const cdnExternalsPlugin: esbuild.Plugin = {
  name: 'cdn-externals',
  setup(build) {
    const externalPackagePatterns = [
      /^react$/,
      /^react\//,
      /^react-dom/,
      /^remotion$/,
      /^@remotion\//,
    ];

    build.onResolve({ filter: /.*/ }, (args) => {
      for (const pattern of externalPackagePatterns) {
        if (pattern.test(args.path)) {
          return { path: args.path, external: true };
        }
      }
      return undefined;
    });
  },
};

// ── Helpers ──

function resolveVirtualFilePath(importPath: string, files: Record<string, string>): string | null {
  const normalized = importPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '');

  if (files[normalized] !== undefined) return normalized;

  for (const extension of SOURCE_FILE_EXTENSIONS) {
    if (files[normalized + extension] !== undefined) return normalized + extension;
  }

  for (const extension of SOURCE_FILE_EXTENSIONS) {
    const indexPath = normalized + '/index' + extension;
    if (files[indexPath] !== undefined) return indexPath;
  }

  return null;
}

function getEsbuildLoader(filePath: string): esbuild.Loader {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.tsx') return 'tsx';
  if (ext === '.ts') return 'ts';
  if (ext === '.jsx') return 'jsx';
  if (ext === '.css') return 'css';
  return 'js';
}

function detectEntryPoint(files: Record<string, string>): string | null {
  const filePaths = Object.keys(files);
  if (filePaths.length === 0) return null;
  if (filePaths.length === 1) return filePaths[0];

  for (const candidatePath of ENTRY_POINT_CANDIDATES) {
    if (files[candidatePath] !== undefined) return candidatePath;
  }

  for (const [filePath, content] of Object.entries(files)) {
    if (content.includes('export default') &&
        (content.includes("from 'remotion'") || content.includes('from "remotion"') || content.includes('useCurrentFrame'))) {
      return filePath;
    }
  }

  for (const [filePath, content] of Object.entries(files)) {
    if (content.includes('export default')) return filePath;
  }

  return filePaths[0];
}

const virtualFsPlugin = (files: Record<string, string>): esbuild.Plugin => ({
  name: 'virtual-fs',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') {
        const resolvedPath = resolveVirtualFilePath(args.path, files);
        if (resolvedPath) return { path: resolvedPath, namespace: 'virtual' };
        return undefined;
      }

      if (args.path.startsWith('.')) {
        const importerDirectory = path.posix.dirname(args.importer);
        const joinedPath = path.posix.join(importerDirectory, args.path);
        const resolvedPath = resolveVirtualFilePath(joinedPath, files);
        if (resolvedPath) return { path: resolvedPath, namespace: 'virtual' };
        return undefined;
      }

      return undefined;
    });

    build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => {
      const content = files[args.path];
      if (content !== undefined) {
        return { contents: content, loader: getEsbuildLoader(args.path) };
      }
      return undefined;
    });
  },
});

const normalizeVirtualFiles = (rawFiles: Record<string, string>): Record<string, string> => {
  const normalizedFiles: Record<string, string> = {};

  for (const [filePath, fileContents] of Object.entries(rawFiles)) {
    normalizedFiles[filePath.replace(/^\/+/, '')] = fileContents;
  }

  return normalizedFiles;
};

const collectRequiredPackages = (bundleCode: string): Set<string> => {
  const requiredPackages = new Set<string>();
  const requireCallPattern = /require\(["']([^"']+)["']\)/g;
  let match: RegExpExecArray | null;

  while ((match = requireCallPattern.exec(bundleCode)) !== null) {
    requiredPackages.add(match[1]);
  }

  return requiredPackages;
};

const buildEsmUrl = (packageName: string): string => {
  const remotionPackageMatch = packageName.match(/^(@remotion\/[^/]+)(\/.*)?$/);
  if (remotionPackageMatch) {
    return `https://esm.sh/${remotionPackageMatch[1]}@4${remotionPackageMatch[2] || ''}?${REMOTION_EXTERNAL_QUERY}`;
  }

  return `https://esm.sh/${packageName}`;
};

const buildImportMapEntries = (requiredPackages: Set<string>): Record<string, string> => {
  const importMapEntries: Record<string, string> = {
    'react': 'https://esm.sh/react@18.3.1',
    'react/': 'https://esm.sh/react@18.3.1/',
    'react-dom': 'https://esm.sh/react-dom@18.3.1',
    'react-dom/': 'https://esm.sh/react-dom@18.3.1/',
    'remotion': `https://esm.sh/remotion@4?${REACT_EXTERNAL_QUERY}`,
    'remotion/': 'https://esm.sh/remotion@4/',
    '@remotion/player': `https://esm.sh/@remotion/player@4?${REMOTION_EXTERNAL_QUERY}`,
  };

  for (const packageName of requiredPackages) {
    if (packageName.startsWith('@remotion/') && !importMapEntries[packageName]) {
      importMapEntries[packageName] = buildEsmUrl(packageName);

      const basePackageMatch = packageName.match(/^(@remotion\/[^/]+)/);
      if (basePackageMatch) {
        const packagePrefix = `${basePackageMatch[1]}/`;
        if (!importMapEntries[packagePrefix]) {
          importMapEntries[packagePrefix] = `https://esm.sh/${basePackageMatch[1]}@4/`;
        }
      }
    }
  }

  return importMapEntries;
};

const buildExtraPackageList = (requiredPackages: Set<string>): string[] => {
  return Array.from(requiredPackages).filter(
    packageName => packageName.startsWith('@remotion/') && !CORE_REMOTION_PACKAGES.has(packageName),
  );
};

const buildResolvedRemotionMeta = (meta?: RemotionMeta): Required<RemotionMeta> => {
  return {
    durationInFrames: meta?.durationInFrames || DEFAULT_REMOTION_META.durationInFrames,
    fps: meta?.fps || DEFAULT_REMOTION_META.fps,
    width: meta?.width || DEFAULT_REMOTION_META.width,
    height: meta?.height || DEFAULT_REMOTION_META.height,
  };
};

// ── Public API ──

export const compileRemotionFiles = async (
  rawFiles: Record<string, string>,
  entryPoint?: string,
): Promise<string> => {
  const normalizedFiles = normalizeVirtualFiles(rawFiles);

  const detectedEntryPoint = entryPoint || detectEntryPoint(normalizedFiles);
  if (!detectedEntryPoint) throw new Error('No entry point found in files');

  const resolvedEntryPoint = resolveVirtualFilePath(detectedEntryPoint, normalizedFiles);
  if (!resolvedEntryPoint) {
    throw new Error(`Entry point "${detectedEntryPoint}" not found in files map. Available: ${Object.keys(normalizedFiles).join(', ')}`);
  }

  const buildResult = await esbuild.build({
    entryPoints: [resolvedEntryPoint],
    bundle: true,
    format: 'iife',
    globalName: '__REMOTION_BUNDLE__',
    write: false,
    plugins: [virtualFsPlugin(normalizedFiles), cdnExternalsPlugin],
    jsx: 'automatic',
    jsxImportSource: 'react',
    target: 'es2020',
    logLevel: 'silent',
  });

  if (buildResult.errors.length > 0) {
    throw new Error(buildResult.errors.map(error => error.text).join('\n'));
  }

  return buildResult.outputFiles[0].text;
};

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
  const requiredPackages = collectRequiredPackages(bundle);
  const importMapEntries = buildImportMapEntries(requiredPackages);
  const extraPackages = buildExtraPackageList(requiredPackages);
  const resolvedMeta = buildResolvedRemotionMeta(meta);

  const importMapJson = JSON.stringify({ imports: importMapEntries }, null, 2);
  const extraPackagesJson = JSON.stringify(extraPackages);
  const metaJson = JSON.stringify(resolvedMeta);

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
    const extraPkgs = ${extraPackagesJson};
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
