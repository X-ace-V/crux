// scripts/smoke-bridge-media.ts
// Regression test for file attachments crossing the hosted↔device bridge.
// Drives the REAL dispatch path (bridgeQueue → subscriber listener) and the
// REAL wire transforms (bridgeWire), with JSON.stringify/parse standing in
// for the SSE hop — the exact boundary that used to flatten Buffers into
// unusable {type:'Buffer',data:[...]} husks.
//
// Run: npx tsx scripts/smoke-bridge-media.ts

import assert from 'node:assert';
import {
  subscribeChannelDeliveries,
  enqueueChannelMessage,
  ackDelivery,
  evictSubscribersForUser,
  type BridgedChannelMessage,
} from '../services/channels/bridgeQueue.js';
import { toWireDelivery, reviveFileAttachment } from '../services/channels/bridgeWire.js';
import type { ChannelMessage } from '../types/channel.js';

const USER = 'media-user-1';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 255, 0, 128]);

const mkMsg = (id: string, withFile: boolean): ChannelMessage => ({
  channelType: 'telegram',
  channelUserId: 'tg-42',
  displayName: 'Tester',
  text: withFile ? 'look at this' : 'plain text',
  isCommand: false,
  rawMessageId: id,
  timestamp: Date.now(),
  ...(withFile ? { fileAttachment: { buffer: Buffer.from(png), mimetype: 'image/png', filename: 'pic.png' } } : {}),
});

// Simulates the device end of the SSE pipe: what bridge.ts writes, parsed
// back exactly like bridgeConsumer's JSON.parse does.
const crossTheWire = (delivery: BridgedChannelMessage): BridgedChannelMessage =>
  JSON.parse(JSON.stringify(toWireDelivery(delivery))) as BridgedChannelMessage;

let passed = 0;
const ok = (label: string): void => { passed += 1; console.log(`✓ ${label}`); };

// 1. Image attachment survives the wire byte-for-byte
{
  const got: BridgedChannelMessage[] = [];
  subscribeChannelDeliveries(USER, 'tester', 'desktop', { ack: true }, (d) => got.push(crossTheWire(d)));
  const res = enqueueChannelMessage(USER, 'tester', mkMsg('m1', true));
  assert(res.delivered && got.length === 1, 'delivery did not arrive');

  const delivery = got[0];
  assert(ackDelivery(USER, 'desktop', delivery.deliveryId!).owner, 'ack failed');

  const att = delivery.msg.fileAttachment as unknown as { bufferBase64?: string; buffer?: unknown };
  assert(typeof att.bufferBase64 === 'string', 'wire format must be base64');
  assert(att.buffer === undefined, 'raw buffer must not cross the wire');

  reviveFileAttachment(delivery.msg);
  const buf = delivery.msg.fileAttachment!.buffer;
  assert(Buffer.isBuffer(buf), 'revive must produce a real Buffer');
  assert(buf.equals(png), 'bytes corrupted in transit');
  assert(delivery.msg.fileAttachment!.mimetype === 'image/png');
  assert(delivery.msg.fileAttachment!.filename === 'pic.png');
  ok('image attachment crosses the bridge byte-for-byte');
  evictSubscribersForUser(USER, 'desktop');
}

// 2. Version skew: OLD hosted (no toWireDelivery) + NEW device still works
{
  const got: BridgedChannelMessage[] = [];
  subscribeChannelDeliveries(USER, 'tester', 'desktop', { ack: true }, (d) => {
    got.push(JSON.parse(JSON.stringify(d)) as BridgedChannelMessage); // old hosted: raw stringify
  });
  enqueueChannelMessage(USER, 'tester', mkMsg('m2', true));
  assert(got.length === 1);
  ackDelivery(USER, 'desktop', got[0].deliveryId!);

  reviveFileAttachment(got[0].msg);
  const buf = got[0].msg.fileAttachment!.buffer;
  assert(Buffer.isBuffer(buf) && buf.equals(png), 'legacy-shape revive failed');
  ok('old-hosted flattened-Buffer shape still revives (deploy skew safe)');
  evictSubscribersForUser(USER, 'desktop');
}

// 3. Plain text messages are untouched (and toWireDelivery is pass-through)
{
  const got: BridgedChannelMessage[] = [];
  subscribeChannelDeliveries(USER, 'tester', 'desktop', { ack: true }, (d) => {
    assert(toWireDelivery(d) === d, 'non-file delivery must pass through by identity');
    got.push(crossTheWire(d));
  });
  enqueueChannelMessage(USER, 'tester', mkMsg('m3', false));
  assert(got.length === 1);
  ackDelivery(USER, 'desktop', got[0].deliveryId!);
  reviveFileAttachment(got[0].msg);
  assert(got[0].msg.fileAttachment === undefined);
  assert(got[0].msg.text === 'plain text');
  ok('text-only messages unaffected');
  evictSubscribersForUser(USER, 'desktop');
}

// 4. Large payload: 10 MB image round-trips intact
{
  const big = Buffer.alloc(10 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 4096) big[i] = i % 256;
  const got: BridgedChannelMessage[] = [];
  subscribeChannelDeliveries(USER, 'tester', 'desktop', { ack: true }, (d) => got.push(crossTheWire(d)));
  const msg = mkMsg('m4', false);
  msg.fileAttachment = { buffer: big, mimetype: 'image/jpeg', filename: 'big.jpg' };
  enqueueChannelMessage(USER, 'tester', msg);
  assert(got.length === 1);
  ackDelivery(USER, 'desktop', got[0].deliveryId!);
  reviveFileAttachment(got[0].msg);
  const buf = got[0].msg.fileAttachment!.buffer;
  assert(Buffer.isBuffer(buf) && buf.equals(big), '10MB payload corrupted');
  ok('10 MB attachment round-trips intact');
  evictSubscribersForUser(USER, 'desktop');
}

console.log(`\nALL PASS (${passed} checks)`);
process.exit(0);
