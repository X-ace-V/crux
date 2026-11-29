// channels/email/emailService.ts
// The EMAIL ChannelAdapter. Keeps an IMAP IDLE
// connection to the user's dedicated agent mailbox, turns inbound mail into
// ChannelMessages, and sends the agent's replies back as threaded SMTP mail.
//
// No per-thread/per-message database. The channelUserId IS the thread key,
// derived from the mail's headers (References root → In-Reply-To → own
// Message-ID), so a reply resolves to its thread with no lookup. The reply
// context (subject, last Message-ID, References) is held in memory by this
// instance — which both receives and sends — and the reply recipient is always
// the owner's address. So a reply-chain = one chat session and a fresh email =
// a new session.

import { ImapFlow } from 'imapflow';
import type { FetchMessageObject } from 'imapflow';
import nodemailer, { type Transporter } from 'nodemailer';
import { simpleParser } from 'mailparser';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../../types/channel.js';

// The mailbox this service watches. shortcut: no local store yet (the hosted
// Postgres table is gone), so lastSeenUid/connected are not persisted; T7 adds one.
export interface EmailAccountRow {
  cruxUserId: string;
  agentAddress: string;
  ownerAddress: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  secret: string;
  verified: boolean;
  connected: boolean;
  lastSeenUid: number;
}
import { sendSSE } from '../../services/sse.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import {
  normalizeAddress,
  normalizeMessageId,
  extractMessageIds,
  normalizeSubject,
  isAutomated,
  passesAuthResults,
  stripQuotedReply,
  htmlToText,
} from './emailParse.js';
import { maskEmail } from '../../utils/redact.js';

const log = createLogger('EMAIL');

const RECONNECT_BASE_MS = 5_000;
const RECONNECT_MAX_MS = 5 * 60_000;
// Cap the in-memory reply-context map so a long-running listener can't grow
// unbounded. An evicted (very old) thread that gets a reply mid-restart simply
// falls back to threading on the root id — graceful, never a crash.
const CTX_MAX = 2_000;
const REFS_MAX = 20;

// Reply metadata for one thread, learned at receive time and used at send time.
interface ReplyCtx {
  subject: string | null;   // normalized (no "Re:")
  lastMessageId: string;    // most recent inbound id → In-Reply-To target
  references: string;       // full References chain to echo, bracketed + space-joined
}

export class EmailService implements ChannelAdapter {
  channelType: ChannelType = 'email';
  readonly ownerCruxUserId: string;

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private readonly account: EmailAccountRow;
  private readonly ownerAddrNorm: string;
  private readonly suppressInitErrors: boolean;

  private client: ImapFlow | null = null;
  private transport: Transporter | null = null;
  private connected = false;
  private shuttingDown = false;
  private lastSeenUid: number;
  private processing = false;
  private rerun = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;

  // threadKey → reply context. In memory only (see file header).
  private threadCtx = new Map<string, ReplyCtx>();

  constructor(account: EmailAccountRow, options?: { suppressInitErrors?: boolean }) {
    if (!account.cruxUserId) throw new Error('EmailService requires a Crux user id');
    if (!account.agentAddress || !account.imapHost || !account.smtpHost) {
      throw new Error('EmailService requires agent address + IMAP/SMTP hosts');
    }
    this.account = account;
    this.ownerCruxUserId = account.cruxUserId;
    this.ownerAddrNorm = normalizeAddress(account.ownerAddress);
    this.lastSeenUid = account.lastSeenUid ?? 0;
    this.suppressInitErrors = options?.suppressInitErrors ?? false;
  }

