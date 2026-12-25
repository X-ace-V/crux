// scripts/smoke-channels.ts
// Local channels: pairing codes, the router gate, encrypted config, and Telegram end
// to end (real telegraf long polling against a fake Bot API on loopback, the real
// channel routes behind the local guard). No network:
//   npx tsx scripts/smoke-channels.ts

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { WebSocketServer } from 'ws';

process.env.CRUX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-channels-'));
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
const waitFor = async (cond: () => boolean, ms = 5000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(25);
  }
  return cond();
};

// ── Fake Telegram Bot API ──
const GOOD_TOKEN = `123456789:${'A'.repeat(35)}`;
const BAD_TOKEN = `987654321:${'B'.repeat(35)}`;
type Sent = { chat_id: string; text: string };
const sent: Sent[] = [];
const updates: any[] = [];
let nextUpdateId = 1;
let deleteWebhookDelayMs = 0;
let getUpdatesCalls = 0;
let getMeHang = false;
let releaseGetMe: (() => void)[] = [];
let msgId = 1;

const fakeBotApi = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    const m = /^\/bot([^/]+)\/(\w+)/.exec(req.url ?? '');
    const reply = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (!m || m[1] !== GOOD_TOKEN) return reply(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    const params = body ? JSON.parse(body) : {};
    switch (m[2]) {
      case 'getMe':
        if (getMeHang) await new Promise<void>((r) => releaseGetMe.push(r));
        return reply(200, { ok: true, result: { id: 123456789, is_bot: true, first_name: 'Test', username: 'crux_test_bot' } });
      case 'deleteWebhook':
        await sleep(deleteWebhookDelayMs);
        return reply(200, { ok: true, result: true });
      case 'getUpdates': {
        getUpdatesCalls++;
        const offset = params.offset ?? 0;
        for (let i = 0; i < 8; i++) {
          const ready = updates.filter((u) => u.update_id >= offset);
          if (ready.length) return reply(200, { ok: true, result: ready });
          await sleep(25);
        }
        return reply(200, { ok: true, result: [] });
      }
      case 'sendMessage':
        sent.push({ chat_id: String(params.chat_id), text: String(params.text) });
        return reply(200, { ok: true, result: { message_id: msgId++, date: 0, chat: { id: params.chat_id, type: 'private' }, text: params.text } });
      default:
        return reply(200, { ok: true, result: true });
    }
  });
});

const pushText = (fromId: number, text: string, chatType = 'private') => {
  updates.push({
    update_id: nextUpdateId++,
    message: {
      message_id: msgId++,
      date: Math.floor(Date.now() / 1000),
      chat: { id: chatType === 'private' ? fromId : -100, type: chatType },
      from: { id: fromId, is_bot: false, first_name: `User${fromId}` },
      text,
      ...(text.startsWith('/') ? { entities: [{ offset: 0, length: text.split(' ')[0].length, type: 'bot_command' }] } : {}),
    },
  });
};
const pushButton = (fromId: number, data: string) => {
  updates.push({
    update_id: nextUpdateId++,
    callback_query: {
      id: String(nextUpdateId),
      from: { id: fromId, is_bot: false, first_name: `User${fromId}` },
      chat_instance: '1',
      data,
      message: { message_id: 1, date: 0, chat: { id: fromId, type: 'private' }, text: 'menu' },
    },
  });
};
const sentTo = (chatId: number) => sent.filter((s) => s.chat_id === String(chatId));

// ── Fake Discord REST + gateway (discord.js gets the gateway URL from REST /gateway/bot) ──
const D_GOOD = `${'M'.repeat(24)}.${'G'.repeat(6)}.${'h'.repeat(27)}`;
const D_BAD = `${'N'.repeat(24)}.${'G'.repeat(6)}.${'h'.repeat(27)}`;
const D_BOT = { id: '900', username: 'crux_discord_bot', discriminator: '0', bot: true, avatar: null, global_name: null };
const dSent: { channel: string; content: string }[] = [];
let dSocket: WebSocket | null = null;
let dSeq = 1;
let dMsgId = 1000;
const fakeDiscord = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const reply = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (req.headers.authorization !== `Bot ${D_GOOD}`) return reply(401, { message: '401: Unauthorized', code: 0 });
    const url = req.url ?? '';
    if (url.startsWith('/api/v10/gateway/bot')) {
      const port = (fakeDiscord.address() as any).port;
      const delay = dGatewayDelayOnce;
      dGatewayDelayOnce = 0;
      if (delay) return void setTimeout(() => reply(200, { url: `ws://127.0.0.1:${port}`, shards: 1, session_start_limit: { total: 1000, remaining: 1000, reset_after: 0, max_concurrency: 1 } }), delay);
      return reply(200, { url: `ws://127.0.0.1:${port}`, shards: 1, session_start_limit: { total: 1000, remaining: 1000, reset_after: 0, max_concurrency: 1 } });
    }
    const ch = /^\/api\/v10\/channels\/(\d+)(\/messages)?/.exec(url);
    if (ch && req.method === 'POST' && ch[2]) {
      const p = body ? JSON.parse(body) : {};
      dSent.push({ channel: ch[1], content: String(p.content ?? '') });
      return reply(200, { id: String(dMsgId++), channel_id: ch[1], author: D_BOT, content: p.content ?? '', timestamp: new Date().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: [], pinned: false, type: 0 });
    }
    if (ch && req.method === 'GET') return reply(200, { id: ch[1], type: 1, recipients: [], last_message_id: null });
    if (url.startsWith('/api/v10/channels/')) return reply(200, {});
    reply(404, { message: 'Unknown', code: 0 });
  });
});
const dGateway = new WebSocketServer({ server: fakeDiscord });
dGateway.on('connection', (sock) => {
  sock.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 }, s: null, t: null }));
  sock.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.op === 1) sock.send(JSON.stringify({ op: 11, d: null, s: null, t: null }));
    if (m.op === 2) {
      // Identify: a real gateway closes 4014 when a privileged intent is off.
      if (dDisallowIntents) return sock.close(4014, 'Disallowed intent(s).');
      dIdentifies++;
      if (dNoReady) return;
      dSocket = sock as unknown as WebSocket;
      dReadySockets.add(sock);
      sock.on('close', () => dReadySockets.delete(sock));
      sock.send(JSON.stringify({ op: 0, t: 'READY', s: dSeq++, d: { v: 10, user: D_BOT, guilds: [], session_id: 's1', resume_gateway_url: `ws://127.0.0.1:${(fakeDiscord.address() as any).port}`, application: { id: '900', flags: 0 } } }));
    }
  });
});
let dDisallowIntents = false;
let dNoReady = false;
let dIdentifies = 0;
let dGatewayDelayOnce = 0;
// Like Discord: every live session of the bot gets each event.
const dReadySockets = new Set<any>();
const dPush = (authorId: string, content: string, guildId?: string) => {
  const d = {
    id: String(dMsgId++), channel_id: guildId ? '7000' : `5${authorId}`,
    author: { id: authorId, username: `duser${authorId}`, discriminator: '0', global_name: null, avatar: null },
    content, timestamp: new Date().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false,
    mentions: [], mention_roles: [], attachments: [], embeds: [], pinned: false, type: 0,
    ...(guildId ? { guild_id: guildId, channel_type: 0 } : { channel_type: 1 }),
  };
  const ev = JSON.stringify({ op: 0, t: 'MESSAGE_CREATE', s: dSeq++, d });
  for (const sock of dReadySockets) sock.send(ev);
};
const dSentTo = (authorId: string) => dSent.filter((s) => s.channel === `5${authorId}`);

