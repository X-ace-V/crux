# Connect Email

Email Crux a task from your own mailbox and it emails back the answer. Crux runs the mailbox connection on your computer. Nothing goes through a Crux server.

**Know this first:** a message on this channel runs the agent with full access to this computer, including shell commands, and Crux does not ask you to approve each command. Who can reach it (the allowed senders list) is the only control, so keep it to yourself.

## What you need

A mailbox (your own or a spare one just for Crux) and an **app password** for it. Your normal login password won't work with most providers.

### Gmail

1. Turn on 2-Step Verification: myaccount.google.com → Security.
2. Make an App Password: myaccount.google.com/apppasswords. Google shows a 16-character code. That code is the password.
3. IMAP is on by default for Gmail accounts.

Servers: `imap.gmail.com` 993, `smtp.gmail.com` 465 (filled in for you).

### iCloud

1. appleid.apple.com → Sign-In and Security → App-Specific Passwords → generate one.
2. Servers: `imap.mail.me.com` 993, `smtp.mail.me.com` 587 (filled in for you).

### Outlook / Hotmail

1. account.microsoft.com → Security → turn on two-step verification, then create an app password.
2. Servers: `outlook.office365.com` 993, `smtp.office365.com` 587 (filled in for you).
3. Some Microsoft accounts have app passwords turned off by their organization. Then this mailbox can't be used.

### Fastmail and others

Fastmail: Settings → Privacy & Security → App passwords (IMAP + SMTP access). For other providers, open **Advanced** and type the IMAP and SMTP servers your provider lists. Port 143 (IMAP) and 587/25 (SMTP) use STARTTLS; any other port uses TLS from the start. Crux never sends your password unencrypted.

## Connect in Crux

Settings → Remote → Email → Connect:

- **Email address**: the mailbox Crux watches and replies from.
- **App password**: from the step above.
- **Allowed senders**: who may give Crux tasks. Leave it empty to allow only the mailbox's own address (email yourself). Add others separated by commas.

Click Connect. Crux checks the IMAP and SMTP logins before saving anything.

## How to use it

- New task: send an email from an allowed address to the mailbox (to yourself, if it's your own mailbox).
- Keep chatting: reply in the same thread. A new email starts a new chat.
- Commands such as `/help` work as the first line of the email.
- Crux replies only to the allowed sender of that thread.

## Safety

- Mail from anyone not on the allowed list is ignored. Crux doesn't download it, doesn't mark it read, and doesn't reply.
- Mail that was already in the mailbox when you connected is never processed. Each processed email is remembered, so a restart doesn't run it twice.
- Spoofing check: your provider adds an `Authentication-Results` header to mail it receives. Crux accepts an email when that header (only the top one, the one your provider added) shows DMARC, DKIM or SPF passing for the sender's own domain. If DMARC failed, the email is dropped.
- Mail you send to yourself often has no such header. Crux then looks for the same email in your own Sent folder (it must have the same Message-ID, be addressed to you, and have the same text). Only you can put mail in your Sent folder, so a forged From address is dropped. This works only for the connected address. Other allowed senders need a passing header.
- Anything that fails these checks is dropped silently, with no reply.
- Crux's replies are marked as automatic, so they never trigger another run when they land back in your inbox.
- The app password is stored encrypted on this computer. Disconnect deletes it.
