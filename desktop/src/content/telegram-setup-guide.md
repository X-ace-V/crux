# Connect Telegram

Telegram connects through the Crux Telegram bot. You do not need to create a bot or provide a token.

## Step 1. Start linking in Crux

In Crux, open Settings, then Connectors. Under Apps, click Connect next to Telegram.

Crux will show the Telegram bot link as a QR code and an Open in Telegram button.

## Step 2. Open the Crux bot

Scan the QR code or click Open in Telegram.

When Telegram opens, press Start in the bot chat.

## Step 3. Finish account linking

If Telegram asks you to link your Crux account, tap Link Account and sign in with the same Crux account you use in the app.

The link expires after 10 minutes. If it expires, return to Crux and click Connect again.

## Done

Once linked, you can send messages and supported attachments to the Crux Telegram bot.

## Commands

Use these commands in Telegram after your account is linked.

| Command | What it does | Example |
| --- | --- | --- |
| `/help` | Shows the command menu with Telegram buttons. | Send `/help`, then tap Projects. |
| `/start` | Shows the welcome message or account-link prompt. | `/start` |
| `/status` | Shows account approval, active session, and model status. | `/status` |
| `/cancel` | Cancels queued messages waiting for the current session. | `/cancel` |
| `/logout` | Unlinks Telegram from Crux inside the bot chat. | `/logout` |

### Projects and Sessions

| Command | What it does | Example |
| --- | --- | --- |
| `/projects` | Lists project folders registered in Crux. | `/projects` |
| `/<folder-name>` | Starts a coding session in a registered folder. | `/crux-frontend` |
| `/sessions` | Shows your 10 most recent sessions. | `/sessions` |
| `/continue <title>` | Resumes a previous session by matching part of its title. | `/continue fix login bug` |
| `/exit` | Ends the current channel session. | `/exit` |
| `/session` | Shows the current session ID. | `/session` |
| `/session new` | Clears the current session binding. | `/session new` |

### Tools and Models

| Command | What it does | Example |
| --- | --- | --- |
| `/mcp list` | Lists MCP connectors available to your account. | `/mcp list` |
| `/mcp <name>` | Connects one MCP to the current session. | `/mcp gmail` |
| `/provider` | Shows configured AI providers. | `/provider` |
| `/provider <name>` | Switches provider by exact or partial name. | `/provider openai` |
| `/model` | Shows models for the current provider. | `/model` |
| `/model <name>` | Switches model by exact or partial name. | `/model gpt-5` |
| `/current` | Shows the current provider and model. | `/current` |

## Normal messages

Anything that does not start with `/` is sent to the AI assistant.

Examples: `Summarize the latest changes in this project` or `Find where the billing toast is rendered`.
