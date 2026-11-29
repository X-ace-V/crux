# Connect Telegram

Crux runs your own Telegram bot on this computer. Telegram messages go straight from Telegram to Crux; no Crux server is involved.

**Know this first:** a message on this channel runs the agent with full access to this computer, including shell commands, and Crux does not ask you to approve each command. Who can reach it (the account you pair) is the only control, so keep it to yourself.

## 1. Create your bot

1. In Telegram, open a chat with **@BotFather** (the blue check mark one).
2. Send `/newbot`, pick a name and a username ending in `bot`.
3. BotFather replies with a token like `123456789:AAH...`. Copy it. Anyone with this token can control the bot, so keep it private.

## 2. Connect it in Crux

1. Settings, then Remote, then **Connect** next to Telegram.
2. Paste the token and click Connect. Crux checks it with Telegram and stores it encrypted on this computer.

## 3. Pair your account

Crux shows a one-time pairing code.

- Scan the QR code or click **Open in Telegram**, then press Start. Or
- send `/pair <code>` to your bot yourself.

The code works once and expires in 10 minutes (click **Pair** again for a new one). After pairing, only your Telegram account can talk to the agent; anyone else who finds the bot gets a "not paired" reply and their messages never reach Crux. Group chats are ignored.

The bot runs while Crux is running (also in the background / tray). Disconnect in Settings stops it and deletes the token. To pair a different Telegram account, click Pair and send the new code from that account.

## Commands

Type these in Telegram once paired.

| Command | What it does | Example |
| --- | --- | --- |
| `/help` | Shows the command menu. | `/help` |
| `/status` | Account, active session, and model status. | `/status` |
| `/cancel` | Cancels messages queued for the current session. | `/cancel` |

### Projects and sessions

| Command | What it does | Example |
| --- | --- | --- |
| `/projects` | Lists your registered project folders. | `/projects` |
| `/<folder-name>` | Starts a session in that folder. | `/crux-frontend` |
| `/sessions` | Your 10 most recent sessions. | `/sessions` |
| `/continue <title>` | Resumes a session by part of its title. | `/continue fix login bug` |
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

Anything that does not start with `/` goes to the AI. Example: `Summarize the latest changes in this project`.
