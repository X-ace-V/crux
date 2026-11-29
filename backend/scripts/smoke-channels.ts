// scripts/smoke-channels.ts
// Local channels: pairing codes, the router gate, encrypted config, and Telegram end
// to end (real telegraf long polling against a fake Bot API on loopback, the real
// channel routes behind the local guard). No network:
//   npx tsx scripts/smoke-channels.ts

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import tls from 'tls';
import { execFileSync } from 'child_process';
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

// ── Fake IMAP + SMTP (implicit TLS, self-signed cert made here) ──
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
const tlsOpts = { key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) };
const E_OWNER = 'me@example.com';
const E_PASS = 'pw-good';
type Mail = { uid: number; from: string; src: string };
const mailbox: Mail[] = [];
const sentBox: Mail[] = [];
const flagged: number[] = [];
const fullFetched: number[] = [];
const imapConns = new Set<tls.TLSSocket>();
let nextUid = 1;
const mkMail = (o: { from: string; id: string; subject?: string; text: string; extra?: string }) =>
  `${o.extra ?? ''}From: ${o.from}\r\nTo: ${E_OWNER}\r\nSubject: ${o.subject ?? 'hi'}\r\nMessage-ID: <${o.id}>\r\nDate: Mon, 1 Jan 2024 00:00:00 +0000\r\n\r\n${o.text}\r\n`;
