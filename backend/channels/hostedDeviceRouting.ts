// channels/hostedDeviceRouting.ts
// Hosted-side device routing UX for the desktop+cloud split:
//
//   /agent [desktop|cloud]  — show / set the sticky routing pin for this
//                             conversation. The pin decides which device gets
//                             the next message; it moves automatically on
//                             failover and NEVER moves just because a device
//                             came back online (the user stays in control).
//
//   /projects, /sessions    — rendered HERE from the catalogs each device
//                             pushed (catalogRegistry), as one merged menu
//                             labeled 🖥 Desktop / ☁️ Cloud. Picking an item
//                             pins the conversation to that device and
//                             bridges the underlying command to it. Only
//                             ONLINE devices are listed. Devices that never
//                             pushed a catalog (older desktop builds) fall
//                             back to the legacy behavior: the command is
//                             bridged and the device renders its own list.
//
// Everything here runs ONLY inside handleIncomingMessage's hosted fork —
// local/dev unified runtimes never call into this module.

import { DEVICE_LABELS, type DeviceKind } from '../config/deviceKind.js';
import { getPresence } from '../services/channels/bridgeQueue.js';
import { getDeviceCatalog } from '../services/channels/catalogRegistry.js';
import { setPinnedDevice } from './pairingStore.js';
import { parseCommand } from './commandParser.js';
import { createLogger } from '../utils/logger.js';
import type { ChannelAdapter, ChannelMessage, ChannelUser, MenuItem } from '../types/channel.js';

const log = createLogger('DEVICE-ROUTE');

// Telegram callback_data caps button ids at 64 bytes. `cmd:agent cloud
// /continue ` is 26 — keep the title fragment safely under the rest. The
// device-side /continue handler fuzzy-matches, so a prefix still resolves.
const MENU_ID_TITLE_MAX = 30;
const MENU_TITLE_MAX = 48;

export type InterceptResult =
  | { handled: true }
  | { handled: false; rewrittenText?: string; pinnedOverride?: DeviceKind };

const NOT_HANDLED: InterceptResult = { handled: false };

const parseDeviceWord = (word: string): DeviceKind | null => {
  const w = word.toLowerCase();
  if (w === 'desktop' || w === 'pc' || w === 'local') return 'desktop';
  if (w === 'cloud' || w === 'vps' || w === 'server') return 'cloud';
  return null;
};

const presenceLine = (online: boolean): string => (online ? 'online' : 'offline');

// ── /agent ──

const handleAgentCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  channelUser: ChannelUser,
  subcommand: string,
  args: string,
): Promise<InterceptResult> => {
  const cruxUserId = channelUser.cruxUserId!;
  const presence = getPresence(cruxUserId);

  if (!subcommand) {
    const pinned = channelUser.pinnedDevice ?? null;
    const current = pinned ? DEVICE_LABELS[pinned] : 'auto (desktop first)';
    const items: MenuItem[] = [
      { id: 'cmd:agent desktop', title: `${DEVICE_LABELS.desktop}`, description: presenceLine(presence.desktop) },
      { id: 'cmd:agent cloud', title: `${DEVICE_LABELS.cloud}`, description: presenceLine(presence.cloud) },
    ];
    await adapter.sendMenu(
      msg.channelUserId,
      'Agent Device',
      `Currently routing to: *${current}*\n${DEVICE_LABELS.desktop}: ${presenceLine(presence.desktop)}\n${DEVICE_LABELS.cloud}: ${presenceLine(presence.cloud)}`,
      'Switch',
      items,
    );
    return { handled: true };
  }

  const kind = parseDeviceWord(subcommand);
  if (!kind) {
    await adapter.sendTextMessage(msg.channelUserId, 'Usage: /agent desktop or /agent cloud');
    return { handled: true };
  }

  if (!presence[kind]) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      `${DEVICE_LABELS[kind]} is offline right now, pin not changed. ` +
      (kind === 'cloud'
        ? 'Start your Crux Cloud container and try again.'
        : 'Open Crux on your computer and try again.'),
    );
    return { handled: true };
  }

  await setPinnedDevice(msg.channelType, msg.channelUserId, kind);
  channelUser.pinnedDevice = kind;

  // `/agent cloud /continue foo` (how menu picks arrive) — pin, then let the
  // wrapped command continue through the normal bridge to the chosen device.
  const rest = args.trim();
  if (rest.startsWith('/')) {
    return { handled: false, rewrittenText: rest, pinnedOverride: kind };
  }

  await adapter.sendTextMessage(msg.channelUserId, `✅ This conversation now routes to ${DEVICE_LABELS[kind]}.`);
  return { handled: true };
};

// ── Merged /projects + /sessions ──

interface OnlineCatalogs {
  // Online devices in stable display order, with whatever catalog they pushed.
  entries: Array<{ kind: DeviceKind; catalog: ReturnType<typeof getDeviceCatalog> }>;
  anyCatalog: boolean;
}

const collectOnlineCatalogs = (cruxUserId: string): OnlineCatalogs => {
  const presence = getPresence(cruxUserId);
  const kinds: DeviceKind[] = (['desktop', 'cloud'] as DeviceKind[]).filter((k) => presence[k]);
  const entries = kinds.map((kind) => ({ kind, catalog: getDeviceCatalog(cruxUserId, kind) }));
  return { entries, anyCatalog: entries.some((e) => !!e.catalog) };
};

const legacyNote = (kind: DeviceKind): string =>
  `${DEVICE_LABELS[kind]} is online but its app version doesn't share lists yet. Send /agent ${kind} first, then re-run the command there.`;

const handleProjectsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  channelUser: ChannelUser,
): Promise<InterceptResult> => {
  const { entries, anyCatalog } = collectOnlineCatalogs(channelUser.cruxUserId!);
  // Single device + no catalog (or nothing online): legacy path — bridge the
  // command and let the device (or the offline notice) handle it as today.
  if (!anyCatalog) return NOT_HANDLED;

  const items: MenuItem[] = [];
  const notes: string[] = [];
  for (const { kind, catalog } of entries) {
    if (!catalog) {
      notes.push(legacyNote(kind));
      continue;
    }
    for (const project of catalog.projects) {
      items.push({
        id: `cmd:agent ${kind} /${project.name.slice(0, MENU_ID_TITLE_MAX)}`,
        title: `${DEVICE_LABELS[kind]} ${project.name}`.slice(0, MENU_TITLE_MAX),
        description: `open on ${DEVICE_LABELS[kind]}`,
      });
    }
  }

  if (items.length === 0) {
    const where = entries.map((e) => DEVICE_LABELS[e.kind]).join(' / ') || 'your devices';
    await adapter.sendTextMessage(
      msg.channelUserId,
      `No project folders registered on ${where} yet. Open Crux and connect a folder first.${notes.length ? '\n\n' + notes.join('\n') : ''}`,
    );
    return { handled: true };
  }

  const body = ['Pick a project. It opens on the device shown.', ...notes].join('\n');
  await adapter.sendMenu(msg.channelUserId, 'Project Folders', body, 'Open', items);
  return { handled: true };
};

const handleSessionsCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  channelUser: ChannelUser,
): Promise<InterceptResult> => {
  const { entries, anyCatalog } = collectOnlineCatalogs(channelUser.cruxUserId!);
  if (!anyCatalog) return NOT_HANDLED;

  const items: MenuItem[] = [];
  const notes: string[] = [];
  for (const { kind, catalog } of entries) {
    if (!catalog) {
      notes.push(legacyNote(kind));
      continue;
    }
    for (const session of catalog.sessions) {
      items.push({
        id: `cmd:agent ${kind} /continue ${session.title.slice(0, MENU_ID_TITLE_MAX)}`,
        title: `${DEVICE_LABELS[kind]} ${session.title}`.slice(0, MENU_TITLE_MAX),
        description: `resume on ${DEVICE_LABELS[kind]}`,
      });
    }
  }

  if (items.length === 0) {
    await adapter.sendTextMessage(
      msg.channelUserId,
      `No recent sessions on your online device(s).${notes.length ? '\n\n' + notes.join('\n') : ''}`,
    );
    return { handled: true };
  }

  const body = ['Pick a session to resume. It continues on the device shown.', ...notes].join('\n');
  await adapter.sendMenu(msg.channelUserId, 'Recent Sessions', body, 'Resume', items);
  return { handled: true };
};

// ── Entry point ──

/**
 * Runs on hosted BEFORE a message is bridged. Returns handled:true when the
 * reply was already sent from here; otherwise the caller proceeds to the
 * bridge (optionally with a rewritten command text and a pin override that
 * routing must respect this message).
 */
export const interceptHostedCommand = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
  channelUser: ChannelUser,
): Promise<InterceptResult> => {
  const text = msg.text ?? '';
  if (!text.startsWith('/') || !channelUser.cruxUserId) return NOT_HANDLED;
  const cmd = parseCommand(text);

  try {
    switch (cmd.command) {
      case 'agent':
        // parseCommand lowercases args' first words via split, but `args` keeps
        // original case for the rest — fine, /continue matching is fuzzy.
        return await handleAgentCommand(msg, adapter, channelUser, cmd.subcommand, cmd.args);
      case 'projects':
        return await handleProjectsCommand(msg, adapter, channelUser);
      case 'sessions':
        return await handleSessionsCommand(msg, adapter, channelUser);
      default:
        return NOT_HANDLED;
    }
  } catch (err) {
    // Interception is best-effort sugar — on any failure, fall through to the
    // legacy bridge path so the message is never swallowed.
    log.error(`intercept failed for "${cmd.command}" from ${msg.channelType}:${msg.channelUserId}:`, err);
    return NOT_HANDLED;
  }
};

// ── Sticky pin + user-facing routing notices ──

/** Persist pin = last device that actually got a message. Fire-and-forget. */
export const recordStickyPin = (channelUser: ChannelUser, target: DeviceKind): void => {
  if (channelUser.pinnedDevice === target) return;
  channelUser.pinnedDevice = target;
  void setPinnedDevice(channelUser.channelType, channelUser.channelUserId, target)
    .catch((err) => log.warn(`sticky pin update failed: ${(err as Error)?.message}`));
};

export const noticeFailover = (
  adapter: ChannelAdapter,
  msg: ChannelMessage,
  from: DeviceKind,
  to: DeviceKind,
): void => {
  adapter.sendTextMessage(
    msg.channelUserId,
    `⚠️ ${DEVICE_LABELS[from]} didn't respond, so ${DEVICE_LABELS[to]} took over this conversation. ` +
    `Send /agent ${from} to switch back once it's online.`,
  ).catch((err) => log.warn(`failover notice failed: ${(err as Error)?.message}`));
};

export const offlineNoticeText = (): string =>
  'Your Crux is offline: no desktop or Crux Cloud device is connected. ' +
  'Open Crux on your computer (or start your Crux Cloud container) and try again.';
