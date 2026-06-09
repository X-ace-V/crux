# Connect WhatsApp

WhatsApp pairs as a linked device. No API key or developer app needed.

Use a number only you use: anyone who messages it is talking to your agent.

## Connect

1. In Crux: Settings, then Remote, then Connect next to WhatsApp. A QR code appears.
2. On your phone, open WhatsApp, then Linked Devices, then Link a Device. (iPhone: Settings, then Linked Devices. Android: menu, then Linked devices.)
3. Scan the QR with your phone. Keep Crux open until it finishes. If it expires, click Connect again.
4. Send any message to the chat so Crux can link the sender to your account.

Disconnecting in Crux logs out the paired device and removes the link.

## Commands

Type these in WhatsApp once linked. Menus arrive as numbered options, so reply with the number shown or type the command.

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
