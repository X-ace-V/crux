// channels/remoteAdapter.ts
// ChannelAdapter implementation used by the LOCAL bundle. The user's laptop
// can't open a Discord/Telegram/WhatsApp gateway connection (those live on
// hosted, 24/7 online), so this adapter doesn't talk to those services at
// all — it relays every send-* call to hosted's POST /api/channels/bridge/reply
// route, which then dispatches via the real bot adapter on hosted.
//
// One instance per ChannelType. The bridge consumer registers all three at
// boot so channelRouter.handleBridgedMessage's `adapters.get(channelType)`
// returns a RemoteAdapter when a Discord/TG/WA message lands locally.

import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelType,
  MenuItem,
} from '../types/channel.js';
import { LOCAL_OWNER } from './channelRouter.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('REMOTE-ADAPTER');

interface RemoteAdapterOptions {
  channelType: ChannelType;
  // The hosted backend's base URL (e.g. https://api.crux.org.in). Already
  // available on local via process.env.CRUX_HOSTED_URL — passed in here so
  // tests / dev can override.
  hostedBaseUrl: string;
  // Bearer JWT issued by /api/local-token/issue. Provided via getter so the
  // adapter sees the latest value if the JWT is rotated mid-run.
  getBearerToken: () => string | null;
  // Crux user that owns this proxy — defaults to the LOCAL_OWNER sentinel so
  // the local installation can register the adapter before knowing the
  // logged-in user's id. The registry falls back to LOCAL_OWNER on lookup,
  // so all local bridged messages resolve to this proxy regardless of which
  // cruxUserId the bridge envelope carries.
  ownerCruxUserId?: string;
}

// Wire format kept in sync with routes/channels/bridge.ts:replyRoute. Any
// payload shape change MUST land in both places — that route is the only
// consumer.
type ReplyBody =
  | { kind: 'text';   channelType: ChannelType; channelUserId: string; text: string; trackMessageId?: boolean }
  | { kind: 'edit';   channelType: ChannelType; channelUserId: string; messageId: string; text: string }
  | { kind: 'typing'; channelType: ChannelType; channelUserId: string }
  | { kind: 'menu';   channelType: ChannelType; channelUserId: string; title: string; body: string; buttonText: string; items: MenuItem[] }
  | { kind: 'file';   channelType: ChannelType; channelUserId: string; bufferBase64: string; mimetype: string; filename: string; caption?: string };

// Channels whose bot adapter on hosted actually implements editMessage +
// sendAndTrackMessage. WhatsApp doesn't (Baileys' edit support is not wired),
// so the bridge falls back to plain sendTextMessage on hosted — leaving local
// with no messageId to track. channelProgress's streaming path then sends
// partials that look like fresh messages AND the final response repeats the
// same text → user sees the response duplicated. Excluding whatsapp here
// makes channelProgress's `if (!adapter.sendAndTrackMessage)` guard skip
// streaming for it, so only the one-shot final delivery from onSessionIdle
// reaches the user.
const CHANNELS_WITH_LIVE_EDIT: ReadonlySet<ChannelType> = new Set(['telegram', 'discord']);

export class RemoteChannelAdapter implements ChannelAdapter {
  readonly channelType: ChannelType;
  readonly ownerCruxUserId: string;
  // Remote adapter has no local message-receive path — local NEVER receives
  // raw bot events. The bridge consumer feeds messages directly into
  // channelRouter, bypassing this `onMessage` callback entirely. We keep
  // the field to satisfy the interface; setting it is a no-op.
  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  // Only assigned for channels that actually support live edits; left
  // undefined for whatsapp so the streaming guard in channelProgress.ts
  // (`if (!adapter.editMessage) return`) skips it.
  sendAndTrackMessage?: (userId: string, text: string) => Promise<string | null>;
  editMessage?: (userId: string, messageId: string, newText: string) => Promise<void>;

