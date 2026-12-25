// scripts/smoke-turn-errors.ts
// Turn errors: a subagent's message.updated error does not end the parent turn (desktop,
// channel and extension listeners), and the OpenRouter default. No network, no opencode:
//   npx tsx scripts/smoke-turn-errors.ts

import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-turn-errors-'));
process.env.CRUX_DATA_DIR = tmp;
process.env.HOME = tmp;
process.env.XDG_CONFIG_HOME = path.join(tmp, 'config');
process.env.XDG_DATA_HOME = path.join(tmp, 'data');
process.env.CRUX_SKIP_CHROME_BRIDGE = '1';
process.env.CRUX_LOCAL_TOKEN = 'a'.repeat(64);
process.env.INTERNAL_API_SECRET = 'i'.repeat(64);
process.env.OAUTH_STATE_SECRET = 's'.repeat(64);
process.env.ENCRYPTION_KEY = 'e'.repeat(64);

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stream = (events: any[]) => ({ subscribe: async () => ({ stream: (async function* () { yield* events; })() }) });

const main = async () => {
  const { createSessionState, globalState } = await import('../state.js');
  const providerError = (message: string) => ({ name: 'APIError', data: { message } });
  const updated = (sessionID: string, message: string) =>
    ({ type: 'message.updated', properties: { info: { id: `m-${sessionID}`, sessionID, role: 'assistant', error: providerError(message), time: { completed: 1 } } } });

  // ── Desktop + channel listener: a child message.updated error is not the turn's error ──
  {
    const { startEventListener } = await import('../listeners/index.js');
    const run = async (sid: string, events: any[]) => {
      const rs = createSessionState(sid, 0);
      rs.opencodeSession = { id: 'oc-root' } as any;
      rs.client = { session: { abort: async () => ({ data: true }) }, event: stream(events) } as any;
      const from = globalState.eventSeq;
      await startEventListener(rs);
      await sleep(50);
      const errors = globalState.eventBuffer.filter((e: any) => e.seq > from && e.eventData?.sessionId === sid && e.eventType === 'error');
      return { rs, errors: errors.length };
    };
    const child = await run('desktop-child-msg-error-smoke', [updated('oc-child', 'child provider failed')]);
    check('desktop/channel: a child message.updated error sends no error and sets no turnError', child.errors === 0 && child.rs.turnError == null);
    const root = await run('desktop-root-msg-error-smoke', [updated('oc-root', 'root provider failed')]);
    check('desktop/channel: the root message.updated error is still reported', root.errors === 1 && root.rs.turnError === 'root provider failed');
  }

  // ── Extension listener: a child message.updated error does not end the turn ──
  {
    const { extensionState } = await import('../services/browser-extension/extensionState.js');
    const { startExtensionEventListener } = await import('../services/browser-extension/extensionEventListener.js');
    const run = async (id: string, events: any[]) => {
      const sent: any[] = [];
      const es = createSessionState(id, 0);
      es.opencodeSession = { id: 'oc-root' } as any;
      es.client = { event: stream(events) } as any;
      const ext: any = {
        id, provider: 'google', activeRequestId: 'req-1', streamBuffer: '', messages: [], sdkToDbMessageId: new Map(),
        sseClients: new Set([{ write: (p: string) => { sent.push(JSON.parse(p.slice(6))); } }]),
      };
      extensionState.sessions.set(id, ext);
      await startExtensionEventListener(ext, es);
      extensionState.sessions.delete(id);
      return { ext, errors: sent.filter((e) => e.type === 'error').length };
    };
    const child = await run('ext-child-msg-error-smoke', [updated('oc-child', 'child provider failed')]);
    check('extension: a child message.updated error sends no error and keeps the turn active', child.errors === 0 && child.ext.activeRequestId === 'req-1');
    const root = await run('ext-root-msg-error-smoke', [updated('oc-root', 'root provider failed')]);
    check('extension: the root message.updated error still ends the turn', root.errors === 1 && root.ext.activeRequestId === null);
  }

  // ── OpenRouter default: the free router, not paid, tool-less Fusion ──
  {
    const { PROVIDER_MODEL_MAP, getDynamicDefaults, getOpencodeDefaultModel, buildProviderModelConfig } = await import('../config/modelConfig.js');
    const only = () => [{ id: 'openrouter' }];
    check('openrouter-only key: desktop/channel default and opencode default are openrouter/free',
      getDynamicDefaults(only).model === 'openrouter/free' && getOpencodeDefaultModel(only()) === 'openrouter/openrouter/free');
    check('openrouter: fusion stays as a later option, not first', PROVIDER_MODEL_MAP.openrouter.indexOf('openrouter/fusion') > 0);
    check('openrouter/free resolves from opencode\'s built-in catalog (no tool-less override)', !buildProviderModelConfig().openrouter?.models['openrouter/free']);
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll turn-error checks passed');
  // Importing the listeners pulls in session/opencode modules that keep timers.
  process.exit(failed ? 1 : 0);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
