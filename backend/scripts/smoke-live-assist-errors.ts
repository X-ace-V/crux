// scripts/smoke-live-assist-errors.ts
// Live Assist hint errors reach the client with the provider's own text, the turn
// ends (status listening), and the next utterance still answers. Stubbed HTTP:
//   npx tsx scripts/smoke-live-assist-errors.ts

import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-la-errors-'));
process.env.CRUX_DATA_DIR = tmp;
process.env.HOME = tmp;
process.env.XDG_CONFIG_HOME = path.join(tmp, 'config');
process.env.XDG_DATA_HOME = path.join(tmp, 'data');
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

const OPENROUTER_402 = "This request's maximum cost exceeds your available credits. Add credits, or lower max_tokens or prompt size.";
const OPENROUTER_FREE_429 = 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day';

const main = async () => {
  const { classifyProviderHttpError } = await import('../services/liveAssist/errors.js');
  const google = classifyProviderHttpError('google', 402, [{ error: { code: 402, message: 'Your prepayment credits are depleted.' } }]);
  check('Gemini array body → provider text', google.code === 'QUOTA_EXCEEDED' && google.message === 'Your prepayment credits are depleted.');
  const anthropic = classifyProviderHttpError('anthropic', 429, { type: 'error', error: { type: 'rate_limit_error', message: 'Slow down.' } });
  check('Anthropic body → provider text', anthropic.code === 'RATE_LIMIT' && anthropic.message === 'Slow down.');
  check('no body → generic text', classifyProviderHttpError('xai', 402, '<html>').message === 'Your xai account is out of credit.');

  const keys = await import('../services/storage/apiKeys.js');
  keys.saveProviderKey('openrouter', 'fake-openrouter', 'local');
  const { writeUserLiveAssistPrefs } = await import('../services/liveAssist/userPrefs.js');
  writeUserLiveAssistPrefs('local', { explicitProvider: 'openrouter' });

  const axios = (await import('axios')).default;
  let fail: 402 | 429 | 0 = 402;
  const hintRequests: any[] = [];
  axios.defaults.adapter = async (config: any) => {
    // Non-hint side calls (profile extraction) get an empty non-stream reply.
    if (config.responseType !== 'stream') return { data: { choices: [{ message: { content: '' } }] }, status: 200, statusText: '', headers: {}, config };
    hintRequests.push({ url: config.url, body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data });
    const body = fail === 402 ? JSON.stringify({ error: { message: OPENROUTER_402, code: 402 } })
      : fail === 429 ? JSON.stringify({ error: { message: OPENROUTER_FREE_429, code: 429, metadata: { headers: { 'X-RateLimit-Limit': '50', 'X-RateLimit-Remaining': '0' } } } })
      : `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hi!' } }] })}\n\ndata: [DONE]\n\n`;
    return { data: Readable.from([Buffer.from(body)]), status: fail || 200, statusText: '', headers: {}, config };
  };

  const { LiveAssistSession } = await import('../services/liveAssist/index.js');
  const sent: any[] = [];
  // The route's send() is ws.send(JSON.stringify(msg)); round-trip the same way.
  const session = new LiveAssistSession({ userId: 'local', send: (m) => sent.push(JSON.parse(JSON.stringify(m))) });
  const waitFor = async (pred: () => boolean) => { for (let i = 0; i < 200 && !pred(); i++) await sleep(25); return pred(); };

  session.submitTextInput('Hello there.');
  await waitFor(() => sent.some((m) => m.type === 'error'));
  const errIdx = sent.findIndex((m) => m.type === 'error');
  const err = sent[errIdx];
  check('402 → WS error frame', !!err);
  check('error frame carries OpenRouter text', err?.code === 'QUOTA_EXCEEDED' && err?.message === OPENROUTER_402 && err?.providerId === 'openrouter');
  await waitFor(() => sent.slice(errIdx).some((m) => m.type === 'status' && m.state === 'listening'));
  check('thinking ends after the error', sent.slice(errIdx).some((m) => m.type === 'status' && m.state === 'listening'));

  fail = 0;
  const before = sent.length;
  await sleep(50);
  session.submitTextInput('Try again.');
  await waitFor(() => sent.slice(before).some((m) => m.type === 'hint-end'));
  const next = sent.slice(before);
  check('next utterance answers', next.some((m) => m.type === 'hint-token' || m.type === 'hint-start') && next.some((m) => m.type === 'hint-end' && m.stopReason !== 'error'));

  session.close();

  // Free OpenRouter router: listed identically on both sides, saved as a pref, resolved, sent with the frame.
  const { LIVE_ASSIST_AVAILABLE_MODELS } = await import('../services/liveAssist/llm/modelMap.js');
  const desktopListPath = '../../desktop/src/lib/liveAssistProviders.ts'; // non-literal: outside backend's tsc root
  const desktop = await import(desktopListPath);
  check('openrouter Live Assist list identical on backend and desktop', JSON.stringify(LIVE_ASSIST_AVAILABLE_MODELS.openrouter) === JSON.stringify(desktop.LIVE_ASSIST_AVAILABLE_MODELS.openrouter));
  check('openrouter/free is listed, default unchanged', LIVE_ASSIST_AVAILABLE_MODELS.openrouter.includes('openrouter/free') && LIVE_ASSIST_AVAILABLE_MODELS.openrouter[0] === 'google/gemini-3.1-flash-lite');
  const { estimateHintCostUsd } = await import('../services/liveAssist/llm/pricing.js');
  check('openrouter/free costs $0', estimateHintCostUsd('openrouter/free', 1e6, 1e6) === 0);
  const { putLiveAssistPrefsRoute } = await import('../routes/liveAssistPrefs.js');
  const reply = { code: (c: number) => { reply.status = c; return reply; }, send: (b: unknown) => b, status: 200 } as any;
  await putLiveAssistPrefsRoute({ body: { explicitProvider: 'openrouter', explicitModel: 'openrouter/free' }, authUser: { slug: 'local' } } as any, reply);
  const { resolveProvider } = await import('../services/liveAssist/llm/providerResolver.js');
  const resolved: any = resolveProvider('local');
  check('openrouter/free pref saved and resolved', reply.status === 200 && resolved.modelId === 'openrouter/free' && resolved.modelExplicit === true);

  fail = 429;
  hintRequests.length = 0;
  const freeSent: any[] = [];
  const free = new LiveAssistSession({ userId: 'local', send: (m) => freeSent.push(JSON.parse(JSON.stringify(m))) });
  free.ingestFrame({ jpegBase64: 'A'.repeat(200), hash: '0123456789abcdef', width: 10, height: 10, capturedAt: Date.now() });
  free.submitTextInput('What is on my screen?');
  await waitFor(() => freeSent.some((m) => m.type === 'error'));
  const req = hintRequests[0];
  const imgs = (req?.body?.messages ?? []).flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((c: any) => c.type === 'image_url');
  check('free hint → OpenRouter chat completions, model openrouter/free', /openrouter\.ai\/api\/v1\/chat\/completions/.test(req?.url ?? '') && req?.body?.model === 'openrouter/free' && req?.body?.stream === true);
  check('free hint attaches the screen frame', imgs.length === 1 && String(imgs[0].image_url?.url).startsWith('data:image/jpeg;base64,AAAA'));
  const freeErr = freeSent.find((m) => m.type === 'error');
  check('free-tier 429 → OpenRouter text at once, no retry wait', freeErr?.code === 'RATE_LIMIT' && freeErr?.message === OPENROUTER_FREE_429 && !freeSent.some((m) => m.type === 'retrying') && hintRequests.length === 1);
  free.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  if (failed) { console.error(`${failed} live-assist error check(s) failed`); process.exit(1); }
  console.log('live-assist errors smoke OK');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
