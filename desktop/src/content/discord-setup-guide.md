# Connect Discord

Discord connects through the Crux Discord bot. You do not need to create a Discord application, create a bot, or provide a token.

## Step 1. Start linking in Crux

In Crux, open Settings, then Connectors. Under Apps, click Connect next to Discord.

Crux will prepare the Discord bot and show Authorize with Discord.

## Step 2. Authorize Discord

Click Authorize with Discord.

Allow the requested `identify` permission, then return to Crux. Crux will finish linking when it sees the authorization callback.

## Step 3. Start chatting

After the connector shows as connected, DM the Crux Discord bot to start chatting.

If the bot asks you to link your account, go back to Settings, then Connectors, and click Connect next to Discord.

## Done

Once linked, you can message Crux from Discord DMs. Crux ignores server channel messages and responds through DMs.

## Commands

Use these commands in Discord DMs after your account is linked.

| Command | What it does | Example |
| --- | --- | --- |
| `/help` | Shows the command menu with Discord buttons. | Send `/help`, then click Sessions. |
| `/start` | Shows the welcome message. | `/start` |
| `/status` | Shows account approval, active session, and model status. | `/status` |
| `/cancel` | Cancels queued messages waiting for the current session. | `/cancel` |

### Projects and Sessions

| Command | What it does | Example |
| --- | --- | --- |
| `/projects` | Lists project folders registered in Crux. | `/projects` |
| `/<folder-name>` | Starts a coding session in a registered folder. | `/crux-frontend` |
| `/sessions` | Shows your 10 most recent sessions. | `/sessions` |
| `/continue <title>` | Resumes a previous session by matching part of its title. | `/continue checkout refactor` |
| `/exit` | Ends the current channel session. | `/exit` |
| `/session` | Shows the current session ID. | `/session` |
| `/session new` | Clears the current session binding. | `/session new` |

### Tools and Models

| Command | What it does | Example |
| --- | --- | --- |
| `/mcp list` | Lists MCP connectors available to your account. | `/mcp list` |
| `/mcp <name>` | Connects one MCP to the current session. | `/mcp gmail` |
| `/provider` | Shows configured AI providers. | `/provider` |
| `/provider <name>` | Switches provider by exact or partial name. | `/provider anthropic` |
| `/model` | Shows models for the current provider. | `/model` |
| `/model <name>` | Switches model by exact or partial name. | `/model claude` |
| `/current` | Shows the current provider and model. | `/current` |

## Normal messages

Anything that does not start with `/` is sent to the AI assistant.

Examples: `Review the current implementation and find risky edge cases` or `Create a quick plan for adding export support`.
