// channels/email/emailService.ts
// The EMAIL ChannelAdapter. Keeps an IMAP IDLE connection to the user's mailbox,
// hands mail from allowlisted senders to the agent, and sends the agent's replies
// back as threaded SMTP mail to the sender of that thread.
//
// The channelUserId IS the thread key, derived from the mail's headers
// (References root -> In-Reply-To -> own Message-ID), so a reply resolves to its
// thread with no lookup. Reply context (recipient, subject, References) is held in
// memory; after a restart an old thread gets no reply rather than a guessed one.
//
// Mail from anyone else is never fetched beyond its envelope, never flagged, and
// never answered (no spam reflector). Processed UIDs + Message-IDs are persisted so
// a restart never hands the same mail to the agent twice.

import fs from 'fs';
import { ImapFlow } from 'imapflow';
import nodemailer, { type Transporter } from 'nodemailer';
import { simpleParser } from 'mailparser';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../../types/channel.js';
import { safeReadJSON } from '../../services/storage/storage.js';
import { writeOwnerOnlyJSON } from '../channelConfig.js';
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

export interface EmailAccount {
  address: string;
  password: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  /** Lowercased sender addresses allowed to drive the agent. */
  allowlist: string[];
}

export interface EmailServiceOptions {
  /** Where processed UIDs / Message-IDs are persisted. */
  seenPath: string;
  onStatus?: (status: 'connected' | 'error', error?: string) => void;
  /** Tests only: TLS options for the fake servers' self-signed cert. */
  tls?: { rejectUnauthorized: boolean };
}

interface SeenStore {
  address: string;
  uidValidity: string;
  lastSeenUid: number;
  ids: string[];
}

const SEEN_IDS_MAX = 1_000;
const CONNECT_TIMEOUT_MS = 15_000;
// Ports that speak plaintext first and must upgrade with STARTTLS; any other port
// is implicit TLS. Either way credentials never cross the wire unencrypted.
export const IMAP_STARTTLS_PORTS = [143];
export const SMTP_STARTTLS_PORTS = [25, 587];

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
  to: string;               // the allowlisted sender of the latest mail in the thread
  subject: string | null;   // normalized (no "Re:")
  lastMessageId: string;    // most recent inbound id -> In-Reply-To target
  references: string;       // full References chain to echo, bracketed + space-joined
}

export class EmailService implements ChannelAdapter {
  channelType: ChannelType = 'email';
  readonly ownerCruxUserId: string;

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private readonly account: EmailAccount;
  private readonly allow: Set<string>;
  private readonly options: EmailServiceOptions;

  private client: ImapFlow | null = null;
  private transport: Transporter | null = null;
  private connected = false;
  private shuttingDown = false;
  private seen: SeenStore;
  private processing = false;
  private rerun = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;

  // threadKey -> reply context. Only allowlisted senders' threads ever get an entry.
  private threadCtx = new Map<string, ReplyCtx>();

  constructor(account: EmailAccount, ownerCruxUserId: string, options: EmailServiceOptions) {
    this.account = account;
    this.ownerCruxUserId = ownerCruxUserId;
    this.options = options;
    this.allow = new Set(account.allowlist.map(normalizeAddress).filter(Boolean));
    const stored = safeReadJSON<Partial<SeenStore>>(options.seenPath, {});
    this.seen = stored.address === normalizeAddress(account.address) && Array.isArray(stored.ids)
      ? { address: stored.address, uidValidity: String(stored.uidValidity ?? ''), lastSeenUid: Number(stored.lastSeenUid) || 0, ids: stored.ids }
      : { address: normalizeAddress(account.address), uidValidity: '', lastSeenUid: 0, ids: [] };
  }

  /** Thread keys exist only for mail that passed the allowlist + auth checks. */
  isAuthorizedSender(threadKey: string): boolean {
    return this.threadCtx.has(threadKey);
  }

  isConnected(): boolean {
    return this.connected;
  }

  getAddress(): string {
    return this.account.address;
  }

  /** Resolves once SMTP accepted the login and IMAP is connected and watching INBOX. */
  async initialize(): Promise<void> {
    const smtpTls = !SMTP_STARTTLS_PORTS.includes(this.account.smtpPort);
    this.transport = nodemailer.createTransport({
      host: this.account.smtpHost,
      port: this.account.smtpPort,
      secure: smtpTls,
      requireTLS: true,
      connectionTimeout: CONNECT_TIMEOUT_MS,
      greetingTimeout: CONNECT_TIMEOUT_MS,
      auth: { user: this.account.address, pass: this.account.password },
      tls: this.options.tls,
    });
    try {
      await this.transport.verify().catch((err) => { throw Object.assign(err, { emailStage: 'smtp' }); });
      await this.connectImap();
    } catch (err) {
      await this.shutdown();
      throw err;
    }
  }

