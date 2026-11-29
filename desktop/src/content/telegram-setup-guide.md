# Connect Telegram

Telegram uses the Crux Telegram bot. No bot or token to create.

## Connect

1. In Crux: Settings, then Remote, then Connect next to Telegram. You get a QR code and an Open in Telegram button.
2. Scan the QR (or tap Open in Telegram), then press Start in the bot.
3. If asked, tap Link Account and sign in with your Crux account.

The link expires in 10 minutes. If it does, click Connect again. Once linked, message the bot (text or attachments) and the agent replies.

## Commands

Type these in Telegram once linked.

| Command | What it does | Example |
| --- | --- | --- |
| `/help` | Shows the command menu. | `/help` |
| `/start` | Welcome or account-link prompt. | `/start` |
| `/status` | Account, active session, and model status. | `/status` |
| `/cancel` | Cancels messages queued for the current session. | `/cancel` |
| `/logout` | Unlinks Telegram from Crux. | `/logout` |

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
