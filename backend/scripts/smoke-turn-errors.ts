// scripts/smoke-turn-errors.ts
// Turn errors: a subagent's message.updated error does not end the parent turn (desktop,
// channel and extension listeners), the OpenRouter default, and error redaction. No network:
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

  // ── Redaction: linear time, closed leaks, no over-redaction ──
  {
    const { redactKeys, formatTurnError } = await import('../channels/channelRouter.js');
    const apiKeys = await import('../services/storage/apiKeys.js');
    const slug = (await import('../auth/localTokenValidator.js')).getLocalIdentity().slug;
    const ms = (f: () => unknown) => { const t = performance.now(); f(); return performance.now() - t; };
    const adversarial = ['https://x.io/?' + 'a?'.repeat(50_000), 'a-'.repeat(50_000), 'Bearer '.repeat(15_000), 'https://'.repeat(13_000), `${'a'.repeat(19)}-`.repeat(5_000)];
    apiKeys.saveProviderKey('openai', 'Zq8-saved-Key-Value', slug);
    const slowest = Math.max(...adversarial.flatMap((t) => [ms(() => redactKeys(t, slug)), ms(() => formatTurnError(t, 'openai', slug))]));
    check(`redaction: 100 KB of adversarial input in under 50 ms (slowest ${slowest.toFixed(1)} ms)`, slowest < 50);
    check('redaction: a key cut by the length cap is dropped, not half-shown', !redactKeys(`${'x '.repeat(2047)}sk-${'k'.repeat(40)}`).includes('sk-k'));

    const tg = `123456789:AAH${'b'.repeat(29)}Zx`;
    check('redaction: Telegram bot token in a URL path, rest of the path kept',
      redactKeys(`GET https://api.telegram.org/bot${tg}/sendMessage failed`) === 'GET https://api.telegram.org/bot123456789:[redacted]/sendMessage failed');
    check('redaction: user:pass@ userinfo', redactKeys('connect https://admin:hunter2@db.example.com/x failed') === 'connect https://[redacted]@db.example.com/x failed');
    check('redaction: whatever follows Bearer/Basic, but not a plain word',
      redactKeys('Authorization: Bearer abc.def-ghi rejected') === 'Authorization: Bearer [redacted] rejected'
      && redactKeys('header Basic dXNlcjpwYXNz') === 'header Basic [redacted]'
      && redactKeys('Basic plan required; Bearer token missing') === 'Basic plan required; Bearer token missing');
    const seg = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dEf';
    check('redaction: a secret-looking path segment goes, the Zen wrk_ id and uuids stay',
      redactKeys(`https://hooks.x.io/services/${seg}/run`) === 'https://hooks.x.io/services/[redacted]/run'
      && redactKeys('https://opencode.ai/workspace/wrk_01JABCDEFGHJKMNPQRSTVWXYZ12/billing') === 'https://opencode.ai/workspace/wrk_01JABCDEFGHJKMNPQRSTVWXYZ12/billing'
      && redactKeys('https://a.io/runs/3f2b8c1e-9d4a-4b7e-8f6a-1c2d3e4f5a6b') === 'https://a.io/runs/3f2b8c1e-9d4a-4b7e-8f6a-1c2d3e4f5a6b');
    const plain = 'https://a.io/s?author=jane&design=flat&keyword=cats&monkey=bob';
    check('redaction: author=, design=, keyword= values are kept', redactKeys(plain) === plain);
    check('redaction: whole secret param names and their *_key/*-token/*_secret forms are redacted',
      redactKeys('https://a.io/?key=a&apikey=b&access_token=c&client_secret=d&sig=e&pwd=f&x-api-key=g&page=2')
        === 'https://a.io/?key=[redacted]&apikey=[redacted]&access_token=[redacted]&client_secret=[redacted]&sig=[redacted]&pwd=[redacted]&x-api-key=[redacted]&page=2');
    check('redaction: a secret param after a stray ? is still caught', redactKeys('https://a.io/?a=1?token=abc') === 'https://a.io/?a=1?token=[redacted]');

    apiKeys.saveProviderKey('xai', 'NoDigitsMixedCase', slug); // 17 chars, no digit
    apiKeys.saveProviderKey('google', 'my-local-endpoint', slug);
    apiKeys.saveProviderKey('groq', 'lm-studio', slug);
    check('redaction: a saved 12-23 char no-digit key mixing cases is exact-redacted', redactKeys('bad key NoDigitsMixedCase', slug) === 'bad key [redacted]');
    check('redaction: saved placeholder words (lm-studio, my-local-endpoint) are kept',
      redactKeys('open lm-studio at my-local-endpoint', slug) === 'open lm-studio at my-local-endpoint');
    check('redaction: a saved key with a digit is exact-redacted', redactKeys('key Zq8-saved-Key-Value bad', slug) === 'key [redacted] bad');
    for (const p of ['openai', 'xai', 'google', 'groq']) apiKeys.deleteProviderKey(p, slug);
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
