// channels/email/emailService.ts
// The EMAIL ChannelAdapter. Keeps an IMAP IDLE connection to the user's mailbox,
// hands mail the owner sent to themselves to the agent, and sends the agent's replies
// back as threaded SMTP mail to the account itself (never to anyone else).
//
// The channelUserId IS the thread key, derived from the mail's headers
// (References root -> In-Reply-To -> own Message-ID), so a reply resolves to its
// thread with no lookup. Reply context (recipient, subject, References) is held in
// memory; after a restart an old thread gets no reply rather than a guessed one.
//
// Self-only: a mail counts only if the account's own Sent mailbox holds the same mail
// (verifySender), which only the owner can put there. Everything else is dropped on
// its headers: never downloaded, flagged, or answered. Processed UIDs + Message-IDs
// are persisted so a restart never hands the same mail to the agent twice.

import fs from 'fs';
import { ImapFlow } from 'imapflow';
import nodemailer, { type Transporter } from 'nodemailer';
import { simpleParser, type ParsedMail } from 'mailparser';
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

const mailText = (p: ParsedMail): string => (p.text || htmlToText(p.html) || '').replace(/\s+/g, ' ').trim();

const SPECIAL_USE = ['\\all', '\\archive', '\\drafts', '\\flagged', '\\junk', '\\sent', '\\trash'];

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
  lastMessageId: string;    // most recent inbound id -> In-Reply-To target
  references: string;       // full References chain to echo, bracketed + space-joined
}

export class EmailService implements ChannelAdapter {
  channelType: ChannelType = 'email';
  readonly ownerCruxUserId: string;

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private readonly account: EmailAccount;
  private readonly own: string;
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

  // threadKey -> reply context. Only verified self-sent threads ever get an entry.
  private threadCtx = new Map<string, ReplyCtx>();

  constructor(account: EmailAccount, ownerCruxUserId: string, options: EmailServiceOptions) {
    this.account = account;
    this.ownerCruxUserId = ownerCruxUserId;
    this.options = options;
    this.own = normalizeAddress(account.address);
    const stored = safeReadJSON<Partial<SeenStore>>(options.seenPath, {});
    this.seen = stored.address === this.own && Array.isArray(stored.ids)
      ? { address: stored.address, uidValidity: String(stored.uidValidity ?? ''), lastSeenUid: Number(stored.lastSeenUid) || 0, ids: stored.ids }
      : { address: this.own, uidValidity: '', lastSeenUid: 0, ids: [] };
  }

  /** Thread keys exist only for mail that passed the self-sent check. */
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
    if (this.shuttingDown) throw new Error('Email channel was stopped');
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
    if (this.shuttingDown || this.client !== client) { client.close(); throw new Error('Email channel was stopped'); }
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

