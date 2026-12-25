# Remote channels

Drive your Crux agent from your phone through Telegram, Discord or WhatsApp.
Each channel runs on your computer while Crux is running (also in the
background / tray). Messages go between the messaging service and your
computer; no Crux server is involved. Set them up in **Settings → Remote**.
The app shows the same steps (plus the full command list) when you click
**Connect**.

> **Read this first.** A message on a channel runs the agent with full access
> to this computer, including shell commands, and Crux does **not** ask you to
> approve each command. The only control is who can reach the agent: the one
> account you pair (WhatsApp: your own "Message yourself" chat). Pair only
> accounts you alone control, and keep bot tokens private.

## Telegram

1. In Telegram, open **@BotFather**, send `/newbot`, choose a name and a
   username ending in `bot`. Copy the token it gives you (`123456789:AAH...`).
2. In Crux: Settings → Remote → **Connect** next to Telegram, paste the token.
   Crux checks it with Telegram and stores it encrypted.
3. Pair: scan the QR code or click **Open in Telegram** and press Start, or
   send `/pair <code>` to your bot. The code works once and expires in 10
   minutes.

After pairing, anyone else who messages the bot gets "not paired" and never
reaches the agent. Group chats are ignored.

## Discord

1. In the [Discord Developer Portal](https://discord.com/developers/applications),
   create a **New Application**.
2. **Bot** → **Reset Token**, copy the token. On the same page, under
   Privileged Gateway Intents, turn on **Message Content Intent** and save.
3. In Crux: Settings → Remote → **Connect** next to Discord, paste the token.
   Crux shows a pairing line like `/pair ABCDE23456`.
4. Discord only lets you DM a bot you share a server with. Click "Add the bot
   to your server first" in the pairing window (or OAuth2 → URL Generator,
   tick `bot`) and add it to a server you own; an empty one is fine. The bot
   needs no permissions.
5. In that server, click the bot in the member list → **Message**, and send
   the `/pair` line. The code works once and expires in 10 minutes.

The bot answers DMs from the paired account only and ignores servers and
everyone else.

## WhatsApp

WhatsApp has no official API for this. Crux links as a **linked device**
(like WhatsApp Web) using [Baileys](https://github.com/WhiskeySockets/Baileys),
an unofficial library, so WhatsApp could limit an account that uses it. Use it
at your own risk.

1. In Crux: Settings → Remote → **Connect** next to WhatsApp. A QR code appears.
2. On your phone: WhatsApp → **Linked Devices** → **Link a Device**, scan it.
   Keep the Crux window open until it says connected.
3. Open the chat with yourself ("Message yourself") and send `/help`.

Crux listens only to your Message yourself chat. Messages from other people,
groups and status updates are ignored. Replies appear as sent by you, since
they come from your linked device, so every message Crux sends starts with a
bold **🤖 Crux** line. While it works, Crux shows one "Thinking..." message
and then edits it into the reply. Run only one Crux per WhatsApp account at a
time; a second one takes over the link.

Each time it connects, Crux asks WhatsApp's own server (`web.whatsapp.com`)
for the current WhatsApp Web version, so WhatsApp accepts the connection. If
that lookup fails, Crux uses the version built into its Baileys release and
tries again later. It sends links without previews. If WhatsApp refuses the
current version, Crux stops and says so; update Crux.

## Using a channel

Anything that doesn't start with `/` goes to the agent. Common commands (all
three channels): `/help`, `/status`, `/projects`, `/<folder-name>` to start a
session in a project, `/sessions`, `/continue <title>`, `/session new`,
`/mcp list`, `/provider`, `/model`, `/cancel`.

## Disconnect

Settings → Remote → **Disconnect** stops the bot and deletes its token and
pairing. For WhatsApp it also unlinks the device and deletes the saved session.
To move a bot to a different account, click **Pair** and send a new code from
that account.
