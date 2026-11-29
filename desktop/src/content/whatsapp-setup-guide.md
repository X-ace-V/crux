# Connect WhatsApp

Crux links your own WhatsApp as a linked device, like WhatsApp Web. No API key or developer app. The link runs on your computer; nothing goes through a Crux server.

**Know this first:** a message on this channel runs the agent with full access to this computer, including shell commands, and Crux does not ask you to approve each command. Who can reach it (your Message yourself chat) is the only control, so keep it to yourself.

**Only you can drive Crux.** It listens to your **Message yourself** chat (the chat with your own number) and nothing else. Messages from other people, groups and status updates are ignored and get no reply.

WhatsApp has no official API for this. Crux uses Baileys, an unofficial library, so WhatsApp could limit an account that uses it. Use it at your own risk.

## Connect

1. In Crux: Settings → Remote → Connect next to WhatsApp. A QR code appears.
2. On your phone: WhatsApp → Linked Devices → Link a Device (iPhone: Settings → Linked Devices; Android: ⋮ → Linked devices).
3. Scan the QR code. Keep the Crux window open until it says connected. If the code expires, click Connect again.
4. Open the chat with yourself (search your own name or number, it shows "Message yourself") and send `/help`.

Crux answers in that same chat. Its replies show up as sent by you, because they come from your linked device.

## Disconnect

Settings → Remote → Disconnect. Crux unlinks itself from your phone and deletes the saved session from this computer. You can also remove "Crux AI" under Linked Devices on your phone. Crux then stops and asks you to connect again.

Only run one Crux with the same WhatsApp at a time (for example, not a dev build and the installed app together). The second one takes over and the first one stops.

## Commands

Type these in your Message yourself chat once linked. Menus arrive as numbered options, so reply with the number shown or type the command.

| Command | What it does | Example |
| --- | --- | --- |
| `/help` | Shows the command menu. | Send `/help`, then reply `1` to pick the first option. |
| `/start` | Welcome message. | `/start` |
| `/status` | Account, active session, and model status. | `/status` |
| `/cancel` | Cancels messages queued for the current session. | `/cancel` |

### Projects and sessions

| Command | What it does | Example |
| --- | --- | --- |
| `/projects` | Lists your registered project folders. | `/projects` |
| `/<folder-name>` | Starts a session in that folder. | `/crux-frontend` |
| `/sessions` | Your 10 most recent sessions. | `/sessions` |
| `/continue <title>` | Resumes a session by part of its title. | `/continue update connectors` |
| `/exit` | Ends the current session. | `/exit` |
| `/session` | Shows the current session ID. | `/session` |
| `/session new` | Starts fresh on your next message. | `/session new` |

### Tools and models

| Command | What it does | Example |
| --- | --- | --- |
| `/mcp list` | Lists available MCP connectors. | `/mcp list` |
| `/mcp <name>` | Connects one MCP to this session. | `/mcp gmail` |
| `/provider` | Shows configured AI providers. | `/provider` |
| `/provider <name>` | Switches provider. | `/provider openai` |
| `/model` | Shows models for the current provider. | `/model` |
| `/model <name>` | Switches model. | `/model gpt-5` |
| `/current` | Shows current provider and model. | `/current` |

## Normal messages

Anything that does not start with `/` goes to the AI. Example: `Check why the connector modal is failing`.
