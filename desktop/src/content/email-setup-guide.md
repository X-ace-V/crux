# Connect Email

Email yourself a task from the connected account and Crux emails back the answer. Other senders are ignored. Crux runs the mailbox connection on your computer. Nothing goes through a Crux server.

**Know this first:** a message on this channel runs the agent with full access to this computer, including shell commands, and Crux does not ask you to approve each command. Only mail you send from the connected account to itself reaches it.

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

Click Connect. Crux checks the IMAP and SMTP logins before saving anything.

## How to use it

- New task: email yourself from the connected account (To: your own address).
- Keep chatting: reply in the same thread. A new email starts a new chat.
- Commands such as `/help` work as the first line of the email.
- Crux replies only to the connected address, never to anyone else.

## Safety

- Email yourself from the connected account; other senders are ignored. Crux doesn't download their mail, doesn't mark it read, and doesn't reply.
- Mail that was already in the mailbox when you connected is never processed. Each processed email is remembered by its Message-ID, so a restart or a re-sent copy doesn't run it twice.
- Spoofing check: anyone can put your address in a From line, but only you can put mail in your own Sent folder. Crux accepts an email only when your Sent folder (the one the server marks as Sent) holds the same email: same Message-ID, from and to your address, same subject and same text. Send it from your provider's webmail or an app that saves sent mail on the server.
- An email with more than one From address, or more than one Message-ID, is dropped.
- Anything that fails these checks is dropped silently, with no reply.
- Crux's replies are marked as automatic, so they never trigger another run when they land back in your inbox.
- The app password is stored encrypted on this computer. Disconnect deletes it.