  // Fetch every message above the UID watermark. Envelopes only, then headers for
  // mail From this account, the body only once its Sent copy is found. Serialized.
  private async processNew(): Promise<void> {
    const client = this.client;
    if (!client || !this.connected) return;
    if (this.processing) { this.rerun = true; return; }
    this.processing = true;
    try {
      const fresh: { uid: number; from: string }[] = [];
      for await (const msg of client.fetch(`${this.seen.lastSeenUid + 1}:*`, { uid: true, envelope: true }, { uid: true })) {
        // IMAP `N:*` returns the highest UID when N exceeds it: skip anything at/below the watermark.
        // More than one From address is ambiguous (which one sent it?): never the owner.
        const froms = msg.envelope?.from ?? [];
        if (msg.uid > this.seen.lastSeenUid) fresh.push({ uid: msg.uid, from: froms.length === 1 ? normalizeAddress(froms[0].address) : '' });
      }
      for (const { uid, from } of fresh.sort((a, b) => a.uid - b.uid)) {
        let out: ChannelMessage | null = null;
        if (from === this.own) {
          try {
            const proof = await this.verifySender(client, uid);
            const full = proof && await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
            if (proof && full && full.source) out = await this.handleRaw(uid, full.source, proof);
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

  // Spoofing gate, decided on header lines + the Sent lookup, so a forged mail is never
  // downloaded. Needs exactly one From (this account) and one Message-ID (never seen),
  // and a Sent copy with that Message-ID, From, To and Subject. handleRaw then compares
  // the text. Anything else is dropped silently.
  private async verifySender(client: ImapFlow, uid: number): Promise<{ messageId: string; sentText: string } | null> {
    const hdr = await client.fetchOne(String(uid), { uid: true, headers: ['from', 'message-id', 'subject'] }, { uid: true });
    const raw = hdr && hdr.headers ? hdr.headers.toString('utf8') : '';
    const count = (name: string) => (raw.match(new RegExp(`(?:^|\\n)${name}:`, 'gi')) ?? []).length;
    const p = await simpleParser(raw);
    const messageId = normalizeMessageId(p.messageId);
    // Two From or Message-ID headers: parsers disagree on which one counts.
    const why = count('from') !== 1 || p.from?.value.length !== 1 || normalizeAddress(p.from.value[0].address) !== this.own ? 'not exactly one From, this account'
      : count('message-id') !== 1 || !messageId ? 'not exactly one Message-ID'
      : this.seen.ids.includes(messageId) ? 'Message-ID already processed'
      : null;
    const sentText = why ? null : await this.findSentCopy(client, messageId, p.subject ?? '');
    if (sentText === null) {
      log.warn(`drop uid=${uid}: ${why ?? 'no matching copy in Sent'} (possible spoof)`);
      return null;
    }
    return { messageId, sentText };
  }

  // Only the owner can put mail in their Sent mailbox. The copy must carry this
  // Message-ID, be From this account To this account with the same Subject, and (checked
  // in handleRaw) the same text, so a copied Message-ID with a new body doesn't pass.
  private async findSentCopy(client: ImapFlow, messageId: string, subject: string): Promise<string | null> {
    const boxes = await client.list();
    // The \Sent SPECIAL-USE flag; imapflow's localized name guess only when the server flags nothing.
    const flagged = boxes.some((m) => [...m.flags].some((f) => SPECIAL_USE.includes(f.toLowerCase())));
    const sent = boxes.find((m) => flagged ? [...m.flags].some((f) => f.toLowerCase() === '\\sent') : m.specialUse === '\\Sent')?.path;
    if (!sent) return null;
    await client.mailboxOpen(sent, { readOnly: true });
    try {
      const uids = await client.search({ header: { 'message-id': messageId } }, { uid: true });
      for (const sUid of uids || []) {
        const m = await client.fetchOne(String(sUid), { uid: true, source: true }, { uid: true });
        if (!m || !m.source) continue;
        const p = await simpleParser(m.source);
        const from = p.from?.value ?? [];
        const to = [p.to].flat().flatMap((a) => a?.value ?? []).map((a) => normalizeAddress(a.address));
        if (normalizeMessageId(p.messageId) === messageId && from.length === 1 && normalizeAddress(from[0].address) === this.own
          && to.includes(this.own) && (p.subject ?? '') === subject) return mailText(p);
      }
      return null;
    } finally {
      // Back to INBOX for IDLE and the remaining UIDs; if that fails, reconnect rather than read the wrong mailbox.
      await client.mailboxOpen('INBOX').catch(() => client.close());
    }
  }

  private async handleRaw(uid: number, source: Buffer, proof: { messageId: string; sentText: string }): Promise<ChannelMessage | null> {
    const parsed = await simpleParser(source);
    const from = normalizeAddress(parsed.from?.value?.[0]?.address);
    // Same single From + Message-ID the header gate checked.
    if (parsed.from?.value?.length !== 1 || from !== this.own || normalizeMessageId(parsed.messageId) !== proof.messageId) return null;
    // Our own replies (and auto-responders) carry Auto-Submitted: dropping them stops mail loops.
    if (isAutomated(parsed)) {
      log.info(`drop uid=${uid}: automated mail`);
      return null;
    }
    if (mailText(parsed) !== proof.sentText) {
      log.warn(`drop uid=${uid}: Sent copy has different text (possible spoof)`);
      return null;
    }

    const messageId = proof.messageId;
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

  // Threaded reply, always to the account itself. No context (evicted, or lost to a
  // restart) means no reply.
  private async sendMail(
    threadKey: string,
    parts: { text: string; html: string; attachments?: any[] },
  ): Promise<void> {
    if (!this.transport) throw new Error('Email transport not initialized');
    const ctx = this.threadCtx.get(threadKey);
    if (!ctx) throw new Error('No reply context for this email thread');

    await this.transport.sendMail({
      from: this.account.address,
      to: this.account.address,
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

    log.info(`reply sent -> ${maskEmail(this.account.address)} (thread=${threadKey.slice(0, 24)})`);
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
