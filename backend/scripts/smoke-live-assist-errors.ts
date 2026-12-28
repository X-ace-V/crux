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
const FRAME_TOKENS = 1_500; // FRAME_TOKENS_ESTIMATE in services/liveAssist/index.ts
const BAD_400 = 'max_tokens is too large for this model';
const ANTHROPIC_TEXT = 'It shows a long chart with many bars and labels. ';
const OPENROUTER_FREE_429 = 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day';

const main = async () => {
  const { classifyProviderHttpError } = await import('../services/liveAssist/errors.js');
  const google = classifyProviderHttpError('google', 402, [{ error: { code: 402, message: 'Your prepayment credits are depleted.' } }]);
  check('Gemini array body → provider text', google.code === 'QUOTA_EXCEEDED' && google.message === 'Your prepayment credits are depleted.');
  const anthropic = classifyProviderHttpError('anthropic', 429, { type: 'error', error: { type: 'rate_limit_error', message: 'Slow down.' } });
  check('Anthropic body → provider text', anthropic.code === 'RATE_LIMIT' && anthropic.message === 'Slow down.');
  check('no body → generic text', classifyProviderHttpError('xai', 402, '<html>').message === 'Your xai account is out of credit.');
  const openaiQuota = classifyProviderHttpError('openai', 429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } });
  check('OpenAI 429 insufficient_quota → QUOTA_EXCEEDED', openaiQuota.code === 'QUOTA_EXCEEDED' && openaiQuota.terminal);
  check('Anthropic 400 low credit balance → QUOTA_EXCEEDED', classifyProviderHttpError('anthropic', 400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }).code === 'QUOTA_EXCEEDED');
  check('OpenRouter free-tier 429 stays RATE_LIMIT', classifyProviderHttpError('openrouter', 429, { error: { message: OPENROUTER_FREE_429, code: 429 } }).code === 'RATE_LIMIT');
  const rlCopy = classifyProviderHttpError('xai', 429, '<html>').message;
  const desktopErrorsPath = '../../desktop/src/lib/liveAssistErrors.ts'; // non-literal: outside backend's tsc root
  const desktopRl = (await import(desktopErrorsPath)).toUiError('RATE_LIMIT', undefined, 'xai').body as string;
  check('rate-limit fallback copy no longer promises a resume', !/resum|pausing/i.test(rlCopy) && !/resum|pausing/i.test(desktopRl));

  const keys = await import('../services/storage/apiKeys.js');
  keys.saveProviderKey('openrouter', 'fake-openrouter', 'local');
  const SAVED_KEY = 'Saved.Key+Value/x9'; // caught only by verbatim saved-key redaction
  keys.saveProviderKey('anthropic', SAVED_KEY, 'local');
  const GEMINI_KEY = 'AIzaSyFAKEfakeFAKEfake1234567890';
  const ECHO_402 = `Bad request to https://generativelanguage.googleapis.com/v1beta/models/m:streamGenerateContent?alt=sse&key=${GEMINI_KEY} (proxy saw key ${SAVED_KEY}) ${'detail '.repeat(300)}`;
  const { writeUserLiveAssistPrefs } = await import('../services/liveAssist/userPrefs.js');
  writeUserLiveAssistPrefs('local', { explicitProvider: 'openrouter' });

  const axios = (await import('axios')).default;
  let fail: 'echo' | 402 | 429 | 0 = 'echo';
  const hintRequests: any[] = [];
  // When set, the next stream replies come from here (one per request) instead of `fail`.
  const replies: Array<'overloaded' | '503raw' | 'ok-usage' | 'slow' | '400' | 'anthropic-slow'> = [];
  // Scripted streams (checked first): each is [delayMs, raw SSE text] steps; the request's signal is recorded.
  // headersMs: the response (headers) only arrives after this long; an abort meanwhile rejects like axios.
  const streams: Array<{ steps: Array<[number, string]>; destroyOnAbort?: boolean; headersMs?: number }> = [];
  const signals: AbortSignal[] = [];
  const sse = (...evs: unknown[]) => evs.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
  const USAGE = { prompt_tokens: 3561, completion_tokens: 186 };
  axios.defaults.adapter = async (config: any) => {
    // Non-hint side calls (profile extraction) get an empty non-stream reply.
    if (config.responseType !== 'stream') return { data: { choices: [{ message: { content: '' } }] }, status: 200, statusText: '', headers: {}, config };
    hintRequests.push({ url: config.url, body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data });
    const ok = (data: Readable, status = 200) => ({ data, status, statusText: '', headers: {}, config });
    const scripted = streams.shift();
    if (scripted) {
      signals.push(config.signal);
      if (scripted.headersMs) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, scripted.headersMs);
          config.signal?.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' })); });
        });
      }
      const r = Readable.from((async function* () { for (const [ms, text] of scripted.steps) { await sleep(ms); yield Buffer.from(text); } })());
      if (scripted.destroyOnAbort) config.signal?.addEventListener('abort', () => r.destroy(new Error('canceled')));
      return ok(r);
    }
    const reply = replies.shift();
    // OpenRouter's overloaded upstream: HTTP 200, no choices, the real error inside (seen live).
    if (reply === 'overloaded') return ok(Readable.from([Buffer.from(sse({ provider: 'Nvidia', choices: [], error: { code: 503, message: 'content safety screening is temporarily unavailable', metadata: { error_type: 'provider_overloaded' } } }))]));
    if (reply === '503raw') return ok(Readable.from([Buffer.from(JSON.stringify({ error: { message: 'Provider returned error', code: 503, metadata: { provider_name: 'Nvidia', raw: JSON.stringify({ error: { message: 'Model is overloaded, retry later' } }) } } }))]), 503);
    if (reply === '400') return ok(Readable.from([Buffer.from(JSON.stringify({ error: { message: BAD_400, code: 400 } }))]), 400);
    if (reply === 'anthropic-slow') {
      // Anthropic: input usage in message_start (output 1), final output only in message_delta. No destroy on
      // abort, so the adapter sees the next event after the cut and stops quietly with message_start's usage.
      const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      return ok(Readable.from((async function* () {
        yield Buffer.from(ev('message_start', { message: { usage: { input_tokens: 3000, output_tokens: 1 } } }) + ev('content_block_delta', { delta: { type: 'text_delta', text: ANTHROPIC_TEXT } }));
        await sleep(300);
        yield Buffer.from(ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 186 } }) + ev('message_stop', {}));
      })()));
    }
    if (reply === 'ok-usage') return ok(Readable.from([Buffer.from(sse({ choices: [{ delta: { content: 'A chart.' } }] }, { choices: [], usage: USAGE }))]));
    if (reply === 'slow') {
      // A token, then a pause in which the user speaks; usage would only come at the end. Real axios destroys the stream on abort.
      const r = Readable.from((async function* () { yield Buffer.from(sse({ choices: [{ delta: { content: 'It shows a long chart. ' } }] }).replace('data: [DONE]\n\n', '')); await sleep(1000); yield Buffer.from(sse({ choices: [], usage: USAGE })); })());
      config.signal?.addEventListener('abort', () => r.destroy(new Error('canceled')));
      return ok(r);
    }
    const body = fail === 'echo' ? JSON.stringify({ error: { message: ECHO_402, code: 402 } })
      : fail === 402 ? JSON.stringify({ error: { message: OPENROUTER_402, code: 402 } })
      : fail === 429 ? JSON.stringify({ error: { message: OPENROUTER_FREE_429, code: 429, metadata: { headers: { 'X-RateLimit-Limit': '50', 'X-RateLimit-Remaining': '0' } } } })
      : `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hi!' } }] })}\n\ndata: [DONE]\n\n`;
    return { data: Readable.from([Buffer.from(body)]), status: fail === 'echo' ? 402 : fail || 200, statusText: '', headers: {}, config };
  };

  const { LiveAssistSession } = await import('../services/liveAssist/index.js');
  const sent: any[] = [];
  // The route's send() is ws.send(JSON.stringify(msg)); round-trip the same way.
  const session = new LiveAssistSession({ userId: 'local', send: (m) => sent.push(JSON.parse(JSON.stringify(m))) });
  const waitFor = async (pred: () => boolean) => { for (let i = 0; i < 200 && !pred(); i++) await sleep(25); return pred(); };

  session.submitTextInput('Echo my key.');
  await waitFor(() => sent.some((m) => m.type === 'error'));
  const echoed = sent.find((m) => m.type === 'error');
  check('echoed ?key= and saved key reach the WS error redacted', !!echoed && !echoed.message.includes(GEMINI_KEY) && !echoed.message.includes('AIza')
    && !echoed.message.includes(SAVED_KEY) && echoed.message.includes('key=[redacted]') && echoed.message.includes('proxy saw key [redacted]'));
  check('WS error text is capped at ~500 chars', echoed?.message.length <= 500 && ECHO_402.length > 500);
  await waitFor(() => sent.some((m) => m.type === 'status' && m.state === 'listening' && sent.indexOf(m) > sent.indexOf(echoed)));
  sent.length = 0;
  fail = 402;
  await sleep(50);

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

  // Overloaded upstream: one ~1s retry, then the inner provider text, the turn ends, no open bubble.
  const turn = async (text: string, done: (m: any) => boolean) => {
    const from = sent.length;
    const t0 = Date.now();
    session.submitTextInput(text);
    await waitFor(() => sent.slice(from).some(done) && sent.slice(from).some((m) => m.type === 'status' && m.state === 'listening'));
    return { msgs: sent.slice(from), ms: Date.now() - t0 };
  };
  hintRequests.length = 0;
  replies.push('overloaded', 'overloaded');
  const over = await turn('Is it up?', (m) => m.type === 'error');
  const overErr = over.msgs.find((m) => m.type === 'error');
  check('200-with-error body → one retry only', hintRequests.length === 2 && over.msgs.filter((m) => m.type === 'retrying').length === 1 && over.msgs.find((m) => m.type === 'retrying')?.maxAttempts === 1);
  check('200-with-error body → inner provider text shown', overErr?.code === 'NETWORK' && overErr?.message === 'content safety screening is temporarily unavailable' && overErr?.providerId === 'openrouter');
  check('gives up within a few seconds, thinking ends', over.ms < 4000 && over.msgs.findIndex((m) => m.type === 'status' && m.state === 'listening') > over.msgs.indexOf(overErr));
  check('no bubble left open', !over.msgs.some((m) => m.type === 'hint-start'));
  const desktopNet = (await import(desktopErrorsPath)).toUiError('NETWORK', overErr?.message, 'openrouter');
  check('desktop shows the provider text for a provider NETWORK error', desktopNet.body === overErr?.message);

  hintRequests.length = 0;
  replies.push('503raw', 'ok-usage');
  const recovered = await turn('Again?', (m) => m.type === 'hint-end');
  check('503 then OK → quick retry answers', hintRequests.length === 2 && !recovered.msgs.some((m) => m.type === 'error') && recovered.msgs.some((m) => m.type === 'hint-token'));
  replies.push('503raw', '503raw');
  const raw = await turn('Once more?', (m) => m.type === 'error');
  check("OpenRouter 'Provider returned error' shows the upstream text", raw.msgs.find((m) => m.type === 'error')?.message === 'Provider returned error (Nvidia): Model is overloaded, retry later');
  const { mapProviderError } = await import('../services/liveAssist/llm/errorMapper.js');
  check('200-body 429 → RATE_LIMIT (not retried)', mapProviderError('openrouter', new Error('x'), 200, { error: { code: 429, message: OPENROUTER_FREE_429 } }).code === 'RATE_LIMIT');
  check('200-body 400 and 413/422 → BAD_REQUEST (not retried)', mapProviderError('openrouter', new Error('x'), 200, { error: { code: 400, message: 'bad' } }).code === 'BAD_REQUEST'
    && [413, 422].every((st) => classifyProviderHttpError('openai', st, {}).code === 'BAD_REQUEST'));
  hintRequests.length = 0;
  replies.push('400');
  const bad = await turn('Too big?', (m) => m.type === 'error');
  const badErr = bad.msgs.find((m) => m.type === 'error');
  check('HTTP 400 → provider text at once, never retried', badErr?.code === 'BAD_REQUEST' && badErr?.message === BAD_400 && hintRequests.length === 1 && !bad.msgs.some((m) => m.type === 'retrying'));
  const { classifyNetworkError } = await import('../services/liveAssist/errors.js');
  const desktopErrors = await import(desktopErrorsPath);
  const offline = classifyNetworkError('openrouter', new Error('getaddrinfo ENOTFOUND openrouter.ai'));
  const reset = classifyNetworkError('openrouter', new Error('read ECONNRESET'));
  check('own connection failure → "Connection lost", provider 5xx → "<Provider> unavailable"',
    [offline, reset].every((e) => e.code === 'NETWORK' && desktopErrors.toUiError(e.code, e.message, e.providerId).title === 'Connection lost')
    && desktopErrors.toUiError('NETWORK', overErr?.message, overErr?.providerId).title === 'OpenRouter unavailable'
    && desktopErrors.toUiError('NETWORK', 'x', 'opencode').title === 'opencode unavailable');

  // The user speaks during the retry wait: the turn ends quietly and the retry is never sent.
  hintRequests.length = 0;
  replies.push('503raw', 'ok-usage');
  const fromWait = sent.length;
  session.submitTextInput('Is it back?');
  await waitFor(() => sent.slice(fromWait).some((m) => m.type === 'retrying'));
  session.submitTextInput('never mind, and this?');
  await waitFor(() => sent.slice(fromWait).some((m) => m.type === 'hint-end'));
  await waitFor(() => sent.slice(fromWait).some((m, i, a) => m.type === 'status' && m.state === 'listening' && i > a.findIndex((x) => x.type === 'hint-end')));
  // axios itself refuses an aborted signal, so hintRequests can't see the retry; the retry path re-resolves
  // the provider first, so only the follow-up's own dispatch may publish one after 'retrying'.
  const afterRetry = sent.slice(fromWait).slice(sent.slice(fromWait).findIndex((m) => m.type === 'retrying'));
  check('speech during the retry wait → retry not sent, no error, follow-up answers', hintRequests.length === 2 && !afterRetry.some((m) => m.type === 'error')
    && afterRetry.filter((m) => m.type === 'provider-resolved').length === 1);

  // Visual turns record usage: a full stream with a frame, and one the user talks over (usage never arrives).
  session.ingestFrame({ jpegBase64: 'A'.repeat(200), hash: 'fedcba9876543210', width: 10, height: 10, capturedAt: Date.now() });
  replies.push('ok-usage');
  const vis = (await turn('What is on this screen?', (m) => m.type === 'hint-end')).msgs.find((m) => m.type === 'hint-end');
  check('visual turn records provider usage and cost', vis?.inputTokens === 3561 && vis?.outputTokens === 186 && vis?.usd > 0);
  replies.push('slow', 'ok-usage');
  const from = sent.length;
  session.submitTextInput('Explain this chart.');
  await waitFor(() => sent.slice(from).some((m) => m.type === 'hint-token'));
  session.submitTextInput('wait, and that one?');
  await waitFor(() => sent.slice(from).filter((m) => m.type === 'hint-end').length >= 2);
  const cut = sent.slice(from).find((m) => m.type === 'hint-end');
  check('interrupted visual turn records an estimated cost, not $0', cut?.stopReason === 'CANCELLED' && cut?.inputTokens !== USAGE.prompt_tokens
    && cut?.inputTokens > FRAME_TOKENS && cut?.outputTokens > 0 && cut?.usd > 0);

  // Anthropic cut mid-answer: real input from message_start, output estimated from the streamed text (not 1).
  writeUserLiveAssistPrefs('local', { explicitProvider: 'anthropic' });
  replies.push('anthropic-slow', 'anthropic-slow');
  const fromA = sent.length;
  session.submitTextInput('Explain this chart.');
  await waitFor(() => sent.slice(fromA).some((m) => m.type === 'hint-token'));
  session.submitTextInput('wait, and that one?');
  await waitFor(() => sent.slice(fromA).filter((m) => m.type === 'hint-end').length >= 2);
  const cutA = sent.slice(fromA).find((m) => m.type === 'hint-end');
  check('interrupted Anthropic turn estimates output from streamed text', cutA?.inputTokens === 3000 && cutA?.outputTokens === Math.ceil(ANTHROPIC_TEXT.length / 4));

  session.close();

  // Free OpenRouter router: listed identically on both sides, saved as a pref, resolved, sent with the frame.
  const { LIVE_ASSIST_AVAILABLE_MODELS } = await import('../services/liveAssist/llm/modelMap.js');
  const desktopListPath = '../../desktop/src/lib/liveAssistProviders.ts'; // non-literal: outside backend's tsc root
  const desktop = await import(desktopListPath);
  check('openrouter Live Assist list identical on backend and desktop', JSON.stringify(LIVE_ASSIST_AVAILABLE_MODELS.openrouter) === JSON.stringify(desktop.LIVE_ASSIST_AVAILABLE_MODELS.openrouter));
  check('openrouter/free is listed, default unchanged', LIVE_ASSIST_AVAILABLE_MODELS.openrouter.includes('openrouter/free') && LIVE_ASSIST_AVAILABLE_MODELS.openrouter[0] === 'google/gemini-3.1-flash-lite');
  const { estimateHintCostUsd } = await import('../services/liveAssist/llm/pricing.js');
  check('free models cost $0, paid still billed', ['openrouter/free', 'mimo-v2.6-flash-free', 'big-pickle', 'meta-llama/llama-4-maverick:free'].every((m) => estimateHintCostUsd(m, 1e6, 1e6) === 0)
    && estimateHintCostUsd('gpt-5.4', 1e6, 1e6) > 0 && estimateHintCostUsd('unknown-model', 1e6, 1e6) > 0);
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

  // ── First-data cutoff, stall guard, thinking, empty replies (shortened: free 0.3s, paid 0.6s, stall 1s) ──
  const indexMod = await import('../services/liveAssist/index.js');
  const CUT = indexMod.FIRST_DATA_CUTOFF_MS;
  check('cutoff defaults: free 5s, paid 10s, stall 20s', CUT.free === 5_000 && CUT.paid === 10_000 && CUT.stall === 20_000);
  CUT.free = 300;
  CUT.paid = 600;
  CUT.stall = 1_000;
  fail = 0;
  const KEEPALIVE = ': OPENROUTER PROCESSING\n\n';
  const keepalives = (n: number): Array<[number, string]> => Array.from({ length: n }, () => [50, KEEPALIVE] as [number, string]);
  const ev1 = (e: unknown) => `data: ${JSON.stringify(e)}\n\n`;
  const DONE = 'data: [DONE]\n\n';
  const content = (text: string) => ev1({ choices: [{ delta: { content: text } }] });
  const cutSent: any[] = [];
  const cs = new LiveAssistSession({ userId: 'local', send: (m) => cutSent.push({ ...JSON.parse(JSON.stringify(m)), t: Date.now() }) });
  const cutTurn = async (text: string, done: (m: any) => boolean) => {
    const from = cutSent.length;
    const t0 = Date.now();
    cs.submitTextInput(text);
    await waitFor(() => cutSent.slice(from).some(done) && cutSent.slice(from).some((m) => m.type === 'status' && m.state === 'listening'));
    return { from, msgs: cutSent.slice(from), ms: Date.now() - t0 };
  };
  const listeningAfter = (msgs: any[], m: any) => msgs.findIndex((x) => x.type === 'status' && x.state === 'listening') > msgs.indexOf(m);

  writeUserLiveAssistPrefs('local', { explicitProvider: 'openrouter', explicitModel: 'openrouter/free' });
  hintRequests.length = 0;
  signals.length = 0;
  // Headers at once, then only keepalive comments; a real answer would land at ~0.7s if the request lived.
  streams.push({ steps: [...keepalives(14), [0, content('Late answer.') + DONE]] });
  const ft = await cutTurn('Free and slow?', (m) => m.type === 'error');
  await sleep(700);
  const ftAll = cutSent.slice(ft.from);
  const ftErr = ftAll.find((m) => m.type === 'error');
  check('free: only keepalives → aborted at the cutoff with the timeout message', ftErr?.code === 'TIMEOUT' && signals[0]?.aborted === true
    && ftErr?.message === "openrouter/free didn't respond in 0.3s — free models are often overloaded. Try again or pick another model.");
  check('free: headers + keepalives are no sign of life', ftErr?.turn === true);
  check('free timeout → no retry, fails fast, listening after', hintRequests.length === 1 && !ftAll.some((m) => m.type === 'retrying') && ft.ms < 1500 && listeningAfter(ftAll, ftErr));
  check('late answer after the cutoff never renders, turn costs $0', !ftAll.some((m) => ['hint-start', 'hint-token', 'hint-end', 'cost'].includes(m.type)));

  hintRequests.length = 0;
  replies.push('503raw', 'ok-usage');
  const f503 = await cutTurn('Free and down?', (m) => m.type === 'error');
  check('free: a retryable 5xx is not retried', hintRequests.length === 1 && !f503.msgs.some((m) => m.type === 'retrying'));

  // Reasoning at 0.1s (alive), visible text only at 0.7s — past the free cutoff.
  streams.push({ steps: [[100, ev1({ choices: [{ delta: { reasoning: 'Let me think' } }] })], [600, content('Here it is.') + ev1({ choices: [], usage: USAGE }) + DONE]] });
  const rt = await cutTurn('Think hard?', (m) => m.type === 'hint-end');
  const rtStart = rt.msgs.find((m) => m.type === 'hint-start');
  const rtTok = rt.msgs.find((m) => m.type === 'hint-token');
  check('free: reasoning then late text → not cut, answer streams', !rt.msgs.some((m) => m.type === 'error') && rtTok?.text === 'Here it is.'
    && rt.msgs.find((m) => m.type === 'hint-end')?.stopReason !== 'error');
  check('first reasoning delta opens the bubble (Thinking…) before the text', !!rtStart && !!rtTok && rtTok.t - rtStart.t >= 400);

  // One reasoning delta, then only keepalives: the stall guard ends the turn.
  hintRequests.length = 0;
  streams.push({ steps: [[50, ev1({ choices: [{ delta: { reasoning: 'Hmm' } }] })], ...keepalives(50)], destroyOnAbort: true });
  const st = await cutTurn('Think and stall?', (m) => m.type === 'error');
  const stErr = st.msgs.find((m) => m.type === 'error');
  check('stall after a reasoning delta → stopped-responding message, bubble closed, no retry', stErr?.code === 'TIMEOUT' && stErr?.turn === true
    && stErr?.message === 'openrouter/free stopped responding. Try again or pick another model.' && st.ms >= 1_000 && st.ms < 2_000
    && st.msgs.find((m) => m.type === 'hint-end')?.stopReason === 'error' && hintRequests.length === 1);

  // A list answer opens with "-": only the bare "-" sentinel is held back.
  streams.push({ steps: [[0, content('-')], [50, content(' item one\n')], [50, content('- item two') + DONE]] });
  const li = await cutTurn('List them?', (m) => m.type === 'hint-end');
  check('an answer starting "- item" streams fully', li.msgs.filter((m) => m.type === 'hint-token').map((m) => m.text).join('') === '- item one\n- item two');

  writeUserLiveAssistPrefs('local', { explicitProvider: 'openrouter', explicitModel: 'google/gemini-3.1-flash-lite' });
  hintRequests.length = 0;
  streams.push({ steps: keepalives(30), destroyOnAbort: true, headersMs: 3_000 });
  const pt = await cutTurn('Paid and slow?', (m) => m.type === 'error');
  const ptErr = pt.msgs.find((m) => m.type === 'error');
  check('paid: no headers → cut at its own cutoff, no free clause, not retried', ptErr?.code === 'TIMEOUT' && pt.ms >= 600 && pt.ms < 1500 && hintRequests.length === 1
    && ptErr?.message === "google/gemini-3.1-flash-lite didn't respond in 0.6s. Try again or pick another model.");
  check('paid timeout records the estimated prompt + frame cost, not $0', pt.msgs.some((m) => m.type === 'cost' && m.usdSession > 0));

  // Silent reasoner (Grok-4, Gemini Pro, Anthropic thinking omitted): headers at once, first text at 1.5× the cutoff.
  streams.push({ steps: [...keepalives(18), [0, content('Done thinking.') + ev1({ choices: [], usage: USAGE }) + DONE]], destroyOnAbort: true });
  const sr = await cutTurn('Paid and pondering?', (m) => m.type === 'hint-end');
  check('paid: headers then silent thinking past the cutoff → not cut, answer streams', !sr.msgs.some((m) => m.type === 'error')
    && sr.msgs.find((m) => m.type === 'hint-token')?.text === 'Done thinking.' && sr.ms >= 900);

  // Silent thinking past the stall window after headers is capped, not endless.
  streams.push({ steps: keepalives(60), destroyOnAbort: true });
  const sl = await cutTurn('Paid and silent forever?', (m) => m.type === 'error');
  check('paid: headers then silence past the stall window → stopped-responding', sl.msgs.find((m) => m.type === 'error')?.message
    === 'google/gemini-3.1-flash-lite stopped responding. Try again or pick another model.' && sl.ms >= 1_000 && sl.ms < 2_000);

  // A retryable 5xx whose ~1s retry wait outlasts the 0.6s cutoff: the timer must not fire during the wait.
  hintRequests.length = 0;
  replies.length = 0; // the free 5xx turn above left its unused 'ok-usage'
  replies.push('503raw', 'ok-usage');
  const pw = await cutTurn('Paid and flaky?', (m) => m.type === 'hint-end');
  check('paid: cutoff does not fire during the retry wait', hintRequests.length === 2 && pw.msgs.some((m) => m.type === 'retrying')
    && !pw.msgs.some((m) => m.type === 'error') && pw.msgs.some((m) => m.type === 'hint-token'));

  // A session error (e.g. Deepgram dropping) while the turn is thinking stays out of the answer bubble.
  const { makeError } = await import('../services/liveAssist/errors.js');
  streams.push({ steps: keepalives(30), destroyOnAbort: true, headersMs: 3_000 });
  const se = cutSent.length;
  cs.submitTextInput('Paid and slow again?');
  await sleep(100);
  (cs as any).sendError(makeError('NETWORK', 'Speech-to-text connection lost.'));
  await waitFor(() => cutSent.slice(se).some((m) => m.type === 'error' && m.code === 'TIMEOUT'));
  const seErrs = cutSent.slice(se).filter((m) => m.type === 'error');
  check('session error during thinking is not tagged as the turn\'s failure; the turn\'s own is', seErrs.length === 2
    && seErrs[0].code === 'NETWORK' && !('turn' in seErrs[0]) && seErrs[1].turn === true);

  streams.push({ steps: [[0, ev1({ choices: [], usage: USAGE }) + DONE]] });
  const em = await cutTurn('Anything?', (m) => m.type === 'error');
  const emErr = em.msgs.find((m) => m.type === 'error');
  check('empty reply → message, turn closed', emErr?.code === 'EMPTY_RESPONSE' && emErr?.message === 'The model sent an empty reply. Try again or pick another model.'
    && !em.msgs.some((m) => m.type === 'hint-start') && listeningAfter(em.msgs, emErr));
  check('desktop shows the empty-reply text', desktopErrors.toUiError('EMPTY_RESPONSE', emErr?.message).body === emErr?.message);
  streams.push({ steps: [[0, content('-') + ev1({ choices: [], usage: USAGE }) + DONE]] });
  const sn = await cutTurn('Nothing to add?', (m) => m.type === 'status' && m.state === 'listening');
  check('"-" sentinel stays silent: no bubble, no error', !sn.msgs.some((m) => ['hint-start', 'hint-token', 'error'].includes(m.type)));

  // The user speaks during the wait: the turn ends quietly, no timeout message, the follow-up answers.
  writeUserLiveAssistPrefs('local', { explicitProvider: 'openrouter', explicitModel: 'openrouter/free' });
  streams.push({ steps: keepalives(20), destroyOnAbort: true }, { steps: [[0, content('Sure.') + DONE]] });
  const us = cutSent.length;
  cs.submitTextInput('Free and slow again?');
  await sleep(100);
  cs.submitTextInput('actually, this instead');
  await waitFor(() => cutSent.slice(us).some((m) => m.type === 'hint-token'));
  await sleep(CUT.free + 200);
  check('speech during the wait → no timeout message, follow-up answers', !cutSent.slice(us).some((m) => m.type === 'error') && cutSent.slice(us).some((m) => m.type === 'hint-token' && m.text === 'Sure.'));
  cs.close();

  // close() mid-turn: the cutoff never fires afterwards.
  const closedSent: any[] = [];
  const cl = new LiveAssistSession({ userId: 'local', send: (m) => closedSent.push(JSON.parse(JSON.stringify(m))) });
  streams.push({ steps: keepalives(20), destroyOnAbort: true });
  cl.submitTextInput('Free and slow, then closed?');
  await sleep(100);
  cl.close();
  await sleep(CUT.free + 300);
  check('close() mid-turn → no timeout sent', !closedSent.some((m) => m.type === 'error'));

  // First-data signal per adapter: reasoning deltas surface as 'reasoning' chunks, never as answer text.
  const { streamHint } = await import('../services/liveAssist/llm/index.js');
  const kinds = async (providerId: string, body: string) => {
    streams.push({ steps: [[0, body]] });
    const out: string[] = [];
    for await (const c of streamHint({ providerId, modelId: 'm', apiKey: 'k', transcripts: [], triggerReason: 'manual', maxOutputTokens: 10 } as any, new AbortController().signal)) {
      out.push(c.type === 'token' ? `token:${c.text}` : c.type);
    }
    return out.filter((k) => k === 'reasoning' || k.startsWith('token:')).join(',');
  };
  const aev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  check('openai-compat: reasoning_content + reasoning_details → reasoning', await kinds('openrouter', ev1({ choices: [{ delta: { reasoning_content: 'x' } }] })
    + ev1({ choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', text: 'y' }] } }] }) + content('Hi') + DONE) === 'reasoning,reasoning,token:Hi');
  check('gemini: thought part → reasoning, not answer text', await kinds('google', ev1({ candidates: [{ content: { parts: [{ text: 'pondering', thought: true }] } }] })
    + ev1({ candidates: [{ content: { parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }] })) === 'reasoning,token:Hi');
  check('anthropic: thinking block start with only a signature_delta → reasoning', await kinds('anthropic', aev('content_block_start', { content_block: { type: 'thinking', thinking: '' } })
    + aev('content_block_delta', { delta: { type: 'signature_delta', signature: 'sig' } }) + aev('content_block_delta', { delta: { type: 'text_delta', text: 'Hi' } }) + aev('message_stop', {})) === 'reasoning,token:Hi');
  check('anthropic: no temperature in the request', !('temperature' in (hintRequests.at(-1)?.body ?? { temperature: 1 })));
  check('anthropic: thinking_delta → reasoning', await kinds('anthropic', aev('content_block_delta', { delta: { type: 'thinking_delta', thinking: 'hmm' } })
    + aev('content_block_delta', { delta: { type: 'text_delta', text: 'Hi' } }) + aev('message_stop', {})) === 'reasoning,token:Hi');

  fs.rmSync(tmp, { recursive: true, force: true });
  if (failed) { console.error(`${failed} live-assist error check(s) failed`); process.exit(1); }
  console.log('live-assist errors smoke OK');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
