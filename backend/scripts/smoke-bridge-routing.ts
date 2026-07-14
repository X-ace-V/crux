// scripts/smoke-bridge-routing.ts
// Throwaway smoke test for the multi-device bridge queue:
//   npx tsx scripts/smoke-bridge-routing.ts
// Exercises routing order, pinning, ack ownership, ack-timeout failover and
// the legacy (no-ack) path without a server.

import {
  subscribeChannelDeliveries,
  enqueueChannelMessage,
  ackDelivery,
  getPresence,
  drainChannelMessages,
  evictSubscribersForUser,
  type BridgedChannelMessage,
} from '../services/channels/bridgeQueue.js';
import type { ChannelMessage } from '../types/channel.js';

const msg = (id: string): ChannelMessage => ({
  channelType: 'telegram',
  channelUserId: 'tg-1',
  displayName: 'Tester',
  text: 'hello',
  isCommand: false,
  rawMessageId: id,
  timestamp: Date.now(),
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const USER = 'user-1';

const main = async () => {
  const desktopGot: BridgedChannelMessage[] = [];
  const cloudGot: BridgedChannelMessage[] = [];

  // 1) Both devices online (ack-capable) — desktop wins by default
  const offDesktop = subscribeChannelDeliveries(USER, 'tester', 'desktop', { ack: true }, (d: BridgedChannelMessage) => desktopGot.push(d));
  const offCloud = subscribeChannelDeliveries(USER, 'tester', 'cloud', { ack: true }, (d: BridgedChannelMessage) => cloudGot.push(d));
  check('presence shows both', getPresence(USER).desktop && getPresence(USER).cloud);

  let r = enqueueChannelMessage(USER, 'tester', msg('m1'), {});
  check('default routes to desktop', r.delivered && r.target === 'desktop');
  check('desktop received with deliveryId', desktopGot.length === 1 && !!desktopGot[0].deliveryId);

  // 2) Ack ownership: first claim wins, replays rejected
  const id1 = desktopGot[0].deliveryId!;
  check('first ack owns', ackDelivery(USER, 'desktop', id1).owner);
  check('second ack rejected', !ackDelivery(USER, 'desktop', id1).owner);
  check('wrong-device ack rejected', !ackDelivery(USER, 'cloud', id1).owner);

  // 3) Pin cloud — routes to cloud
  r = enqueueChannelMessage(USER, 'tester', msg('m2'), { pinned: 'cloud' });
  check('pinned routes to cloud', r.delivered && r.target === 'cloud');
  ackDelivery(USER, 'cloud', cloudGot[0].deliveryId!);

  // 4) Ack timeout → failover desktop → cloud (~5s)
  let rerouted: string | null = null;
  r = enqueueChannelMessage(USER, 'tester', msg('m3'), {
    onRerouted: (from, to) => { rerouted = `${from}->${to}`; },
  });
  check('m3 went to desktop first', r.target === 'desktop');
  console.log('  waiting ~5.5s for ack timeout…');
  await wait(5_500);
  check('failover fired desktop->cloud', rerouted === 'desktop->cloud');
  const m3OnCloud = cloudGot.find((d) => d.msg.rawMessageId === 'm3');
  check('cloud received re-routed m3', !!m3OnCloud);
  check('cloud owns re-routed delivery', !!m3OnCloud?.deliveryId && ackDelivery(USER, 'cloud', m3OnCloud.deliveryId).owner);
  check('desktop evicted after timeout', !getPresence(USER).desktop && getPresence(USER).cloud);

  // 5) Both gone → undeliverable callback
  offCloud();
  let undeliverable = false;
  evictSubscribersForUser(USER);
  const r5 = enqueueChannelMessage(USER, 'tester', msg('m4'), {
    onUndeliverable: () => { undeliverable = true; },
  });
  check('no devices → delivered=false', !r5.delivered);
  check('undeliverable callback NOT fired synchronously (only for ack timeouts)', !undeliverable);

  // 6) Legacy (no-ack) subscriber: no deliveryId, drain redelivers
  const legacyGot: BridgedChannelMessage[] = [];
  subscribeChannelDeliveries(USER, 'tester', 'desktop', { ack: false }, (d: BridgedChannelMessage) => legacyGot.push(d));
  const r6 = enqueueChannelMessage(USER, 'tester', msg('m5'), {});
  check('legacy delivery has no deliveryId', r6.delivered && legacyGot.length === 1 && !legacyGot[0].deliveryId);
  const drained = drainChannelMessages(USER, 'desktop');
  check('legacy queue drains the same message', drained.length === 1 && drained[0].msg.rawMessageId === 'm5');

  evictSubscribersForUser(USER);
  void offDesktop;
  console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILURE(S)`);
  process.exit(failed === 0 ? 0 : 1);
};

void main();