  // shortcut: fail closed until T7 wires this channel's local pairing, then replace.
  isAuthorizedSender(_channelUserId: string): boolean {
    return false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getAgentAddress(): string {
    return this.account.agentAddress;
  }

  async initialize(): Promise<void> {
    this.transport = nodemailer.createTransport({
      host: this.account.smtpHost,
      port: this.account.smtpPort,
      secure: this.account.smtpPort === 465,
      // Require TLS regardless of port: on 587/other, force STARTTLS so
      // credentials are never negotiated down to a plaintext connection.
      requireTLS: true,
      auth: { user: this.account.agentAddress, pass: this.account.secret },
    });
    await this.connectImap();
  }

  private async connectImap(): Promise<void> {
    const client = new ImapFlow({
      host: this.account.imapHost,
      port: this.account.imapPort,
      // secure=true on 993 (implicit TLS); on other ports ImapFlow upgrades
      // via STARTTLS automatically when the server advertises it.
      secure: this.account.imapPort === 993,
      auth: { user: this.account.agentAddress, pass: this.account.secret },
      logger: false,
    });

    client.on('error', (err: Error) => {
      log.warn(`IMAP error (${this.account.agentAddress}): ${errMsg(err)}`);
    });
    client.on('close', () => {
      this.connected = false;
      if (!this.shuttingDown) this.scheduleReconnect();
    });
    // imapflow auto-IDLEs between commands and emits 'exists' on new mail.
    client.on('exists', () => {
      this.processNew().catch((err) => log.warn(`processNew failed: ${errMsg(err)}`));
    });

    this.client = client;
    await client.connect();
    await client.mailboxOpen('INBOX');

    // Fresh account (no watermark): skip all pre-existing mail so the agent never
    // replies to the user's history. Resurrected accounts keep their watermark.
    if (this.lastSeenUid === 0) {
      const box = client.mailbox;
      const uidNext = typeof box === 'object' && box ? box.uidNext ?? 1 : 1;
      this.lastSeenUid = Math.max(0, uidNext - 1);
    }

    this.connected = true;
    this.reconnectAttempts = 0;
    if (this.suppressInitErrors) log.debug(`Email channel connected: ${maskEmail(this.account.agentAddress)} (owner=${this.account.cruxUserId})`);
    else log.info(`Email channel connected: ${maskEmail(this.account.agentAddress)} (owner=${this.account.cruxUserId})`);
    sendSSE('email_status', { status: 'connected', agentAddress: this.account.agentAddress, ownerCruxUserId: this.account.cruxUserId });

    await this.processNew().catch((err) => log.warn(`initial processNew failed: ${errMsg(err)}`));
  }

  private scheduleReconnect(): void {
    if (this.shuttingDown || this.reconnectTimer) return;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.reconnectAttempts, RECONNECT_MAX_MS);
    this.reconnectAttempts += 1;
    log.info(`IMAP reconnect for ${this.account.agentAddress} in ${Math.round(delay / 1000)}s`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectImap().catch((err) => {
        log.warn(`IMAP reconnect failed: ${errMsg(err)}`);
        this.scheduleReconnect();
      });
    }, delay);
  }

  // Fetch + process every message above the UID watermark. Serialized.
  private async processNew(): Promise<void> {
    if (!this.client || !this.connected) return;
    if (this.processing) { this.rerun = true; return; }
    this.processing = true;
    try {
      const start = this.lastSeenUid + 1;
      const range = `${start}:*`;
      for await (const msg of this.client.fetch(range, { uid: true, source: true, envelope: true }, { uid: true })) {
        // IMAP `N:*` returns the highest UID when N exceeds it — skip anything
        // at/below the watermark so we don't reprocess the last message.
        if (msg.uid <= this.lastSeenUid) continue;
        try {
          await this.handleRaw(msg);
        } catch (err) {
          log.warn(`failed to handle uid=${msg.uid}: ${errMsg(err)}`);
        }
        this.lastSeenUid = Math.max(this.lastSeenUid, msg.uid);
        }
    } finally {
      this.processing = false;
      if (this.rerun) { this.rerun = false; void this.processNew(); }
    }
  }

  private async handleRaw(msg: FetchMessageObject): Promise<void> {
    if (!msg.source) return;
    const parsed = await simpleParser(msg.source);

    const from = normalizeAddress(parsed.from?.value?.[0]?.address);
    // Only the owner's own verified address may talk to the agent — anyone else
    // emailing this mailbox is ignored (the agent exposes the owner's data).
    if (from !== this.ownerAddrNorm) {
      log.info(`drop uid=${msg.uid}: sender ${maskEmail(from)} is not the owner`);
      void this.markSeen(msg.uid);
      return;
    }
    if (isAutomated(parsed)) {
      log.info(`drop uid=${msg.uid}: automated/bulk mail`);
      void this.markSeen(msg.uid);
      return;
    }
    if (!passesAuthResults(parsed)) {
      log.warn(`drop uid=${msg.uid}: failed SPF/DKIM/DMARC (possible spoof of owner address)`);
      void this.markSeen(msg.uid);
      return;
    }

    const messageId = normalizeMessageId(parsed.messageId) || `uid-${msg.uid}@${this.account.agentAddress}`;
    const refs = extractMessageIds(parsed.references as string | string[] | undefined);
    const inReplyTo = extractMessageIds(parsed.inReplyTo);

    // Thread key = the thread root: first id in References, else the In-Reply-To
    // parent, else (a brand-new email) this message's own id. Replies carry the
    // root in References[0], so they resolve back to the same key with no DB.
    const isNew = refs.length === 0 && inReplyTo.length === 0;
    const threadKey = refs[0] || inReplyTo[0] || messageId;
    const subject = normalizeSubject(parsed.subject);

    // Remember how to thread the reply. References to echo = the mail's own
    // ancestry plus itself (bounded); In-Reply-To target = this message.
    const chain = refs.length ? [...refs, messageId] : [messageId];
    const bounded = chain.length > REFS_MAX ? [chain[0], ...chain.slice(-(REFS_MAX - 1))] : chain;
    this.setCtx(threadKey, {
      subject: subject || this.threadCtx.get(threadKey)?.subject || null,
      lastMessageId: messageId,
      references: bounded.map((id) => `<${id}>`).join(' '),
    });

    const body = stripQuotedReply(parsed.text || htmlToText(parsed.html) || '');
    // First message of a thread: fold the subject in so a subject-only request
    // isn't lost. Replies: body only (subject is just "Re:" noise).
    const text = isNew && subject ? `${subject}\n\n${body}`.trim() : body.trim();
    if (!text) {
      log.info(`drop uid=${msg.uid}: empty after quote-stripping`);
      void this.markSeen(msg.uid);
      return;
    }

    const channelMsg: ChannelMessage = {
      channelType: 'email',
      channelUserId: threadKey,
      displayName: parsed.from?.value?.[0]?.name || from,
      text,
      isCommand: text.startsWith('/'),
      rawMessageId: messageId,
      timestamp: parsed.date ? parsed.date.getTime() : Date.now(),
      ownerCruxUserId: this.account.cruxUserId,
    };

    log.info(`inbound ${isNew ? 'NEW' : 'reply'} thread=${threadKey.slice(0, 24)} from=${maskEmail(from)}`);
    void this.markSeen(msg.uid);
    this.onMessage?.(channelMsg);
  }

  // Bounded LRU-ish insert: move/refresh key to the newest slot, evict oldest.
  private setCtx(key: string, ctx: ReplyCtx): void {
    if (this.threadCtx.has(key)) this.threadCtx.delete(key);
    else if (this.threadCtx.size >= CTX_MAX) {
      const oldest = this.threadCtx.keys().next().value;
      if (oldest !== undefined) this.threadCtx.delete(oldest);
    }
    this.threadCtx.set(key, ctx);
  }

  private async markSeen(uid: number): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.messageFlagsAdd({ uid: String(uid) }, ['\\Seen'], { uid: true });
    } catch { /* non-critical */ }
  }

  // ── Outbound (ChannelAdapter) ──

  async sendTextMessage(userId: string, text: string): Promise<void> {
    await this.sendMail(userId, { text, html: toHtml(text) });
  }

  async sendMenu(userId: string, title: string, body: string, _buttonText: string, items: MenuItem[]): Promise<void> {
    // Email has no buttons — render a numbered list. Titles map to commands
    // (e.g. /sessions); the user replies with the shown command to pick one.
    const lines = [title, '', body, ''];
    items.forEach((item, i) => {
      lines.push(`${i + 1}. ${item.title}${item.description ? ` - ${item.description}` : ''}`);
    });
    lines.push('', 'Reply with the command for the item you want.');
    const text = lines.join('\n');
    await this.sendMail(userId, { text, html: toHtml(text) });
  }

  async sendFile(userId: string, buffer: Buffer, mimetype: string, filename: string, caption?: string): Promise<void> {
    await this.sendMail(userId, {
      text: caption || `(attachment: ${filename})`,
      html: toHtml(caption || `(attachment: ${filename})`),
      attachments: [{ filename, content: buffer, contentType: mimetype }],
    });
  }

  async sendTypingIndicator(_userId: string): Promise<void> {
    // No email equivalent.
  }

  // Send a threaded reply for one thread key. Recipient is always the owner's
  // address (the only allowed correspondent). Subject/In-Reply-To/References
  // come from the in-memory context learned at receive time; if it was evicted
  // or lost to a restart, fall back to threading on the root id — still
  // delivers, just threads loosely.
  private async sendMail(
    threadKey: string,
    parts: { text: string; html: string; attachments?: any[] },
  ): Promise<void> {
    if (!this.transport) throw new Error('Email transport not initialized');
    const ctx = this.threadCtx.get(threadKey);

    const subject = ctx?.subject ? `Re: ${ctx.subject}` : 'Re: your message';
    const inReplyTo = ctx?.lastMessageId ? `<${ctx.lastMessageId}>` : `<${threadKey}>`;
    const references = ctx?.references || `<${threadKey}>`;

    await this.transport.sendMail({
      from: this.account.agentAddress,
      to: this.account.ownerAddress,
      subject,
      text: parts.text,
      html: parts.html,
      inReplyTo,
      references,
      attachments: parts.attachments,
    });

    log.info(`reply sent → ${maskEmail(this.account.ownerAddress)} (thread=${threadKey.slice(0, 24)})`);
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.connected = false;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    try { await this.client?.logout(); } catch { /* ignore */ }
    this.client = null;
    this.transport = null;
    this.threadCtx.clear();
    sendSSE('email_status', { status: 'disconnected', ownerCruxUserId: this.account.cruxUserId });
    log.info(`Email channel shut down for ${maskEmail(this.account.agentAddress)}`);
  }
}

// Minimal text → HTML for the reply body. Escapes entities, newlines → <br>;
// the agent's text is also sent as text/plain so plaintext clients render fine.
const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const toHtml = (text: string): string =>
  `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;white-space:pre-wrap;font-size:14px;line-height:1.5;color:#141414;">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