const main = async () => {
  await new Promise<void>((r) => fakeBotApi.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => fakeDiscord.listen(0, '127.0.0.1', () => r()));
  const apiRoot = `http://127.0.0.1:${(fakeBotApi.address() as any).port}`;

  // ── Pairing codes (unit) ──
  const pairing = await import('../channels/channelPairing.js');
  const a = pairing.createPairingCode('telegram');
  check('code is 10 chars from the no-look-alike alphabet', /^[A-HJ-NP-Z2-9]{10}$/.test(a.code));
  check('code expires in 10 minutes', Math.abs(a.expiresAt - Date.now() - pairing.PAIRING_CODE_TTL_MS) < 1000);
  check('codes differ', pairing.createPairingCode('telegram').code !== pairing.createPairingCode('telegram').code);
  const c1 = pairing.createPairingCode('telegram').code;
  check('wrong code -> invalid', pairing.redeemPairingCode('telegram', 'u1', 'ABCDEFGHJK') === 'invalid');
  check('right code (lowercase, dashes ok) -> paired', pairing.redeemPairingCode('telegram', 'u2', c1.toLowerCase().replace(/(.{5})/, '$1-')) === 'paired');
  check('same code again -> invalid (single use)', pairing.redeemPairingCode('telegram', 'u3', c1) === 'invalid');
  const c2 = pairing.createPairingCode('telegram').code;
  check('code for another channel does not work', pairing.redeemPairingCode('discord', 'u4', c2) === 'invalid');
  const realNow = Date.now;
  Date.now = () => realNow() + pairing.PAIRING_CODE_TTL_MS + 1000;
  check('expired code -> invalid', pairing.redeemPairingCode('telegram', 'u5', c2) === 'invalid');
  Date.now = realNow;
  const c3 = pairing.createPairingCode('telegram').code;
  for (let i = 0; i < pairing.MAX_ATTEMPTS_PER_SENDER; i++) pairing.redeemPairingCode('telegram', 'brute', 'WRONGWRONG');
  check('sender over the attempt limit -> rate_limited even with the right code', pairing.redeemPairingCode('telegram', 'brute', c3) === 'rate_limited');
  for (let i = 0; i < pairing.MAX_FAILURES_PER_CODE; i++) pairing.redeemPairingCode('telegram', `spray${i}`, 'WRONGWRONG');
  check('code burns after too many wrong guesses', pairing.redeemPairingCode('telegram', 'late', c3) === 'invalid');
  check('parsePairCommand', pairing.parsePairCommand('/pair AB CD') === 'AB CD' && pairing.parsePairCommand('/start@crux_bot XYZ') === 'XYZ' && pairing.parsePairCommand('/start') === null && pairing.parsePairCommand('hello /pair x') === null);
  pairing.clearPairingCode('telegram');

  // ── Router gate (fake adapter) ──
  const router = await import('../channels/channelRouter.js');
  // Never let a test message reach the real agent (it would spawn opencode).
  const agentCalls: string[] = [];
  router.setAgentForTests((m) => { agentCalls.push(m.text); });
  const replies: string[] = [];
  let authorized = false;
  const fake: any = {
    channelType: 'discord',
    ownerCruxUserId: router.LOCAL_OWNER,
    onMessage: null,
    onButtonPress: null,
    initialize: async () => {},
    shutdown: async () => {},
    sendTextMessage: async (_u: string, t: string) => { replies.push(t); },
    sendTypingIndicator: async () => {},
    sendMenu: async (_u: string, title: string, _b?: string, _c?: string, items?: { id: string }[]) => { replies.push([title, ...(items ?? []).map((i) => i.id)].join(' ')); },
    sendFile: async () => {},
    isConnected: () => true,
    isAuthorizedSender: (id: string) => authorized && id === 'owner',
  };
  router.registerAdapter(fake);
  const emit = (id: string, text: string) => fake.onMessage({ channelType: 'discord', channelUserId: id, displayName: id, text, isCommand: true, rawMessageId: `${id}-${Math.random()}`, timestamp: Date.now() });
  emit('owner', '/help');
  emit('stranger', '/help');
  fake.onButtonPress('stranger', 'cmd:help');
  await sleep(500);
  check('router: unauthorized message and button press never handled', replies.length === 0);
  authorized = true;
  emit('stranger', '/help');
  await sleep(300);
  check('router: other sender still dropped', replies.length === 0);
  emit('owner', '/help');
  check('router: authorized sender is handled', await waitFor(() => replies.length > 0));
  emit('owner', '/provider');
  check('/provider with no keys offers the keyless opencode Free models', await waitFor(() => replies.some((r) => /^Switch Provider .*provider:opencode/.test(r))));

  // ── Auto Free default vs a newly saved key vs an explicit /provider choice ──
  {
    const slug = (await import('../auth/localTokenValidator.js')).getLocalIdentity().slug;
    const db = await import('../services/storage/database.js');
    const { createSessionState, globalState } = await import('../state.js');
    const { bindSession } = await import('../channels/pairingStore.js');
    const apiKeys = await import('../services/storage/apiKeys.js');
    const free = await (await import('../routes/models.js')).getOpencodeFreeModels(slug);
    const sid = `channel-smoke-${Date.now()}`;
    await db.runWithUserDb(slug, () => db.createSession(sid, 'sandbox', null, null, slug, 'discord'));
    // What resolveSession leaves behind on a fresh install: the auto-picked Free default.
    const st = createSessionState(sid, 0);
    st.username = slug; st.currentProvider = 'opencode'; st.currentModel = free[0];
    globalState.sessions.set(sid, st);
    await db.runWithUserDb(slug, () => bindSession('discord', 'owner', sid));
    const resolveNow = () => router.resolveChannelChat(st, apiKeys.getAllProviderKeys(slug));
    check('auto default: no key -> opencode Free', (await resolveNow()).provider === 'opencode');
    apiKeys.saveProviderKey('google', 'fake-google-key', slug);
    check('auto Free default re-resolves: a newly saved key wins on the next message', (await resolveNow()).provider === 'google');
    replies.length = 0;
    emit('owner', '/current');
    check('/current shows the provider the next message will use', await waitFor(() => replies.some((r) => /Provider:\* google/.test(r))));
    emit('owner', '/provider opencode');
    check('/provider opencode switches', await waitFor(() => replies.some((r) => /Switched to \*opencode\*/.test(r))));
    check('explicit /provider opencode still wins after a key is saved', st.modelExplicit === true && (await resolveNow()).provider === 'opencode');
    emit('owner', `/model ${free[1] ?? free[0]}`);
    check('/model keeps the choice explicit', await waitFor(() => replies.some((r) => /Switched to model/.test(r))) && st.currentModel === (free[1] ?? free[0]));
    await sleep(100);
    const row = await db.runWithUserDb(slug, () => db.getSession(sid));
    check('explicit choice persisted for /continue (provider, model, flag)', row?.modelExplicit === true && row.provider === 'opencode' && row.model === (free[1] ?? free[0]));
    const sid2 = `channel-smoke-legacy-${Date.now()}`;
    const legacy = await db.runWithUserDb(slug, async () => {
      await db.createSession(sid2, 'sandbox', null, null, slug, 'discord');
      await db.updateSession(sid2, { provider: 'opencode', model: free[0] });
      return db.getSession(sid2);
    });
    check('a row with provider/model but no flag (older rows) is not treated as explicit', legacy?.modelExplicit === false);
    // ── A failed prompt reaches the chat as one plain, redacted message ──
    globalState.channelSessions.set(sid, { channelType: 'discord', channelUserId: 'owner', adapterKey: 'discord', ownerCruxUserId: router.LOCAL_OWNER });
    replies.length = 0;
    st.turnError = 'API key not valid: AIzaSyD-abcdefghijklmnop1234 sk-proj-ZZZZ9999zzzz\n    at Object.<anonymous> (/x/provider.js:1:1)';
    await router.onSessionIdle(st);
    await router.onSessionIdle(st); // opencode can go idle twice for one failure
    check('prompt failure: exactly one chat message with the provider text', replies.length === 1 && /API key not valid/.test(replies[0]));
    check('prompt failure: keys redacted, no stack trace', !/AIza|sk-proj|provider\.js/.test(replies[0]) && /\[redacted\]/.test(replies[0]));
    check('prompt failure: plain words like GOOGLE_GENERATIVE_AI_API_KEY are kept', router.redactKeys('set GOOGLE_GENERATIVE_AI_API_KEY') === 'set GOOGLE_GENERATIVE_AI_API_KEY');
    const keep = (t: string) => router.redactKeys(t, slug) === t;
    check('redaction keeps dated model ids', keep('model claude-haiku-4-5-20251001 not found') && keep('gemini-3.1-pro-preview-06-05 is unavailable'));
    check('redaction keeps ids inside URLs (Zen billing link)', keep('Add a payment method here: https://opencode.ai/workspace/wrk_01JABCDEFGHJKMNPQRSTVWXYZ12/billing'));
    check('redaction still catches an unprefixed key and a prefixed key inside a URL',
      router.redactKeys('bad key 0123456789abcdef0123456789abcdef01234567', slug) === 'bad key [redacted]'
      && router.redactKeys('GET https://x.googleapis.com/v1?key=AIzaSyD-abcdefghijklmnop1234', slug) === 'GET https://x.googleapis.com/v1?key=[redacted]');
    apiKeys.saveProviderKey('openai', 'abcdefghijklmnopqrstuvwxyzABCDEF', slug);
    apiKeys.saveProviderKey('xai', 'ya29.A0b+cDeF/gHiJkLmN.oPqR', slug);
    check('redaction catches the saved key with no digits', router.redactKeys('Incorrect key abcdefghijklmnopqrstuvwxyzABCDEF.', slug) === 'Incorrect key [redacted].');
    check('redaction catches the saved key with .+/ characters', router.redactKeys('token ya29.A0b+cDeF/gHiJkLmN.oPqR rejected', slug) === 'token [redacted] rejected');
    apiKeys.deleteProviderKey('openai', slug);
    apiKeys.deleteProviderKey('xai', slug);
    const hex40 = '0123456789abcdef0123456789abcdef01234567';
    check('redaction: secret-named URL params are redacted, other params and the path kept',
      router.redactKeys(`GET https://api.deepgram.com/v1/listen?api_key=${hex40}&model=nova-3`) === 'GET https://api.deepgram.com/v1/listen?api_key=[redacted]&model=nova-3'
      && router.redactKeys('https://a.io/cb#access_token=shortish.tok/en') === 'https://a.io/cb#access_token=[redacted]'
      && router.redactKeys(`https://a.io/x?token=${hex40}`) === 'https://a.io/x?token=[redacted]');
    check('redaction: a key-like value under any URL param name is redacted', router.redactKeys(`https://a.io/x?q=${hex40}&page=2`) === 'https://a.io/x?q=[redacted]&page=2');
    check('redaction: a URL stops at , ) and quotes, so a key after it is caught',
      router.redactKeys(`url=https://a/v1,key=${hex40}`) === 'url=https://a/v1,key=[redacted]'
      && router.redactKeys(`"https://a/v1" ${hex40}`) === '"https://a/v1" [redacted]'
      && keep('(billing: https://opencode.ai/workspace/wrk_01JABCDEFGHJKMNPQRSTVWXYZ12/billing)'));
    apiKeys.saveProviderKey('openai', 'lm-studio', slug);
    apiKeys.saveProviderKey('xai', 'my-local-endpoint', slug);
    check('redaction: short saved placeholder keys do not blank out ordinary words', keep('Open lm-studio and my-local-endpoint, then load a model'));
    apiKeys.saveProviderKey('openai', 'ab12cd34ef56gh78', slug);
    check('redaction: a saved 16-char key with a digit is still redacted', router.redactKeys('bad ab12cd34ef56gh78!', slug) === 'bad [redacted]!');
    apiKeys.deleteProviderKey('openai', slug);
    apiKeys.deleteProviderKey('xai', slug);
    st.turnError = "The model didn't respond. Last error: Unable to connect";
    await router.onSessionIdle(st);
    check('no-progress stall reaches the chat too', replies.length === 2 && /didn't respond/.test(replies[1]));
    globalState.channelSessions.delete(sid);
    apiKeys.deleteProviderKey('google', slug);
    globalState.sessions.delete(sid);
    await db.runWithUserDb(slug, () => bindSession('discord', 'owner', ''));
  }

  // ── A key saved after the server started is applied by resetting the opencode instance ──
  {
    const { createSessionState } = await import('../state.js');
    const { applyProviderKey } = await import('../services/session/providerKeys.js');
    const calls: string[] = [];
    let busyPolls = 0;
    const ks = createSessionState('channel-smoke-key', 0);
    ks.client = {
      session: { status: async () => { calls.push('status'); return { data: busyPolls-- > 0 ? { s: { type: 'busy' } } : {} }; } },
      auth: { set: async () => { calls.push('auth.set'); } },
      instance: { dispose: async () => { calls.push('dispose'); } },
      event: { subscribe: async () => { calls.push('subscribe'); return { stream: (async function* () {})() }; } },
      mcp: { connect: async () => { calls.push('mcp.connect'); return { data: true }; } },
    } as any;
    ks.liveKeys = new Map([['google', 'k1']]);
    await applyProviderKey(ks, 'google', 'k1');
    check('a key loaded at spawn is not re-applied', calls.length === 0);
    await applyProviderKey(ks, 'google', 'k2');
    await sleep(50);
    check('a newly saved key: auth.set, then instance reset, then events resubscribed', calls.join() === 'status,auth.set,dispose,subscribe');
    await applyProviderKey(ks, 'google', 'k2');
    check('the same key is applied only once', calls.length === 4);
    calls.length = 0;
    busyPolls = 1;
    await applyProviderKey(ks, 'google', 'k3');
    await sleep(50);
    check('a running reply is never cut off: the reset waits for the server to go idle', calls.join() === 'status,status,auth.set,dispose,subscribe');
    calls.length = 0;
    ks.activeMcpIds.add('smoke-mcp');
    await applyProviderKey(ks, 'google', 'k4');
    await sleep(50);
    check('MCPs dropped by the reset are reconnected before events are resubscribed', calls.join() === 'status,auth.set,dispose,mcp.connect,subscribe' && ks.connectedMcpIds.has('smoke-mcp'));
    calls.length = 0;
    await Promise.all([applyProviderKey(ks, 'google', 'k5'), applyProviderKey(ks, 'google', 'k5')]);
    await sleep(50);
    check('two concurrent applies on one server: one auth.set, one reset', calls.join() === 'status,auth.set,dispose,mcp.connect,subscribe');
    calls.length = 0;
    await applyProviderKey(ks, 'google', 'k6', () => { calls.push('resubscribe'); });
    check('a caller-provided resubscribe replaces the default and runs after the MCP reconnect', calls.join() === 'status,auth.set,dispose,mcp.connect,resubscribe');

    // Extension path: its own resubscribe restores the runtime chrome MCP, then its own event stream.
    const { restoreExtensionSession } = await import('../services/browser-extension/extensionSessionManager.js');
    calls.length = 0;
    ks.activeMcpIds.clear();
    Object.assign(ks.client!, {
      mcp: { add: async () => { calls.push('mcp.add'); }, connect: async () => { calls.push('mcp.connect'); return { data: true }; } },
      tool: { ids: async () => ({ data: ['mcp_chrome-browser_chrome_screenshot'] }) },
    });
    (ks.client as any).session.prompt = async () => { calls.push('prompt'); };
    const oldStream = new AbortController();
    ks.eventAbortController = oldStream;
    const extSession = { id: 'channel-smoke-key', opencodeState: ks } as any;
    await applyProviderKey(ks, 'google', 'k7', () => restoreExtensionSession(extSession));
    await sleep(50);
    check('extension: new key applied, chrome MCP re-added, then its event stream resubscribed', calls.join() === 'status,auth.set,dispose,mcp.add,mcp.connect,subscribe' && ks.liveKeys.get('google') === 'k7');
    check('extension: the silent old stream is aborted and the tools are not re-announced', oldStream.signal.aborted && ks.connectedMcpIds.has('chrome-browser'));
  }
  router.removeAdapter(router.LOCAL_OWNER, 'discord');

  // ── Chat provider/model resolution for channel messages ──
  const { getDynamicDefaults, NO_CHAT_PROVIDER_HELP } = await import('../config/modelConfig.js');
  const { getOpencodeFreeModels } = await import('../routes/models.js');
  const free = await getOpencodeFreeModels('smoke');
  check('opencode Free models resolve with no warm session (static fallback)', free.length > 0);
  const fresh = { username: 'smoke', currentProvider: undefined, currentModel: undefined } as any;
  const noKeys = await router.resolveChannelChat(fresh, []);
  check('no keys -> first keyless opencode Free model', noKeys.provider === 'opencode' && noKeys.model === free[0]);
  const keyed = await router.resolveChannelChat(fresh, [{ id: 'deepgram' }, { id: 'google' }]);
  check('saved chat key wins over the Free fallback', keyed.provider === 'google' && !!keyed.model);
  const chosen = await router.resolveChannelChat({ ...fresh, currentProvider: 'opencode', currentModel: free[0], modelExplicit: true }, [{ id: 'google' }]);
  check('explicit /provider or /model choice wins over saved keys', chosen.provider === 'opencode' && chosen.model === free[0]);
  const auto = await router.resolveChannelChat({ ...fresh, currentProvider: 'opencode', currentModel: free[0] }, [{ id: 'google' }]);
  check('an auto-picked current provider is not a choice: saved key wins', auto.provider === 'google');
  const unavailable = getDynamicDefaults(() => [], []);
  check('no keys and no Free models -> unresolved, help text points to Settings → Keys', unavailable.provider === undefined && unavailable.model === undefined
    && /Settings → Keys/.test(NO_CHAT_PROVIDER_HELP) && !/web app/.test(NO_CHAT_PROVIDER_HELP));

  // ── Browser extension: keyless Free path, key precedence, provider errors ──
  {
    const { resolveExtensionChat } = await import('../routes/browser-extension/extensionChat.js');
    const { enginesRoute } = await import('../routes/browser-extension/engines.js');
    const apiKeys = await import('../services/storage/apiKeys.js');
    const ext = 'smoke-ext';
    const keyless = await resolveExtensionChat(ext);
    check('extension act, zero keys: opencode + the first Free model', 'provider' in keyless && keyless.provider === 'opencode' && keyless.model === free[0]);
    const listed: any = await enginesRoute({ authUser: { slug: ext } } as any, {} as any);
    check('extension engines, zero keys: only the opencode Free engine', listed.engines.length === 1 && listed.engines[0].id === 'opencode' && listed.engines[0].models[0].id === free[0]);
    check('extension act: a keyless opencode non-Free model is refused', 'error' in (await resolveExtensionChat(ext, 'opencode', 'not-a-free-model')));
    apiKeys.saveProviderKey('google', 'fake-google-key', ext);
    const keyed = await resolveExtensionChat(ext);
    check('extension act: a saved key wins over Free', 'provider' in keyed && keyed.provider === 'google' && !!keyed.model);
    const picked = await resolveExtensionChat(ext, 'opencode', free[0]);
    check('extension act: an explicit Free pick wins over the saved key', 'provider' in picked && picked.provider === 'opencode' && picked.model === free[0]);
    apiKeys.deleteProviderKey('google', ext);

    const { extensionState } = await import('../services/browser-extension/extensionState.js');
    const { startExtensionEventListener } = await import('../services/browser-extension/extensionEventListener.js');
    const { createSessionState } = await import('../state.js');
    const sent: any[] = [];
    const providerError = { name: 'APIError', data: { message: 'API key not valid. Please pass a valid API key. AIzaSyD-abcdefghijklmnop1234\n    at x (/x/provider.js:1:1)' } };
    const events: any[] = [
      { type: 'message.updated', properties: { info: { id: 'm1', role: 'assistant', error: providerError, time: { completed: 1 } } } },
      { type: 'message.updated', properties: { info: { id: 'm1', role: 'assistant', error: providerError, time: { completed: 1 } } } },
      { type: 'session.error', properties: { error: providerError } },
      { type: 'session.idle', properties: {} },
    ];
    const es = createSessionState('ext-smoke-err', 0);
    es.client = { event: { subscribe: async () => ({ stream: (async function* () { yield* events; })() }) } } as any;
    const extSession: any = {
      id: 'ext-smoke-err', provider: 'google', activeRequestId: 'req-1', streamBuffer: '', messages: [], sdkToDbMessageId: new Map(),
      sseClients: new Set([{ write: (p: string) => { sent.push(JSON.parse(p.slice(6))); } }]),
    };
    extensionState.sessions.set(extSession.id, extSession);
    await startExtensionEventListener(extSession, es);
    const errors = sent.filter((e) => e.type === 'error');
    check('extension provider error: exactly one error reply with the provider text', errors.length === 1 && /API key not valid/.test(errors[0].data.error));
    check('extension provider error: keys redacted, no stack trace', !/AIza|provider\.js/.test(errors[0]?.data.error) && /\[redacted\]/.test(errors[0]?.data.error));
    check('extension provider error: turn ends as error once, busy state released', sent.filter((e) => e.type === 'status').map((e) => e.data.status).join() === 'error' && extSession.activeRequestId === null);
    sent.length = 0;
    let aborted = 0;
    const retry = { type: 'session.status', properties: { sessionID: 'oc-1', status: { type: 'retry', attempt: 1, message: 'Free usage exceeded, subscribe to Go', action: { reason: 'free_tier_limit', title: 'Free limit reached' } } } };
    events.splice(0, events.length, retry, retry, { type: 'session.error', properties: { error: { name: 'AbortError', data: { message: 'aborted' } } } }, { type: 'session.idle', properties: {} });
    es.eventAbortController = null;
    (es.client as any).session = { abort: async () => { aborted++; } };
    extSession.activeRequestId = 'req-2';
    await startExtensionEventListener(extSession, es);
    check('extension: a retry that waiting cannot fix (Free limit) ends the turn with one error and aborts it',
      sent.filter((e) => e.type === 'error').length === 1 && /Free usage exceeded/.test(sent.find((e) => e.type === 'error')?.data.error) && aborted === 1
      && sent.filter((e) => e.type === 'status').map((e) => e.data.status).join() === 'error');
    extensionState.sessions.delete(extSession.id);
  }

  // ── Desktop + channel listener: a retry with an action (Free limit) ends the turn at once ──
  {
    const { createSessionState, globalState } = await import('../state.js');
    const { startEventListener } = await import('../listeners/index.js');
    const { armNoProgressWatchdog, clearNoProgressWatchdog } = await import('../listeners/sessionHandlers.js');
    const retry = (action?: object) => ({ type: 'session.status', properties: { sessionID: 'oc-r', status: { type: 'retry', attempt: 1, message: 'Free usage exceeded, subscribe to Go', ...(action && { action }) } } });
    const action = { reason: 'free_tier_limit', provider: 'opencode', title: 'Free limit reached', link: 'https://opencode.ai/go' };
    const run = async (sid: string, events: any[]) => {
      const rs = createSessionState(sid, 0);
      let aborts = 0;
      rs.client = { session: { abort: async () => { aborts++; return { data: true }; } }, event: { subscribe: async () => ({ stream: (async function* () { yield* events; })() }) } } as any;
      const from = globalState.eventSeq;
      armNoProgressWatchdog(rs);
      await startEventListener(rs);
      await sleep(100);
      const evs = globalState.eventBuffer.filter((e: any) => e.seq > from && e.eventData?.sessionId === sid);
      const out = { rs, aborts, errors: evs.filter((e: any) => e.eventType === 'error') as any[], idles: evs.filter((e: any) => e.eventType === 'session_idle').length };
      clearNoProgressWatchdog(rs);
      return out;
    };
    // Live opencode 1.19.6 order: retry(action), [our abort], assistant message.updated, status idle, session.idle.
    const ended = [{ type: 'message.updated', properties: { info: { id: 'a1', role: 'assistant', time: { completed: 1 } } } }, { type: 'session.status', properties: { status: { type: 'idle' } } }, { type: 'session.idle', properties: {} }];
    const d = await run('desktop-retry-smoke', [retry(action), retry(action), ...ended]);
    check('desktop: retry with an action -> one error with the provider text and link, one abort, one idle',
      d.errors.length === 1 && d.errors[0].eventData.message === 'Free usage exceeded, subscribe to Go https://opencode.ai/go' && d.aborts === 1 && d.idles === 1);
    check('desktop: retry with an action -> busy state released (watchdog off, idle done)', d.rs.noProgressWatchdog === null && !(d.rs as any)._idleSaving);
    const sentToChat: string[] = [];
    router.registerAdapter({ ...fake, channelType: 'whatsapp', sendTextMessage: async (_u: string, t: string) => { sentToChat.push(t); } });
    globalState.channelSessions.set('channel-retry-smoke', { channelType: 'whatsapp', channelUserId: 'owner', adapterKey: 'whatsapp', ownerCruxUserId: router.LOCAL_OWNER });
    const c = await run('channel-retry-smoke', [retry(action), retry(action), ...ended]);
    check('channel: retry with an action -> exactly one chat message, link kept, one abort',
      sentToChat.length === 1 && /Free usage exceeded/.test(sentToChat[0]) && sentToChat[0].includes('https://opencode.ai/go') && c.aborts === 1 && c.idles === 1);
    globalState.channelSessions.delete('channel-retry-smoke');
    router.removeAdapter(router.LOCAL_OWNER, 'whatsapp');
    const t = await run('desktop-backoff-smoke', [retry(), retry()]);
    check('a retry without an action (ordinary backoff) is not aborted or reported', t.aborts === 0 && t.errors.length === 0 && t.idles === 0
      && t.rs.lastRetryError === 'Free usage exceeded, subscribe to Go');

    // Subagent: the Free-limit retry arrives on the CHILD session; the root must be aborted too.
    const runRoot = async (sid: string, events: any[]) => {
      const rs = createSessionState(sid, 0);
      rs.opencodeSession = { id: 'oc-root' } as any;
      const abortIds: string[] = [];
      rs.client = { session: { abort: async ({ path }: any) => { abortIds.push(path.id); return { data: true }; } }, event: { subscribe: async () => ({ stream: (async function* () { yield* events; })() }) } } as any;
      const from = globalState.eventSeq;
      await startEventListener(rs);
      await sleep(100);
      const evs = globalState.eventBuffer.filter((e: any) => e.seq > from && e.eventData?.sessionId === sid);
      return { rs, abortIds: abortIds.sort(), errors: evs.filter((e: any) => e.eventType === 'error').length, idles: evs.filter((e: any) => e.eventType === 'session_idle').length };
    };
    const on = (sessionID: string, ev: any) => ({ ...ev, properties: { ...ev.properties, sessionID } });
    const childIdle = { type: 'session.idle', properties: { sessionID: 'oc-child' } };
    const childError = { type: 'session.error', properties: { sessionID: 'oc-child', error: { name: 'APIError', data: { message: 'child failed' } } } };
    const sub = await runRoot('desktop-subagent-retry-smoke', [on('oc-child', retry(action)), childIdle, on('oc-root', retry(action)), { type: 'session.idle', properties: { sessionID: 'oc-root' } }]);
    check('subagent retry with an action -> root and child aborted once, one error, turn released by the root idle',
      sub.abortIds.join() === 'oc-child,oc-root' && sub.errors === 1 && sub.idles === 1 && !(sub.rs as any)._idleSaving);
    const kid = await runRoot('desktop-child-idle-smoke', [childIdle, childError]);
    check('a child session idle/error does not end the parent turn', kid.idles === 0 && kid.errors === 0 && kid.abortIds.length === 0);
    const chatOut: string[] = [];
    router.registerAdapter({ ...fake, channelType: 'whatsapp', sendTextMessage: async (_u: string, t: string) => { chatOut.push(t); } });
    globalState.channelSessions.set('channel-child-idle-smoke', { channelType: 'whatsapp', channelUserId: 'owner', adapterKey: 'whatsapp', ownerCruxUserId: router.LOCAL_OWNER });
    await runRoot('channel-child-idle-smoke', [childIdle]);
    const chatAfterChild = chatOut.length;
    globalState.channelSessions.delete('channel-child-idle-smoke');
    globalState.channelSessions.set('channel-subagent-retry-smoke', { channelType: 'whatsapp', channelUserId: 'owner', adapterKey: 'whatsapp', ownerCruxUserId: router.LOCAL_OWNER });
    const csub = await runRoot('channel-subagent-retry-smoke', [on('oc-child', retry(action)), childIdle, { type: 'session.idle', properties: { sessionID: 'oc-root' } }]);
    check('channel: a child idle sends nothing; a subagent Free-limit retry ends the turn with exactly one chat message',
      chatAfterChild === 0 && chatOut.length === 1 && /Free usage exceeded/.test(chatOut[0]) && csub.abortIds.join() === 'oc-child,oc-root');
    globalState.channelSessions.delete('channel-subagent-retry-smoke');
    router.removeAdapter(router.LOCAL_OWNER, 'whatsapp');
    const { unrecoverableRetryMessage } = await import('../listeners/sessionHandlers.js');
    check('Go usage limit: the link is not appended when the message already ends with it',
      unrecoverableRetryMessage({ type: 'retry', message: 'Go usage limit reached. Upgrade: https://opencode.ai/go', action: { link: 'https://opencode.ai/go' } }) === 'Go usage limit reached. Upgrade: https://opencode.ai/go');
  }

  // ── Telegram end to end through the HTTP routes ──
  const manager = await import('../channels/channelManager.js');
  manager.setTelegramApiRootForTests(apiRoot);
  manager.setDiscordRestApiForTests(`http://127.0.0.1:${(fakeDiscord.address() as any).port}/api`, 1500);
  const { default: Fastify } = await import('fastify');
  const { guardLocalRequest, LOCAL_SERVER_OPTIONS } = await import('../auth/localRequestGuard.js');
  const { registerChannelRoutes } = await import('../routes/channels.js');
  const port = 47561;
  const app = Fastify(LOCAL_SERVER_OPTIONS);
  await app.register(import('@fastify/rate-limit'), { global: false });
  app.addHook('onRequest', async (req, reply) => { await guardLocalRequest(req, reply, port); });
  registerChannelRoutes(app);
  const install = { authorization: `Bearer ${'a'.repeat(64)}` };
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = install) => {
    const res = await app.inject({ method, url, headers: { host: `127.0.0.1:${port}`, ...headers }, ...(payload ? { payload: payload as any } : {}) });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : {} };
  };

  check('status without install token -> 401', (await call('GET', '/api/channels/status', undefined, {})).status === 401);
  check('connect without install token -> 401', (await call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN }, {})).status === 401);
  const badFormat = await call('POST', '/api/channels/telegram/connect', { botToken: 'not a token' });
  check('malformed token -> 400 with a clear message', badFormat.status === 400 && /bot token/i.test(badFormat.body.error));
  const rejected = await call('POST', '/api/channels/telegram/connect', { botToken: BAD_TOKEN });
  check('token Telegram rejects -> 400 "rejected the bot token"', rejected.status === 400 && /rejected the bot token/.test(rejected.body.error));
  check('rejected token is not saved', (await call('GET', '/api/channels/status')).body.telegram.configured === false);
  check('pairing code before connect -> 400', (await call('POST', '/api/channels/telegram/pairing-code')).status === 400);

  const connected = await call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN });
  check('good token -> connected', connected.status === 200 && connected.body.state === 'connected' && connected.body.botUsername === 'crux_test_bot' && connected.body.paired === false);
  const chCfg = await import('../channels/channelConfig.js');
  const cfgPath = chCfg.channelConfigPath('telegram');
  const onDisk = fs.readFileSync(cfgPath, 'utf8');
  check('bot token is encrypted on disk', !onDisk.includes(GOOD_TOKEN) && !onDisk.includes('A'.repeat(35)) && /secretsEnc/.test(onDisk));

  const adapter: any = router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram');
  const reached: string[] = [];
  const origMsg = adapter.onMessage;
  adapter.onMessage = (m: any) => { reached.push(`${m.channelUserId}:${m.text}`); origMsg(m); };
  const origBtn = adapter.onButtonPress;
  adapter.onButtonPress = (u: string, d: string) => { reached.push(`${u}:btn:${d}`); origBtn(u, d); };

  const STRANGER = 111;
  const OWNER = 222;
  pushText(STRANGER, 'hello');
  check('unpaired chat gets the fixed "not paired" reply', await waitFor(() => sentTo(STRANGER).some((s) => /not paired/.test(s.text))));
  check('unpaired chat never reaches the router', reached.length === 0);

  const code = (await call('POST', '/api/channels/telegram/pairing-code')).body;
  check('pairing code issued for the connected bot', /^[A-HJ-NP-Z2-9]{10}$/.test(code.code) && code.botUsername === 'crux_test_bot');
  pushText(STRANGER, '/pair WRONGWRONG');
  check('wrong code -> "wrong or expired" reply', await waitFor(() => sentTo(STRANGER).some((s) => /wrong or expired/.test(s.text))));

  pushText(OWNER, `/start ${code.code}`);
  check('owner pairs with /start <code>', await waitFor(() => sentTo(OWNER).some((s) => /^Paired with Crux/.test(s.text))));
  const status = (await call('GET', '/api/channels/status')).body.telegram;
  check('status shows paired + name + id', status.paired === true && status.pairedName === `User${OWNER}` && status.pairedId === String(OWNER));
  pushText(333, `/pair ${code.code}`);
  check('used code does not pair a second chat', await waitFor(() => sentTo(333).some((s) => /wrong or expired/.test(s.text))));

  pushText(OWNER, '/help');
  check('paired owner reaches the router', await waitFor(() => reached.includes(`${OWNER}:/help`)));
  check('router answers the paired owner', await waitFor(() => sentTo(OWNER).length >= 2));
  const before = reached.length;
  pushText(STRANGER, '/help');
  pushText(333, 'run rm -rf ~');
  pushButton(STRANGER, 'cmd:help');
  pushText(OWNER, 'hello from a group', 'group');
  await waitFor(() => sentTo(333).length >= 2);
  await sleep(400);
  check('stranger text, stranger button and owner-in-group never reach the router', reached.length === before);

  // Restart: pairing survives, and a leftover email channel config is deleted.
  await manager.stopAllChannels();
  fs.writeFileSync(chCfg.channelFilePath('email-config.json'), '{"secretsEnc":"x"}');
  await manager.startConfiguredChannels();
  check('restart: leftover email channel config deleted', !fs.existsSync(chCfg.channelFilePath('email-config.json')));
  const restarted: any = router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram');
  check('restart: bot running again', !!restarted?.isConnected());
  check('restart: owner still authorized, stranger not', restarted.isAuthorizedSender(String(OWNER)) && !restarted.isAuthorizedSender(String(STRANGER)));

  // Reconnecting with a different token forgets the pairing.
  const del = await call('DELETE', '/api/channels/telegram');
  check('disconnect -> ok, bot stopped', del.status === 200 && !router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram'));
  const after = (await call('GET', '/api/channels/status')).body.telegram;
  check('disconnect forgets token + pairing', after.configured === false && after.paired === false && !fs.readFileSync(cfgPath, 'utf8').includes('secretsEnc'));
  check('unknown channel -> 404', (await call('DELETE', '/api/channels/sms')).status === 404);

  // Orphaned poller repros: Disconnect (or a 2nd Connect) while a bot is still starting.
  const pollerStopped = async () => {
    await sleep(300);
    const n = getUpdatesCalls;
    await sleep(600);
    return getUpdatesCalls === n;
  };
  deleteWebhookDelayMs = 400;
  const c1p = call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN });
  await sleep(150); // connect is now inside the slow deleteWebhook
  const [c1r, d1r] = await Promise.all([c1p, call('DELETE', '/api/channels/telegram')]);
  check('connect then immediate disconnect: both answer (connect cancelled), no poller left', c1r.status === 400 && /stopped while it was starting/.test(c1r.body.error) && d1r.status === 200 && !router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram') && await pollerStopped());
  const twoConnects = [call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN }), call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN })];
  await sleep(150);
  const [, , d2r] = await Promise.all([...twoConnects, call('DELETE', '/api/channels/telegram')]);
  check('two parallel connects then disconnect: no poller left', d2r.status === 200 && !router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram') && await pollerStopped());
  // getMe that never answers (telegraf would wait 500 s): Disconnect and shutdown don't wait for it.
  getMeHang = true;
  const hungConnect = call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN });
  await sleep(200);
  const tDel = Date.now();
  const hungDel = await call('DELETE', '/api/channels/telegram');
  const hungRes = await hungConnect;
  check('hung getMe: disconnect answers at once and cancels the start', hungDel.status === 200 && hungRes.status === 400 && Date.now() - tDel < 2000);
  // A second connect queued behind the hung one is dropped too, not run (and hung) after the disconnect.
  const hungPair = [call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN }), call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN })];
  await sleep(200);
  const tDel2 = Date.now();
  const hungDel2 = await call('DELETE', '/api/channels/telegram');
  const hungPairRes = await Promise.all(hungPair);
  check('hung getMe: parallel connects + disconnect answer at once, both cancelled, no poller', hungDel2.status === 200 && Date.now() - tDel2 < 2000 && hungPairRes.every((r) => r.status === 400) && !router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram') && await pollerStopped());
  const hungConnect2 = call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN });
  await sleep(200);
  const tStop = Date.now();
  await manager.stopAllChannels();
  check('hung getMe: stopAllChannels returns at once', Date.now() - tStop < 2000 && (await hungConnect2).status === 400);
  getMeHang = false;
  releaseGetMe.forEach((r) => r());
  releaseGetMe = [];
  check('hung getMe: the late answer starts no poller and registers nothing', !router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram') && await pollerStopped());
  deleteWebhookDelayMs = 0;
  const reconnect = await call('POST', '/api/channels/telegram/connect', { botToken: GOOD_TOKEN });
  check('config file 0600 in a 0700 dir', reconnect.status === 200 && (fs.statSync(cfgPath).mode & 0o777) === 0o600 && (fs.statSync(path.dirname(cfgPath)).mode & 0o777) === 0o700);
  const pc = await call('POST', '/api/channels/telegram/pairing-code');
  check('cancel pairing code -> ok', (await call('DELETE', '/api/channels/telegram/pairing-code')).status === 200);
  pushText(444, `/pair ${pc.body.code}`);
  check('cancelled code no longer pairs', await waitFor(() => sentTo(444).some((x) => /wrong or expired/.test(x.text))));
  // A directory where the config file should be makes the overwrite fail.
  fs.rmSync(cfgPath);
  fs.mkdirSync(cfgPath);
  fs.writeFileSync(path.join(cfgPath, 'x'), '');
  const wipeFail = await call('DELETE', '/api/channels/telegram');
  fs.rmSync(cfgPath, { recursive: true });
  check('disconnect reports an error when the token cannot be wiped', wipeFail.status === 400 && /couldn't delete/.test(wipeFail.body.error));
  await call('DELETE', '/api/channels/telegram');


  // ── Discord end to end (real discord.js against the fake REST + gateway) ──
  check('discord: malformed token -> 400', (await call('POST', '/api/channels/discord/connect', { botToken: 'nope' })).status === 400);
  const dRejected = await call('POST', '/api/channels/discord/connect', { botToken: D_BAD });
  check('discord: rejected token -> 400 "rejected the bot token", not saved', dRejected.status === 400 && /rejected the bot token/.test(dRejected.body.error) && (await call('GET', '/api/channels/status')).body.discord.configured === false);
  dDisallowIntents = true;
  const dIntents = await call('POST', '/api/channels/discord/connect', { botToken: D_GOOD });
  check('discord: Message Content Intent off -> 400 telling how to turn it on', dIntents.status === 400 && /Message Content Intent/.test(dIntents.body.error));
  dDisallowIntents = false;
  const dConn = await call('POST', '/api/channels/discord/connect', { botToken: `Bot ${D_GOOD}` });
  check('discord: good token (with "Bot " prefix) -> connected', dConn.status === 200 && dConn.body.state === 'connected' && dConn.body.botUsername === 'crux_discord_bot' && dConn.body.paired === false);
  const dCfgPath = chCfg.channelConfigPath('discord');
  check('discord: token encrypted on disk', !fs.readFileSync(dCfgPath, 'utf8').includes(D_GOOD.split('.')[2]) && /secretsEnc/.test(fs.readFileSync(dCfgPath, 'utf8')));
  const dAdapter: any = router.getOwnedAdapter(router.LOCAL_OWNER, 'discord');
  const dReached: string[] = [];
  const dOrig = dAdapter.onMessage;
  dAdapter.onMessage = (m: any) => { dReached.push(`${m.channelUserId}:${m.text}`); dOrig(m); };
  dPush('111', 'hello');
  check('discord: unpaired DM gets "not paired", never reaches the router', await waitFor(() => dSentTo('111').some((x) => /not paired/.test(x.content))) && dReached.length === 0);
  const dCode = (await call('POST', '/api/channels/discord/pairing-code')).body;
  check('discord: pairing code carries bot name + id', /^[A-HJ-NP-Z2-9]{10}$/.test(dCode.code) && dCode.botUsername === 'crux_discord_bot' && dCode.botId === '900');
  dPush('222', `/pair ${dCode.code}`, '42');
  await sleep(300);
  check('discord: /pair in a server is ignored (no reply, not paired)', dSent.every((x) => x.channel !== '7000') && (await call('GET', '/api/channels/status')).body.discord.paired === false);
  dPush('222', `/pair ${dCode.code}`);
  check('discord: owner pairs by DM', await waitFor(() => dSentTo('222').some((x) => /^Paired with Crux/.test(x.content))));
  const dStatus = (await call('GET', '/api/channels/status')).body.discord;
  check('discord: status paired with handle + id', dStatus.paired === true && dStatus.pairedHandle === '@duser222' && dStatus.pairedId === '222');
  dPush('333', `/pair ${dCode.code}`);
  check('discord: used code does not pair another user', await waitFor(() => dSentTo('333').some((x) => /wrong or expired/.test(x.content))));
  dPush('222', '/help');
  check('discord: paired DM reaches the router and gets an answer', await waitFor(() => dReached.includes('222:/help')) && await waitFor(() => dSentTo('222').length >= 2));
  const dBefore = dReached.length;
  dPush('111', '/help');
  dPush('222', 'owner in a server', '42');
  await waitFor(() => dSentTo('111').length >= 2);
  await sleep(300);
  check('discord: stranger DM + owner in a server never reach the router', dReached.length === dBefore);
  // discord.js already drops guild messages it can't resolve; also hit the adapter's own DM-only gate.
  let guildReplied = false;
  await dAdapter.handleMessage({ author: { id: '222', bot: false, username: 'o' }, channel: { type: 0, id: '7000' }, content: '/help', attachments: { size: 0 }, reply: async () => { guildReplied = true; } });
  check('discord: adapter gate drops a resolved server message from the owner, no reply', dReached.length === dBefore && !guildReplied);
  await manager.stopAllChannels();
  await manager.startConfiguredChannels();
  const dRestarted: any = router.getOwnedAdapter(router.LOCAL_OWNER, 'discord');
  check('discord: restart keeps the pairing', !!dRestarted?.isConnected() && dRestarted.isAuthorizedSender('222') && !dRestarted.isAuthorizedSender('111'));
  await call('DELETE', '/api/channels/discord');
  check('discord: disconnect forgets token + pairing', !router.getOwnedAdapter(router.LOCAL_OWNER, 'discord') && !fs.readFileSync(dCfgPath, 'utf8').includes('secretsEnc'));

  // ── Discord: a timed-out connect never leaves a live client behind ──
  // /gateway/bot answers after the READY timeout: the old code's login() went on to connect anyway.
  dGatewayDelayOnce = 2500;
  const dSlow = await call('POST', '/api/channels/discord/connect', { botToken: D_GOOD });
  check('discord: connect timeout -> 400, nothing saved', dSlow.status === 400 && !(await call('GET', '/api/channels/status')).body.discord.configured);
  check('discord: reconnect after a timeout -> connected', (await call('POST', '/api/channels/discord/connect', { botToken: D_GOOD })).status === 200);
  const dCode2 = (await call('POST', '/api/channels/discord/pairing-code')).body.code;
  await sleep(3000); // the stale login's gateway answer has arrived by now
  check('discord: only the current client holds a gateway session', dReadySockets.size === 1);
  dPush('555', `/pair ${dCode2}`);
  check('discord: the stale client does not eat the pairing code', await waitFor(() => dSentTo('555').some((x) => /^Paired with Crux/.test(x.content))) && !dSentTo('555').some((x) => /wrong or expired/.test(x.content)));
  await manager.stopAllChannels();
  check('discord: shutdown closes every gateway session', await waitFor(() => dReadySockets.size === 0 && dGateway.clients.size === 0));
  await call('DELETE', '/api/channels/discord');
  // Gateway that never sends READY: the stopped attempt is closed once @discordjs/ws gives
  // up waiting (its fixed 15 s ready timeout) and reconnects; it never identifies again.
  dNoReady = true;
  const dHung = await call('POST', '/api/channels/discord/connect', { botToken: D_GOOD });
  const idAfter = dIdentifies;
  check('discord: never-READY connect -> 400, then the socket closes', dHung.status === 400 && await waitFor(() => dGateway.clients.size === 0, 25_000));
  await sleep(2000);
  check('discord: never-READY attempt never re-identifies or reopens', dIdentifies === idAfter && dGateway.clients.size === 0);
  dNoReady = false;

  // ── WhatsApp: self-chat gate (no WhatsApp network; the socket is never opened) ──
  const wa = await import('../channels/whatsapp/whatsappService.js');
  const waDir = path.join(process.env.CRUX_DATA_DIR!, 'wa-unit');
  fs.mkdirSync(waDir, { recursive: true });
  fs.writeFileSync(path.join(waDir, 'creds.json'), '{}', { mode: 0o644 });
  wa.lockDown(waDir);
  check('whatsapp: auth dir + its parent 0700, files 0600', (fs.statSync(path.dirname(waDir)).mode & 0o777) === 0o700 && (fs.statSync(waDir).mode & 0o777) === 0o700 && (fs.statSync(path.join(waDir, 'creds.json')).mode & 0o777) === 0o600);
  const waGot: any[] = [];
  const waSvc: any = new wa.WhatsAppService(router.LOCAL_OWNER, waDir);
  waSvc.onMessage = (m: any) => waGot.push(m);
  const SELF = '15551234567@s.whatsapp.net';
  waSvc.connectedAt = Math.floor(Date.now() / 1000) - 60;
  const up = (key: any, text: string, type = 'notify', ts = waSvc.connectedAt + 1) => waSvc.handleUpsert({ type, messages: [{ key, message: { conversation: text }, messageTimestamp: ts }] });
  await up({ id: 'a0', fromMe: true, remoteJid: SELF }, 'before link');
  check('whatsapp: nothing is authorized before the phone is linked', waGot.length === 0 && !waSvc.isAuthorizedSender(SELF));
  waSvc.learnOwnJids({ id: '15551234567:7@s.whatsapp.net', lid: '987654:7@lid', name: 'Me' });
  await up({ id: 'a1', fromMe: true, remoteJid: SELF }, '/help');
  await up({ id: 'a2', fromMe: true, remoteJid: '987654@lid' }, 'via lid');
  check('whatsapp: owner typing in "Message yourself" (pn or lid jid) reaches the agent as the self jid', waGot.length === 2 && waGot.every((m) => m.channelUserId === SELF) && waSvc.isAuthorizedSender(SELF));
  await up({ id: 'b1', fromMe: false, remoteJid: '15550000000@s.whatsapp.net' }, '/help');
  await up({ id: 'b2', fromMe: false, remoteJid: SELF }, 'not from me');
  await up({ id: 'b3', fromMe: true, remoteJid: '15550000000@s.whatsapp.net' }, 'owner chatting with a friend');
  await up({ id: 'b4', fromMe: true, remoteJid: '120363@g.us', participant: SELF }, 'owner in a group');
  await up({ id: 'b5', fromMe: true, remoteJid: 'status@broadcast' }, 'status');
  await up({ id: 'b6', fromMe: true, remoteJid: SELF }, 'history sync', 'append');
  await up({ id: 'b7', fromMe: true, remoteJid: SELF }, 'sent while Crux was offline', 'notify', waSvc.connectedAt - wa.CONNECT_SKEW_GRACE_S - 5);
  check('whatsapp: strangers, owner-to-others, groups, status, history, offline-queue replays all dropped', waGot.length === 2 && !waSvc.isAuthorizedSender('15550000000@s.whatsapp.net'));
  await up({ id: 'b8', fromMe: true, remoteJid: SELF }, 'live, but our clock runs ahead', 'notify', waSvc.connectedAt - 30);
  check('whatsapp: a live message up to the skew grace before connect still reaches the agent', waGot.length === 3);
  waGot.pop();
  const waSent: any[] = [];
  waSvc.socket = { sendMessage: async (_jid: string, content: any) => { waSent.push(content); return { key: { id: 'sent-1' } }; }, ev: { removeAllListeners() {} }, end() {} };
  await waSvc.sendTextMessage(SELF, 'agent reply https://example.com/x');
  let urlFetches = 0;
  await (await import('baileys')).generateWAMessageContent(waSent[0], { getUrlInfo: async () => { urlFetches++; return undefined; } } as any);
  check('whatsapp: replies never build a link preview (no URL fetch)', waSent.length === 1 && waSent[0].linkPreview === null && urlFetches === 0);
  await up({ id: 'sent-1', fromMe: true, remoteJid: SELF }, 'agent reply');
  check('whatsapp: our own reply echoed into the self chat does not loop', waGot.length === 2);
  // Label + placeholder edit on a fake socket that records every sendMessage call.
  const waCalls: any[] = [];
  let waEditFails = false;
  let waNextId = 0;
  waSvc.socket = { sendMessage: async (_jid: string, content: any) => {
    waCalls.push(content);
    if (content.edit && waEditFails) throw new Error('edit refused');
    return { key: { id: `out-${++waNextId}`, fromMe: true, remoteJid: SELF } };
  }, ev: { removeAllListeners() {} }, end() {} };
  const LABEL = `${wa.CRUX_LABEL}\n`;
  const onceLabelled = (t?: string) => !!t && t.startsWith(LABEL) && t.split(wa.CRUX_LABEL).length === 2;
  await waSvc.sendTextMessage(SELF, 'plain reply');
  await waSvc.sendMenu(SELF, 'Pick', 'body', 'x', [{ id: 'm1', title: 'One' }]);
  await waSvc.sendFile(SELF, Buffer.from('x'), 'text/plain', 'a.txt', 'here');
  await waSvc.sendFile(SELF, Buffer.from('x'), 'image/png', 'a.png');
  check('whatsapp: text, menu and file captions carry the Crux label exactly once', waCalls.length === 4 && onceLabelled(waCalls[0].text) && onceLabelled(waCalls[1].text) && onceLabelled(waCalls[2].caption) && waCalls[3].caption === wa.CRUX_LABEL);
  waSvc.pendingMenus.clear();
  waCalls.length = 0;
  void waSvc.sendTextMessage(SELF, '_Thinking..._'); // the router fires status lines without awaiting
  void waSvc.sendTextMessage(SELF, '_Running: bash..._');
  await waSvc.sendTextMessage(SELF, 'final answer');
  const phKey = waCalls[0]?.text === `${LABEL}_Thinking..._` ? { id: 'out-5' } : null;
  check('whatsapp: "Thinking..." is one placeholder; later status and the reply edit it in place', waCalls.length === 3 && !!phKey && waCalls[1].edit?.id === 'out-5' && waCalls[2].edit?.id === 'out-5' && waCalls[2].text === `${LABEL}final answer` && !waCalls.some((c) => c.delete));
  waCalls.length = 0;
  waEditFails = true;
  await waSvc.sendTextMessage(SELF, '_Thinking..._');
  await waSvc.sendTextMessage(SELF, 'final after failed edit');
  check('whatsapp: a failed edit sends the reply normally and deletes the placeholder', waCalls.length === 4 && waCalls[1].edit && !waCalls[2].edit && waCalls[2].text === `${LABEL}final after failed edit` && waCalls[3].delete?.id === 'out-8');
  waEditFails = false;
  waCalls.length = 0;
  await waSvc.sendTextMessage(SELF, '_Thinking..._');
  waSvc.placeholders.set(SELF, waSvc.placeholders.get(SELF).then((p: any) => ({ ...p, sentAt: Date.now() - 20 * 60_000 })));
  await waSvc.sendTextMessage(SELF, 'slow answer');
  check('whatsapp: a placeholder past the edit window is replaced by a new message and deleted', waCalls.length === 3 && !waCalls[1].edit && waCalls[2].delete);
  waCalls.length = 0;
  await waSvc.sendTextMessage(SELF, '_Thinking..._');
  await waSvc.sendTextMessage(SELF, '_Running: webfetch https://example.com/status..._');
  await waSvc.sendTextMessage(SELF, 'edited reply https://example.com/reply');
  let waEditFetches = 0;
  for (const c of waCalls) await (await import('baileys')).generateWAMessageContent(c, { getUrlInfo: async () => { waEditFetches++; return undefined; } } as any);
  check('whatsapp: status lines and the edited reply with URLs never build a link preview', waCalls.length === 3 && waCalls[2].edit && waCalls.every((c) => c.linkPreview === null) && waEditFetches === 0);
  // Socket drops mid-turn: the reply throws before it takes the placeholder, then WhatsApp reconnects.
  waCalls.length = 0;
  await waSvc.sendTextMessage(SELF, '_Thinking..._');
  const waLiveSocket = waSvc.socket;
  const waStaleKey = waCalls[0]?.text === `${LABEL}_Thinking..._` ? `out-${waNextId}` : '';
  waSvc.socket = null;
  check('whatsapp: a reply with no socket throws', await waSvc.sendTextMessage(SELF, 'lost reply').then(() => false, () => true));
  waSvc.socket = waLiveSocket;
  waSvc.handleConnectionUpdate({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 428 } } } }, waLiveSocket);
  clearTimeout(waSvc.reconnectTimer); waSvc.reconnectTimer = null; waSvc.reconnectAttempts = 0;
  waSvc.handleConnectionUpdate({ connection: 'open' }, waLiveSocket);
  waCalls.length = 0;
  await waSvc.sendTextMessage(SELF, '_Thinking..._');
  const waFreshKey = `out-${waNextId}`;
  await waSvc.sendTextMessage(SELF, 'reply after reconnect');
  check('whatsapp: after a reconnect the next turn sends a new placeholder, never edits the old one', !!waStaleKey && waCalls.length === 2 && !waCalls[0].edit && waCalls[1].edit?.id === waFreshKey && !waCalls.some((c) => c.edit?.id === waStaleKey));
  // A placeholder left from a turn before the owner's latest message is not reused (and not left behind).
  waCalls.length = 0;
  await waSvc.sendTextMessage(SELF, '_Thinking..._');
  const waOldKey = `out-${waNextId}`;
  await new Promise((r) => setTimeout(r, 5));
  await up({ id: 'owner-next', fromMe: true, remoteJid: SELF }, 'next question');
  waGot.pop();
  await waSvc.sendTextMessage(SELF, '_Thinking..._');
  const waNewKey = `out-${waNextId - 1}`; // the old one's delete came after it
  await waSvc.sendTextMessage(SELF, 'reply to the next question');
  check('whatsapp: a placeholder older than the owner\'s latest message is deleted, not reused', waCalls.length === 4 && !waCalls[1].edit && waCalls[2].delete?.id === waOldKey && waCalls[3].edit?.id === waNewKey && !waCalls.some((c) => c.edit?.id === waOldKey));
  waSvc.stopLivenessProbe();
  const waGotBefore = waGot.length;
  await up({ id: 'out-1', fromMe: true, remoteJid: SELF }, `${LABEL}plain reply`);
  await up({ id: 'unknown-id', fromMe: true, remoteJid: SELF }, `${LABEL}reply sent before a restart`);
  await up({ id: 'own-1', fromMe: true, remoteJid: SELF }, '/help');
  check('whatsapp: labelled messages we sent never reach the agent; the owner\'s commands still do', waGot.length === waGotBefore + 1 && waGot.at(-1).isCommand && waGot.at(-1).text === '/help');
  await waSvc.shutdown();
  // Close handling on a stub socket (never opened): fatal codes stop, transient drops retry.
  const waErrors: string[] = [];
  const waClose: any = new wa.WhatsAppService(router.LOCAL_OWNER, path.join(process.env.CRUX_DATA_DIR!, 'wa-close'), { onStatus: (_s, e) => waErrors.push(e ?? '') });
  const closeWith = (statusCode: number) => {
    const stub = { ev: { removeAllListeners() {} }, end() {} };
    waClose.socket = stub;
    waClose.handleConnectionUpdate({ connection: 'close', lastDisconnect: { error: { output: { statusCode } } } }, stub);
  };
  waClose.waVersionIsLatest = true;
  closeWith(405);
  check('whatsapp: 405 with a live-looked-up version stops retrying and says to update Crux', waClose.reconnectTimer === null && waClose.reconnectAttempts === 0 && /Update Crux/.test(waErrors[0] ?? ''));
  for (const code of [403, 411]) closeWith(code);
  check('whatsapp: 403/411 also stop retrying with an error', waClose.reconnectTimer === null && waErrors.length === 3);
  for (const code of [428, 500]) {
    closeWith(code);
    check(`whatsapp: ${code} schedules a reconnect, no error`, waClose.reconnectTimer !== null && waClose.reconnectAttempts === 1 && waErrors.length === 3);
    clearTimeout(waClose.reconnectTimer); waClose.reconnectTimer = null; waClose.reconnectAttempts = 0;
  }
  waClose.waVersionIsLatest = false;
  closeWith(405);
  check('whatsapp: 405 on the baked-in fallback version (lookup failed) retries, no error', waClose.reconnectTimer !== null && waClose.reconnectAttempts === 1 && waErrors.length === 3);
  clearTimeout(waClose.reconnectTimer);
  check('whatsapp: qr without install token -> 401', (await call('GET', '/api/channels/whatsapp/qr', undefined, {})).status === 401);
  check('whatsapp: qr before connect -> disabled', (await call('GET', '/api/channels/whatsapp/qr')).body.status === 'disabled');
  const waAuth = (await import('../config.js')).getUserPaths((await import('../auth/localTokenValidator.js')).getLocalIdentity().slug).whatsappAuthDir;
  fs.mkdirSync(waAuth, { recursive: true });
  fs.writeFileSync(path.join(waAuth, 'creds.json'), '{}');
  chCfg.saveChannelConfig('whatsapp', { pub: { phone: '15551234567', name: 'Me' }, secrets: {} });
  const waStatus = (await call('GET', '/api/channels/status')).body.whatsapp;
  check('whatsapp: status lists the linked phone', waStatus?.configured === true && waStatus.phone === '15551234567');
  check('whatsapp: disconnect wipes the auth dir + config', (await call('DELETE', '/api/channels/whatsapp')).status === 200 && !fs.existsSync(waAuth) && !chCfg.loadChannelConfig('whatsapp'));

  check('no test message reached the agent', agentCalls.length === 0);
  await manager.stopAllChannels();
  await app.close();
  dGateway.close();
  fakeDiscord.close();
  fakeBotApi.close();
  fs.rmSync(process.env.CRUX_DATA_DIR!, { recursive: true, force: true });
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll channel checks passed');
  // Importing the router pulls in session/opencode modules that keep timers.
  process.exit(failed ? 1 : 0);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