  private async connectImap(): Promise<void> {
    const imapTls = !IMAP_STARTTLS_PORTS.includes(this.account.imapPort);
    const client = new ImapFlow({
      host: this.account.imapHost,
      port: this.account.imapPort,
      secure: imapTls,
      doSTARTTLS: imapTls ? undefined : true,
      auth: { user: this.account.address, pass: this.account.password },
      connectionTimeout: CONNECT_TIMEOUT_MS,
      greetingTimeout: CONNECT_TIMEOUT_MS,
      tls: this.options.tls,
      logger: false,
    });

    client.on('error', (err: Error) => {
      log.warn(`IMAP error (${maskEmail(this.account.address)}): ${errMsg(err)}`);
    });
    client.on('close', () => {
      if (this.client !== client) return;
      this.connected = false;
      if (!this.shuttingDown) {
        this.options.onStatus?.('error', 'Lost the connection to the mail server. Reconnecting.');
        this.scheduleReconnect();
      }
    });
    // imapflow auto-IDLEs between commands and emits 'exists' on new mail.
    client.on('exists', () => {
      this.processNew().catch((err) => log.warn(`processNew failed: ${errMsg(err)}`));
    });

    this.client = client;
    try {
      await client.connect();
    } catch (err) {
      throw Object.assign(err as Error, { emailStage: 'imap' });
    }
    await client.mailboxOpen('INBOX');

    // First run (or the mailbox was rebuilt): skip all existing mail so the agent
    // never acts on the user's history. Seen Message-IDs still guard re-delivery.
    const box = client.mailbox;
    const uidValidity = typeof box === 'object' && box ? String(box.uidValidity) : '';
    if (this.seen.lastSeenUid === 0 || this.seen.uidValidity !== uidValidity) {
      const uidNext = typeof box === 'object' && box ? box.uidNext ?? 1 : 1;
      this.seen.uidValidity = uidValidity;
      this.seen.lastSeenUid = Math.max(0, uidNext - 1);
      this.saveSeen();
    }

    this.connected = true;
    this.reconnectAttempts = 0;
    this.options.onStatus?.('connected');
    log.info(`Email channel connected: ${maskEmail(this.account.address)}`);

    await this.processNew().catch((err) => log.warn(`initial processNew failed: ${errMsg(err)}`));
  }