  private readonly hostedBaseUrl: string;
  private readonly getBearerToken: () => string | null;

  constructor(opts: RemoteAdapterOptions) {
    this.channelType = opts.channelType;
    this.ownerCruxUserId = opts.ownerCruxUserId ?? LOCAL_OWNER;
    this.hostedBaseUrl = opts.hostedBaseUrl.replace(/\/$/, '');
    this.getBearerToken = opts.getBearerToken;

    if (CHANNELS_WITH_LIVE_EDIT.has(opts.channelType)) {
      this.sendAndTrackMessage = async (userId: string, text: string): Promise<string | null> => {
        const result = await this.relay<{ ok: true; messageId?: string | null }>({
          kind: 'text',
          channelType: this.channelType,
          channelUserId: userId,
          text,
          trackMessageId: true,
        });
        return result?.messageId ?? null;
      };

      this.editMessage = async (userId: string, messageId: string, newText: string): Promise<void> => {
        await this.relay({
          kind: 'edit',
          channelType: this.channelType,
          channelUserId: userId,
          messageId,
          text: newText,
        });
      };
    }
  }

  async initialize(): Promise<void> {
    // Nothing to initialize — the actual gateway connection lives on hosted.
    log.debug(`RemoteChannelAdapter[${this.channelType}] ready (relays via ${this.hostedBaseUrl})`);
  }

  async shutdown(): Promise<void> {
    // No resources owned locally.
  }

  isConnected(): boolean {
    // Treated as always-connected from the local pipeline's perspective: if
    // hosted's adapter is offline, the bridge POST will fail and the caller
    // will surface that. There's no useful "connected?" check we can do
    // without a hosted round-trip on every call.
    return true;
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    await this.relay({ kind: 'text', channelType: this.channelType, channelUserId: userId, text });
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    await this.relay({ kind: 'typing', channelType: this.channelType, channelUserId: userId });
  }

  async sendMenu(
    userId: string,
    title: string,
    body: string,
    buttonText: string,
    items: MenuItem[],
  ): Promise<void> {
    await this.relay({
      kind: 'menu',
      channelType: this.channelType,
      channelUserId: userId,
      title,
      body,
      buttonText,
      items,
    });
  }

  async sendFile(
    userId: string,
    buffer: Buffer,
    mimetype: string,
    filename: string,
    caption?: string,
  ): Promise<void> {
    await this.relay({
      kind: 'file',
      channelType: this.channelType,
      channelUserId: userId,
      bufferBase64: buffer.toString('base64'),
      mimetype,
      filename,
      caption,
    });
  }

  // ── Internal ──

  private async relay<T = unknown>(body: ReplyBody): Promise<T | null> {
    const token = this.getBearerToken();
    const target = `${body.channelType}:${body.channelUserId}`;
    if (!token) {
      log.warn(`relay ${body.kind} → ${target}: no JWT cached - dropping (was the bootstrap token installed?)`);
      return null;
    }

    const url = `${this.hostedBaseUrl}/api/channels/bridge/reply`;
    const startedAt = Date.now();
    log.info(`relay ${body.kind} → ${target} via ${this.hostedBaseUrl}`);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      const elapsed = Date.now() - startedAt;
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        if (res.status === 413) {
          log.error(`relay ${body.kind} → ${target} rejected: payload exceeds hosted's bridge body limit (413) - the file is too large to relay`);
        } else {
          log.warn(`relay ${body.kind} → ${target} failed (${res.status} in ${elapsed}ms): ${text.slice(0, 200)}`);
        }
        return null;
      }
      const json = (await res.json().catch(() => null)) as T | null;
      log.info(`relay ${body.kind} → ${target} ok (${res.status} in ${elapsed}ms)`);
      return json;
    } catch (err) {
      const elapsed = Date.now() - startedAt;
      log.error(`relay ${body.kind} → ${target} dispatch error after ${elapsed}ms: ${(err as Error)?.message}`);
      return null;
    }
  }
}
