// scripts/smoke-channels.ts
// Local channels: pairing codes, the router gate, encrypted config, and Telegram end
// to end (real telegraf long polling against a fake Bot API on loopback, the real
// channel routes behind the local guard). No network:
//   npx tsx scripts/smoke-channels.ts

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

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
        return reply(200, { ok: true, result: { id: 123456789, is_bot: true, first_name: 'Test', username: 'crux_test_bot' } });
      case 'deleteWebhook':
        return reply(200, { ok: true, result: true });
      case 'getUpdates': {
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

const main = async () => {
  await new Promise<void>((r) => fakeBotApi.listen(0, '127.0.0.1', () => r()));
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
    sendMenu: async (_u: string, title: string) => { replies.push(title); },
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
  router.removeAdapter(router.LOCAL_OWNER, 'discord');

  // ── Telegram end to end through the HTTP routes ──
  const manager = await import('../channels/channelManager.js');
  manager.setTelegramApiRootForTests(apiRoot);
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
  const cfgPath = (await import('../channels/channelConfig.js')).channelConfigPath('telegram');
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
  check('status shows paired + name', status.paired === true && status.pairedName === `User${OWNER}`);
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

  // Restart: pairing survives.
  await manager.stopAllChannels();
  await manager.startConfiguredChannels();
  const restarted: any = router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram');
  check('restart: bot running again', !!restarted?.isConnected());
  check('restart: owner still authorized, stranger not', restarted.isAuthorizedSender(String(OWNER)) && !restarted.isAuthorizedSender(String(STRANGER)));

  // Reconnecting with a different token forgets the pairing.
  const del = await call('DELETE', '/api/channels/telegram');
  check('disconnect -> ok, bot stopped', del.status === 200 && !router.getOwnedAdapter(router.LOCAL_OWNER, 'telegram'));
  const after = (await call('GET', '/api/channels/status')).body.telegram;
  check('disconnect forgets token + pairing', after.configured === false && after.paired === false && !fs.readFileSync(cfgPath, 'utf8').includes('secretsEnc'));
  check('unknown channel -> 404', (await call('DELETE', '/api/channels/sms')).status === 404);

  await manager.stopAllChannels();
  await app.close();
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