  private scheduleReconnect(): void {
    if (this.shuttingDown || this.reconnectTimer) return;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.reconnectAttempts, RECONNECT_MAX_MS);
    this.reconnectAttempts += 1;
    log.info(`IMAP reconnect in ${Math.round(delay / 1000)}s`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectImap().catch((err) => {
        log.warn(`IMAP reconnect failed: ${errMsg(err)}`);
        this.scheduleReconnect();
      });
    }, delay);
  }

  // Throws: a lost write must not let a restart hand the same mail to the agent again.
  private saveSeen(): void {
    if (this.seen.ids.length > SEEN_IDS_MAX) this.seen.ids = this.seen.ids.slice(-SEEN_IDS_MAX);
    writeOwnerOnlyJSON(this.options.seenPath, this.seen);
  }

  // Fetch every message above the UID watermark. Envelopes only, then the full
  // source just for allowlisted senders. Serialized.
  private async processNew(): Promise<void> {
    const client = this.client;
    if (!client || !this.connected) return;
    if (this.processing) { this.rerun = true; return; }
    this.processing = true;
    try {
      const fresh: { uid: number; from: string }[] = [];
      for await (const msg of client.fetch(`${this.seen.lastSeenUid + 1}:*`, { uid: true, envelope: true }, { uid: true })) {
        // IMAP `N:*` returns the highest UID when N exceeds it: skip anything at/below the watermark.
        if (msg.uid > this.seen.lastSeenUid) fresh.push({ uid: msg.uid, from: normalizeAddress(msg.envelope?.from?.[0]?.address) });
      }
      for (const { uid, from } of fresh.sort((a, b) => a.uid - b.uid)) {
        let out: ChannelMessage | null = null;
        if (this.allow.has(from)) {
          try {
            const full = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
            if (full && full.source) out = await this.handleRaw(uid, full.source);
          } catch (err) {
            log.warn(`failed to handle uid=${uid}: ${errMsg(err)}`);
          }
        }
        // Persist before the agent sees it: a crash mid-run must not replay the mail.
        this.seen.lastSeenUid = Math.max(this.seen.lastSeenUid, uid);
        if (out) this.seen.ids.push(out.rawMessageId!);
        this.saveSeen();
        if (out) {
          void this.markSeen(uid);
          this.onMessage?.(out);
        }
      }
    } finally {
      this.processing = false;
      if (this.rerun) { this.rerun = false; void this.processNew(); }
    }
  }

  private async handleRaw(uid: number, source: Buffer): Promise<ChannelMessage | null> {
    const parsed = await simpleParser(source);
    const from = normalizeAddress(parsed.from?.value?.[0]?.address);
    if (!this.allow.has(from)) return null;
    // Our own replies (and auto-responders) carry Auto-Submitted: dropping them stops mail loops.
    if (isAutomated(parsed)) {
      log.info(`drop uid=${uid}: automated mail`);
      return null;
    }
    if (!passesAuthResults(parsed, from.split('@')[1] ?? '')) {
      log.warn(`drop uid=${uid}: Authentication-Results does not verify ${maskEmail(from)} (possible spoof)`);
      return null;
    }

    const messageId = normalizeMessageId(parsed.messageId) || `uid-${this.seen.uidValidity}-${uid}@${this.seen.address}`;
    if (this.seen.ids.includes(messageId)) return null;
    const refs = extractMessageIds(parsed.references as string | string[] | undefined);
    const inReplyTo = extractMessageIds(parsed.inReplyTo);

    // Thread key = the thread root: first id in References, else the In-Reply-To
    // parent, else (a brand-new email) this message's own id.
    const isNew = refs.length === 0 && inReplyTo.length === 0;
    const threadKey = refs[0] || inReplyTo[0] || messageId;
    const subject = normalizeSubject(parsed.subject);

    const body = stripQuotedReply(parsed.text || htmlToText(parsed.html) || '');
    // First message of a thread: fold the subject in so a subject-only request isn't
    // lost, unless the body is a command (/help must stay a command).
    const text = isNew && subject && !body.startsWith('/') ? `${subject}\n\n${body}`.trim() : body.trim();
    if (!text) return null;

    const chain = refs.length ? [...refs, messageId] : [messageId];
    const bounded = chain.length > REFS_MAX ? [chain[0], ...chain.slice(-(REFS_MAX - 1))] : chain;
    this.setCtx(threadKey, {
      to: from,
      subject: subject || this.threadCtx.get(threadKey)?.subject || null,
      lastMessageId: messageId,
      references: bounded.map((id) => `<${id}>`).join(' '),
    });

    log.info(`inbound ${isNew ? 'NEW' : 'reply'} thread=${threadKey.slice(0, 24)} from=${maskEmail(from)}`);
    return {
      channelType: 'email',
      channelUserId: threadKey,
      displayName: parsed.from?.value?.[0]?.name || from,
      text,
      isCommand: text.startsWith('/'),
      rawMessageId: messageId,
      timestamp: parsed.date ? parsed.date.getTime() : Date.now(),
      ownerCruxUserId: this.ownerCruxUserId,
    };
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
    try {
      await this.client?.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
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

  // Threaded reply to the allowlisted sender of this thread. No context (evicted, or
  // lost to a restart) means no reply: never guess a recipient.
  private async sendMail(
    threadKey: string,
    parts: { text: string; html: string; attachments?: any[] },
  ): Promise<void> {
    if (!this.transport) throw new Error('Email transport not initialized');
    const ctx = this.threadCtx.get(threadKey);
    if (!ctx) throw new Error('No reply context for this email thread');

    await this.transport.sendMail({
      from: this.account.address,
      to: ctx.to,
      subject: ctx.subject ? `Re: ${ctx.subject}` : 'Re: your message',
      text: parts.text,
      html: parts.html,
      inReplyTo: `<${ctx.lastMessageId}>`,
      references: ctx.references,
      // RFC 3834: marks the reply as automatic, so isAutomated() drops it when it lands
      // back in this inbox (sending to yourself) and auto-responders don't answer it.
      headers: { 'Auto-Submitted': 'auto-replied' },
      attachments: parts.attachments,
    });

    log.info(`reply sent -> ${maskEmail(ctx.to)} (thread=${threadKey.slice(0, 24)})`);
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.connected = false;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    const client = this.client;
    this.client = null;
    if (client) {
      await Promise.race([client.logout().catch(() => {}), new Promise((r) => setTimeout(r, 2_000))]);
      client.close();
    }
    this.transport?.close();
    this.transport = null;
    this.threadCtx.clear();
  }
}

/** Forget processed ids (on Disconnect). */
export const clearEmailSeen = (seenPath: string): void => fs.rmSync(seenPath, { force: true });

// Minimal text → HTML for the reply body. Escapes entities, newlines → <br>;
// the agent's text is also sent as text/plain so plaintext clients render fine.
const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const toHtml = (text: string): string =>
  `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;white-space:pre-wrap;font-size:14px;line-height:1.5;color:#141414;">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
