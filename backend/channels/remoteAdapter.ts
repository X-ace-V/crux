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

export class RemoteChannelAdapter implements ChannelAdapter {
  readonly channelType: ChannelType;
  // Remote adapter has no local message-receive path — local NEVER receives
  // raw bot events. The bridge consumer feeds messages directly into
  // channelRouter, bypassing this `onMessage` callback entirely. We keep
  // the field to satisfy the interface; setting it is a no-op.
  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private readonly hostedBaseUrl: string;
  private readonly getBearerToken: () => string | null;

  constructor(opts: RemoteAdapterOptions) {
    this.channelType = opts.channelType;
    this.hostedBaseUrl = opts.hostedBaseUrl.replace(/\/$/, '');
    this.getBearerToken = opts.getBearerToken;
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

  async sendAndTrackMessage(userId: string, text: string): Promise<string | null> {
    const result = await this.relay<{ ok: true; messageId?: string | null }>({
      kind: 'text',
      channelType: this.channelType,
      channelUserId: userId,
      text,
      trackMessageId: true,
    });
    return result?.messageId ?? null;
  }

  async editMessage(userId: string, messageId: string, newText: string): Promise<void> {
    await this.relay({
      kind: 'edit',
      channelType: this.channelType,
      channelUserId: userId,
      messageId,
      text: newText,
    });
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
    const target = `${body.channelType}:${body.channelUserId}`; // [trace]
    if (!token) {
      log.warn(`relay ${body.kind} → ${target}: no JWT cached — dropping (was the bootstrap token installed?)`); // [trace]
      return null;
    }

    const url = `${this.hostedBaseUrl}/api/channels/bridge/reply`;
    const startedAt = Date.now(); // [trace]
    log.info(`relay ${body.kind} → ${target} via ${this.hostedBaseUrl}`); // [trace]
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      const elapsed = Date.now() - startedAt; // [trace]
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        log.warn(`relay ${body.kind} → ${target} failed (${res.status} in ${elapsed}ms): ${text.slice(0, 200)}`); // [trace]
        return null;
      }
      const json = (await res.json().catch(() => null)) as T | null;
      log.info(`relay ${body.kind} → ${target} ok (${res.status} in ${elapsed}ms)`); // [trace]
      return json;
    } catch (err) {
      const elapsed = Date.now() - startedAt; // [trace]
      log.error(`relay ${body.kind} → ${target} dispatch error after ${elapsed}ms: ${(err as Error)?.message}`); // [trace]
      return null;
    }
  }
}
