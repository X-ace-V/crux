# Connect Discord

You run your own Discord bot. Crux connects to it from your computer; nothing goes through a Crux server. Only you can drive the agent: the bot answers direct messages from the one Discord account you pair, and ignores servers and everyone else.

**Know this first:** a message on this channel runs the agent with full access to this computer, including shell commands, and Crux does not ask you to approve each command. Who can reach it (the account you pair) is the only control, so keep it to yourself.

## 1. Create the bot

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and click New Application. Give it any name.
2. Open Bot in the left menu. Click Reset Token and copy the token. Treat it like a password.
3. On the same page, under Privileged Gateway Intents, turn on Message Content Intent and save.

## 2. Connect it in Crux

1. In Crux: Settings, then Remote, then Connect next to Discord.
2. Paste the bot token and click Connect. Crux shows a pairing code like `/pair ABCDE23456`.

## 3. Pair your account

Discord only lets you DM a bot you share a server with.

1. Click "Add the bot to your server first" in the pairing window (or open OAuth2 > URL Generator in the portal, tick `bot`, and open the link). Pick a server you own; a new empty server is fine. The bot needs no permissions.
2. In that server, click the bot in the member list and choose Message.
3. Send it the `/pair` line Crux shows. The code works once and expires after 10 minutes.

The bot replies "Paired with Crux". From now on only your account can use it. To pair a different account, click Pair (or Disconnect and Connect) in Crux and send a new code.

Crux keeps the token encrypted on this computer and runs the bot only while Crux is open. Disconnect stops the bot and deletes the token and pairing.

## Commands

Type these in your DM with the bot once paired.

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