const addMail = (from: string, src: string) => {
  mailbox.push({ uid: nextUid++, from, src });
  for (const c of imapConns) c.write(`* ${mailbox.length} EXISTS\r\n`);
};
const addSent = (src: string) => { sentBox.push({ uid: sentBox.length + 1, from: E_OWNER, src }); };
const inSet = (set: string, uid: number, box: Mail[]) => set.split(',').some((part) => {
  const [a, b] = part.split(':');
  const max = Math.max(...box.map((m) => m.uid), 0);
  const lo = Number(a);
  const hi = b === undefined ? lo : b === '*' ? Math.max(max, lo) : Number(b);
  return uid >= Math.min(lo, hi) && uid <= Math.max(lo, hi);
});
const fakeImap = tls.createServer(tlsOpts, (sock) => {
  let buf = '';
  let idleTag = '';
  let box = mailbox;
  sock.write('* OK [CAPABILITY IMAP4rev1 IDLE UIDPLUS SPECIAL-USE] fake ready\r\n');
  sock.on('close', () => imapConns.delete(sock));
  sock.on('error', () => {});
  sock.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (idleTag && /^DONE$/i.test(line)) { sock.write(`${idleTag} OK IDLE done\r\n`); idleTag = ''; continue; }
      const [tag, ...rest] = line.split(' ');
      const cmd = (rest[0] ?? '').toUpperCase();
      const ok = (t = 'done') => sock.write(`${tag} OK ${t}\r\n`);
      if (cmd === 'CAPABILITY') { sock.write('* CAPABILITY IMAP4rev1 IDLE UIDPLUS SPECIAL-USE\r\n'); ok(); }
      else if (cmd === 'LOGIN') {
        const args = [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].slice(2).map((m) => m[1] ?? m[2]);
        if (args[0] === E_OWNER && args[1] === E_PASS) ok('logged in');
        else sock.write(`${tag} NO [AUTHENTICATIONFAILED] bad login\r\n`);
      } else if (cmd === 'SELECT' || cmd === 'EXAMINE') {
        const inbox = /^"?INBOX"?$/i.test(rest.slice(1).join(' '));
        box = inbox ? mailbox : sentBox;
        if (inbox) imapConns.add(sock); else imapConns.delete(sock);
        sock.write(`* ${box.length} EXISTS\r\n* 0 RECENT\r\n* FLAGS (\\Seen)\r\n* OK [UIDVALIDITY ${inbox ? 7 : 8}] v\r\n* OK [UIDNEXT ${inbox ? nextUid : sentBox.length + 1}] n\r\n`);
        ok(cmd === 'EXAMINE' ? '[READ-ONLY] examined' : '[READ-WRITE] selected');
      } else if (cmd === 'LIST') {
        // Sent folder found only by its \Sent special-use flag (the name matches no fallback).
        const pattern = /"([^"]*)"$/.exec(line)?.[1];
        if (pattern === '') sock.write('* LIST (\\Noselect) "/" ""\r\n');
        if (pattern === '*' || pattern === 'INBOX') sock.write('* LIST (\\HasNoChildren) "/" "INBOX"\r\n');
        if (pattern === '*') sock.write('* LIST (\\HasNoChildren \\Sent) "/" "Outbox Copies"\r\n');
        ok();
      } else if (cmd === 'UID' && /^SEARCH$/i.test(rest[1] ?? '')) {
        const want = /HEADER MESSAGE-ID "?([^"\s]+)"?/i.exec(line)?.[1]?.toLowerCase() ?? '';
        const hits = box.filter((m) => want && (/^message-id:(.*)$/im.exec(m.src)?.[1] ?? '').toLowerCase().includes(want)).map((m) => m.uid);
        sock.write(`* SEARCH${hits.map((u) => ` ${u}`).join('')}\r\n`);
        ok();
      } else if (cmd === 'IDLE') { idleTag = tag; sock.write('+ idling\r\n'); }
      else if (cmd === 'LOGOUT') { sock.write(`* BYE bye\r\n`); ok(); sock.end(); }
      else if (cmd === 'UID' && /^(FETCH|STORE)$/i.test(rest[1] ?? '')) {
        const set = rest[2];
        const items = rest.slice(3).join(' ').toUpperCase();
        box.forEach((m, idx) => {
          if (!inSet(set, m.uid, box)) return;
          if (/^STORE$/i.test(rest[1])) { flagged.push(m.uid); sock.write(`* ${idx + 1} FETCH (UID ${m.uid} FLAGS (\\Seen))\r\n`); return; }
          if (items.includes('HEADER.FIELDS')) {
            const fields = /HEADER\.FIELDS \(([^)]*)\)/.exec(items)?.[1] ?? '';
            const ar = m.src.split('\r\n\r\n')[0].split('\r\n').filter((l) => fields.split(' ').includes(l.split(':')[0].toUpperCase())).map((l) => `${l}\r\n`).join('') + '\r\n';
            sock.write(`* ${idx + 1} FETCH (UID ${m.uid} BODY[HEADER.FIELDS (${fields})] {${Buffer.byteLength(ar)}}\r\n${ar})\r\n`);
          } else if (items.includes('BODY')) {
            if (box === mailbox) fullFetched.push(m.uid);
            sock.write(`* ${idx + 1} FETCH (UID ${m.uid} BODY[] {${Buffer.byteLength(m.src)}}\r\n${m.src})\r\n`);
          } else {
            // Like a real server: envelope From = every address in the first From header.
            const addrs = (/^from:(.*)$/im.exec(m.src)?.[1] ?? m.from).match(/[\w.+-]+@[\w.-]+/g) ?? [];
            const env = `(${addrs.map((a) => `(NIL NIL "${a.split('@')[0]}" "${a.split('@')[1]}")`).join('')})`;
            sock.write(`* ${idx + 1} FETCH (UID ${m.uid} ENVELOPE ("Mon, 1 Jan 2024 00:00:00 +0000" "hi" ${env} ${env} ${env} ((NIL NIL "me" "example.com")) NIL NIL NIL "${/^message-id:\s*(\S+)/im.exec(m.src)?.[1] ?? ''}"))\r\n`);
          }
        });
        ok();
      } else ok();
    }
  });
});
type SmtpMsg = { from: string; rcpt: string[]; data: string };
const smtpSent: SmtpMsg[] = [];
const fakeSmtp = tls.createServer(tlsOpts, (sock) => {
  let buf = '';
  let cur: SmtpMsg = { from: '', rcpt: [], data: '' };
  let inData = false;
  sock.on('error', () => {});
  sock.write('220 fake ESMTP\r\n');
  sock.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (inData) {
        if (line === '.') { inData = false; smtpSent.push(cur); cur = { from: '', rcpt: [], data: '' }; sock.write('250 queued\r\n'); }
        else cur.data += `${line}\r\n`;
        continue;
      }
      const verb = line.split(' ')[0].toUpperCase();
      if (verb === 'EHLO') sock.write('250-fake\r\n250 AUTH PLAIN\r\n');
      else if (verb === 'AUTH') {
        const [, user, pass] = Buffer.from(line.split(' ')[2] ?? '', 'base64').toString().split('\0');
        sock.write(user === E_OWNER && pass === E_PASS ? '235 ok\r\n' : '535 bad credentials\r\n');
      } else if (verb === 'MAIL') { cur.from = line; sock.write('250 ok\r\n'); }
      else if (verb === 'RCPT') { cur.rcpt.push(/<([^>]+)>/.exec(line)?.[1] ?? ''); sock.write('250 ok\r\n'); }
      else if (verb === 'DATA') { inData = true; sock.write('354 go\r\n'); }
      else if (verb === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
      else sock.write('250 ok\r\n');
    }
  });
});

