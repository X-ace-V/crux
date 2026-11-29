# Connect Discord

Discord uses the Crux Discord bot. No app, bot, or token to create.

## Connect

1. In Crux: Settings, then Remote, then Connect next to Discord. Click Authorize with Discord.
2. Allow the `identify` permission and return to Crux. It finishes linking automatically.
3. DM the Crux bot to start chatting. If it asks you to link, click Connect next to Discord again.

Crux answers DMs only, not server channels.

## Commands

Type these in Discord DMs once linked.

| Command | What it does | Example |
| --- | --- | --- |
| `/help` | Shows the command menu. | `/help` |
| `/start` | Welcome message. | `/start` |
| `/status` | Account, active session, and model status. | `/status` |
| `/cancel` | Cancels messages queued for the current session. | `/cancel` |

### Projects and sessions

| Command | What it does | Example |
| --- | --- | --- |
| `/projects` | Lists your registered project folders. | `/projects` |
| `/<folder-name>` | Starts a session in that folder. | `/crux-frontend` |
| `/sessions` | Your 10 most recent sessions. | `/sessions` |
| `/continue <title>` | Resumes a session by part of its title. | `/continue checkout refactor` |
| `/exit` | Ends the current session. | `/exit` |
| `/session` | Shows the current session ID. | `/session` |
| `/session new` | Starts fresh on your next message. | `/session new` |

### Tools and models

| Command | What it does | Example |
| --- | --- | --- |
| `/mcp list` | Lists available MCP connectors. | `/mcp list` |
| `/mcp <name>` | Connects one MCP to this session. | `/mcp gmail` |
| `/provider` | Shows configured AI providers. | `/provider` |
| `/provider <name>` | Switches provider. | `/provider anthropic` |
| `/model` | Shows models for the current provider. | `/model` |
| `/model <name>` | Switches model. | `/model claude` |
| `/current` | Shows current provider and model. | `/current` |

## Normal messages

Anything that does not start with `/` goes to the AI. Example: `Review the current implementation and find risky edge cases`.
