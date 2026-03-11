import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import { DEEP_RESEARCH_PORT } from '../../config.js';

let drProcess: ChildProcess | null = null;

export async function startDeepResearch(): Promise<void> {
  if (drProcess) return; // already running

  const drDir = path.resolve(import.meta.dirname, '../../deep-research');
  const isDev = process.env.NODE_ENV !== 'production';

  // In dev: `npx next dev --turbopack -p 3333`
  // In prod: `npx next start -p 3333`
  const args = isDev
    ? ['next', 'dev', '--turbopack', '-p', String(DEEP_RESEARCH_PORT)]
    : ['next', 'start', '-p', String(DEEP_RESEARCH_PORT)];

  drProcess = spawn('npx', args, {
    cwd: drDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
    shell: true,
  });

  drProcess.stdout?.on('data', (d: Buffer) =>
    process.stdout.write(`[DeepResearch] ${d}`)
  );
  drProcess.stderr?.on('data', (d: Buffer) =>
    process.stderr.write(`[DeepResearch] ${d}`)
  );
  drProcess.on('exit', (code) => {
    drProcess = null;
    console.log(`[DeepResearch] exited (${code})`);
  });

  // Wait for server to be ready (poll health)
  await waitForReady();
}

export async function stopDeepResearch(): Promise<void> {
  if (!drProcess) return;
  drProcess.kill('SIGTERM');
  // Give it 5s to exit gracefully, then force
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      drProcess?.kill('SIGKILL');
      resolve();
    }, 5000);
    drProcess?.on('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
  drProcess = null;
}

async function waitForReady(maxWaitMs = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    try {
      await fetch(`http://localhost:${DEEP_RESEARCH_PORT}`, {
        signal: AbortSignal.timeout(1000),
      });
      console.log('[DeepResearch] Server ready');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  console.warn(
    '[DeepResearch] Server did not become ready in time, continuing anyway'
  );
}