const main = async () => {
  await new Promise<void>((r) => fakeBotApi.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => fakeDiscord.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => fakeImap.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => fakeSmtp.listen(0, '127.0.0.1', () => r()));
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
  const dCfgPath = (await import('../channels/channelConfig.js')).channelConfigPath('discord');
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

  // ── Email: spoof rule (unit; the Sent-mailbox half is tested end to end below) ──
  const { authVerdict, topAuthResults } = await import('../channels/email/emailParse.js');
  const ar = (headers: string) => authVerdict(topAuthResults(`${headers}From: ${E_OWNER}\r\n`), 'example.com');
  check('email auth: no Authentication-Results -> none (needs the Sent check)', ar('') === 'none');
  check('email auth: dmarc=pass aligned -> pass', ar('Authentication-Results: mx.example.com; dmarc=pass header.from=example.com\r\n') === 'pass');
  check('email auth: dkim=pass aligned (header.i=@example.com, folded header) -> pass', ar('Authentication-Results: mx.example.com;\r\n dkim=pass header.i=@example.com header.s=x; spf=fail smtp.mailfrom=a@evil.com\r\n') === 'pass');
  check('email auth: spf=pass on a sub-domain of From -> none (only From or its parent aligns)', ar('Authentication-Results: mx.example.com; spf=pass (ok) smtp.mailfrom=bounce@mail.example.com\r\n') === 'none');
  check('email auth: From on a subdomain, dkim d= its parent -> pass', authVerdict(topAuthResults('Authentication-Results: mx; dkim=pass header.d=example.com\r\n'), 'mail.example.com') === 'pass');
  check('email auth: quoted local part is fine', ar('Authentication-Results: mx; spf=pass smtp.mailfrom="john doe"@example.com\r\n') === 'pass');
  check('email auth: header.d=com (one label) never aligns', authVerdict(topAuthResults('Authentication-Results: mx; dkim=pass header.d=com\r\n'), 'gmail.com') === 'none');
  check('email auth: results injected via a quoted local part + comment are ignored', ar('Authentication-Results: mx; spf=pass (mx: domain of "a;dkim=pass header.d=example.com x"@evil.com designates 1.2.3.4) smtp.mailfrom="a;dkim=pass header.d=example.com x"@evil.com; dmarc=none\r\n') === 'none');
  check('email auth: results injected via a quoted header.i are ignored', ar('Authentication-Results: mx; dkim=pass header.i="x;spf=pass smtp.mailfrom=example.com y"@evil.com\r\n') === 'none');
  check('email auth: nested comment with a fake result is ignored', ar('Authentication-Results: mx; spf=neutral (a (b) ; dkim=pass header.d=example.com ) smtp.mailfrom=x@evil.com\r\n') === 'none');
  check('email auth: dkim+spf pass for ANOTHER domain -> none', ar('Authentication-Results: mx.example.com; dkim=pass header.d=evil.com; spf=pass smtp.mailfrom=x@evil.com\r\n') === 'none');
  check('email auth: dmarc=fail -> fail even with aligned dkim', ar('Authentication-Results: mx; dkim=pass header.d=example.com; dmarc=fail header.from=example.com\r\n') === 'fail');
  check('email auth: only the topmost header counts (forged lower pass)', ar('Authentication-Results: mx.example.com; spf=fail smtp.mailfrom=x@evil.com\r\nAuthentication-Results: mx.example.com; dkim=pass header.d=example.com\r\n') === 'none');
  const { isAutomated } = await import('../channels/email/emailParse.js');
  const { simpleParser } = await import('mailparser');
  check('email: List-Id / List-Unsubscribe mail counts as automated', isAutomated(await simpleParser('List-Id: <news.example.com>\r\nFrom: a@example.com\r\n\r\nx\r\n')) && isAutomated(await simpleParser('List-Unsubscribe: <mailto:u@example.com>\r\nFrom: a@example.com\r\n\r\nx\r\n')) && !isAutomated(await simpleParser('From: a@example.com\r\n\r\nx\r\n')));
  check('email auth: lookalike domain notexample.com is not aligned', ar('Authentication-Results: mx; dkim=pass header.d=notexample.com\r\n') === 'none');

  // ── Email end to end: real imapflow + nodemailer against the fakes ──
  manager.setEmailTlsForTests({ rejectUnauthorized: false });
  const imapPort = (fakeImap.address() as any).port;
  const smtpPort = (fakeSmtp.address() as any).port;
  const closedPort = await new Promise<number>((r) => { const t = http.createServer().listen(0, '127.0.0.1', () => { const p = (t.address() as any).port; t.close(() => r(p)); }); });
  const eBody = (o: Record<string, unknown> = {}) => ({ address: E_OWNER, password: E_PASS, imapHost: '127.0.0.1', imapPort, smtpHost: '127.0.0.1', smtpPort, ...o });
  const chCfg = await import('../channels/channelConfig.js');
  const eCfgPath = chCfg.channelConfigPath('email');
  const eSeenPath = chCfg.channelFilePath('email-seen.json');
  addMail(E_OWNER, mkMail({ from: E_OWNER, id: 'old-1@example.com', text: '/help' }));
  check('email: bad address -> 400', (await call('POST', '/api/channels/email/connect', eBody({ address: 'nope' }))).status === 400);
  check('email: host with a scheme -> 400', (await call('POST', '/api/channels/email/connect', eBody({ imapHost: 'https://imap.x.com' }))).status === 400);
  const eDown = await call('POST', '/api/channels/email/connect', eBody({ smtpPort: closedPort }));
  check('email: unreachable SMTP -> clean 400', eDown.status === 400 && /SMTP server refused/.test(eDown.body.error));
  const eDownI = await call('POST', '/api/channels/email/connect', eBody({ imapPort: closedPort }));
  check('email: unreachable IMAP -> clean 400', eDownI.status === 400 && /IMAP server refused/.test(eDownI.body.error));
  const eBadPw = await call('POST', '/api/channels/email/connect', eBody({ password: 'wrong' }));
  check('email: failed connect with nothing saved leaves the channel off', (await call('GET', '/api/channels/status')).body.email?.state === 'off');
  check('email: wrong password -> 400 "rejected the login", nothing saved', eBadPw.status === 400 && /rejected the login/.test(eBadPw.body.error) && (!fs.existsSync(eCfgPath) || !fs.readFileSync(eCfgPath, 'utf8').includes('secretsEnc')));
  const eOk = await call('POST', '/api/channels/email/connect', eBody({ allowlist: [] }));
  check('email: connect -> 200 connected, allowlist defaults to the address', eOk.status === 200 && eOk.body.state === 'connected' && eOk.body.address === E_OWNER && eOk.body.allowlist?.join() === E_OWNER);
  const eRaw = fs.readFileSync(eCfgPath, 'utf8');
  check('email: password encrypted on disk, config + seen file 0600', !eRaw.includes(E_PASS) && eRaw.includes('secretsEnc') && (fs.statSync(eCfgPath).mode & 0o777) === 0o600 && (fs.statSync(eSeenPath).mode & 0o777) === 0o600);
  const eAdapter: any = router.getOwnedAdapter(router.LOCAL_OWNER, 'email');
  const eReached: string[] = [];
  const eOrig = eAdapter.onMessage;
  eAdapter.onMessage = (m: any) => { eReached.push(m.text); eOrig(m); };
  await sleep(300);
  check('email: mail that was already in the inbox is not processed', eReached.length === 0 && smtpSent.length === 0);
  addMail('stranger@other.com', mkMail({ from: 'stranger@other.com', id: 's1@other.com', text: '/help' }));
  const strangerUid = nextUid - 1;
  addMail(E_OWNER, mkMail({ from: E_OWNER, id: 'spoof@evil.com', text: '/help', extra: 'Authentication-Results: mx.example.com; spf=pass smtp.mailfrom=x@evil.com; dkim=pass header.d=evil.com\r\n' }));
  await sleep(600);
  check('email: stranger + spoofed owner never reach the router, no reply sent', eReached.length === 0 && smtpSent.length === 0);
  check('email: stranger mail never downloaded or flagged', !fullFetched.includes(strangerUid) && !flagged.includes(strangerUid));
  // Spoofing: From = owner, no Authentication-Results, nothing in Sent.
  addMail(E_OWNER, mkMail({ from: E_OWNER, id: 'forged-1@example.com', text: '/help' }));
  const forgedUid = nextUid - 1;
  // dmarc=fail is dropped even though Sent holds the same mail.
  const dmarcFail = mkMail({ from: E_OWNER, id: 'dfail@example.com', text: '/help' });
  addSent(dmarcFail);
  addMail(E_OWNER, `Authentication-Results: mx.example.com; dmarc=fail header.from=example.com\r\n${dmarcFail}`);
  // Message-ID copied from a real Sent mail, new body: dropped.
  addSent(mkMail({ from: E_OWNER, id: 'real-1@example.com', text: 'lunch at noon?' }));
  addMail(E_OWNER, mkMail({ from: E_OWNER, id: 'real-1@example.com', text: '/help' }));
  // Ambiguous From (two addresses, or two From headers), even with a passing header.
  const pass = 'Authentication-Results: mx.example.com; dmarc=pass header.from=example.com\r\n';
  addMail(E_OWNER, mkMail({ from: `${E_OWNER}, evil@evil.com`, id: 'multi-1@example.com', text: '/help', extra: pass }));
  addMail(E_OWNER, mkMail({ from: E_OWNER, id: 'multi-2@example.com', text: '/help', extra: pass }).replace(/^(From: .*\r\n)/m, '$1From: evil@evil.com\r\n'));
  const multiUid = nextUid - 1;
  await sleep(800);
  check('email: two From addresses or two From headers dropped before the body is fetched', !fullFetched.includes(multiUid) && !fullFetched.includes(multiUid - 1));
  check('email: spoofed owner (no auth, not in Sent) dropped without downloading the body, no reply', eReached.length === 0 && smtpSent.length === 0 && !fullFetched.includes(forgedUid) && !flagged.includes(forgedUid));
  check('email: dmarc=fail dropped even when in Sent; copied Message-ID with another body dropped', eReached.length === 0 && smtpSent.length === 0);
  // Self-sent mail without Authentication-Results (Gmail) passes via its Sent copy.
  const own1 = mkMail({ from: `Me <${E_OWNER}>`, id: 'own-1@example.com', subject: 'Status', text: '/help' });
  addSent(own1);
  addMail(E_OWNER, own1);
  check('email: owner mail reaches the router and gets a reply to the owner only', await waitFor(() => eReached.length === 1 && smtpSent.length >= 1) && smtpSent.every((m) => m.rcpt.join() === E_OWNER));
  const reply = smtpSent[0]?.data ?? '';
  check('email: reply is threaded and marked Auto-Submitted', /In-Reply-To: <own-1@example.com>/i.test(reply) && /Auto-Submitted: auto-replied/i.test(reply) && /Subject: Re: Status/.test(reply));
  const sentBefore = smtpSent.length;
  addMail(E_OWNER, reply.replace(/\r\n\.\./g, '\r\n.'));
  addMail(E_OWNER, mkMail({ from: E_OWNER, id: 'own-2@example.com', text: '/help', extra: 'Authentication-Results: mx.example.com; dkim=pass header.i=@example.com\r\n' }));
  check('email: aligned-auth owner mail processed, own reply landing in the inbox is not (no loop)', await waitFor(() => eReached.length === 2) && (await sleep(300), eReached.length === 2));
  addMail(E_OWNER, mkMail({ from: E_OWNER, id: 'own-3@example.com', text: '/help', extra: 'Authentication-Results: mx.example.com; dmarc=pass header.from=example.com\r\n' }));
  check('email: dmarc=pass owner mail processed', await waitFor(() => eReached.length === 3));
  await waitFor(() => smtpSent.length >= sentBefore + 2);
  const sentAfter = smtpSent.length;
  const seenDisk = JSON.parse(fs.readFileSync(eSeenPath, 'utf8'));
  check('email: processed ids + watermark persisted', seenDisk.lastSeenUid === nextUid - 1 && seenDisk.ids.includes('own-1@example.com') && seenDisk.ids.includes('own-2@example.com'));
  await manager.stopAllChannels();
  await manager.startConfiguredChannels();
  const eRestarted: any = router.getOwnedAdapter(router.LOCAL_OWNER, 'email');
  await sleep(500);
  check('email: restart reconnects and reprocesses nothing', !!eRestarted?.isConnected() && smtpSent.length === sentAfter);
  // Watermark lost but ids kept (e.g. a mailbox rebuilt with the same UIDVALIDITY): ids still stop a replay.
  await manager.stopAllChannels();
  fs.writeFileSync(eSeenPath, JSON.stringify({ ...seenDisk, lastSeenUid: 1 }));
  await manager.startConfiguredChannels();
  await sleep(600);
  check('email: seen Message-IDs stop a replay when the UID watermark is behind', smtpSent.length === sentAfter);
  await call('DELETE', '/api/channels/email');
  check('email: disconnect forgets password + seen ids', !router.getOwnedAdapter(router.LOCAL_OWNER, 'email') && !fs.readFileSync(eCfgPath, 'utf8').includes('secretsEnc') && !fs.existsSync(eSeenPath));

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
  await up({ id: 'b7', fromMe: true, remoteJid: SELF }, 'sent while Crux was offline', 'notify', waSvc.connectedAt - 5);
  check('whatsapp: strangers, owner-to-others, groups, status, history, offline-queue replays all dropped', waGot.length === 2 && !waSvc.isAuthorizedSender('15550000000@s.whatsapp.net'));
  waSvc.socket = { sendMessage: async () => ({ key: { id: 'sent-1' } }), ev: { removeAllListeners() {} }, end() {} };
  await waSvc.sendTextMessage(SELF, 'agent reply');
  await up({ id: 'sent-1', fromMe: true, remoteJid: SELF }, 'agent reply');
  check('whatsapp: our own reply echoed into the self chat does not loop', waGot.length === 2);
  await waSvc.shutdown();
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
  fakeImap.close();
  fakeSmtp.close();
  fs.rmSync(certDir, { recursive: true, force: true });
  fs.rmSync(process.env.CRUX_DATA_DIR!, { recursive: true, force: true });
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll channel checks passed');
  // Importing the router pulls in session/opencode modules that keep timers.
  process.exit(failed ? 1 : 0);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
