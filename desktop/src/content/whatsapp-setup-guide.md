# Connect WhatsApp

Use WhatsApp's linked-device flow to pair your phone with Crux. You do not need to create an API key or developer app.

## Step 1. Start pairing in Crux

In Crux, open Settings, then Connectors. Under Apps, click Connect next to WhatsApp.

Crux will start a private WhatsApp session for your Crux account and show a QR code.

## Step 2. Open Linked Devices on your phone

Open WhatsApp on your phone.

- iPhone: tap Settings, then Linked Devices.
- Android: tap the three-dot menu, then Linked devices.

Tap Link a Device.

## Step 3. Scan the QR code

Use your phone to scan the QR code shown in Crux.

Keep Crux open while the scan completes. If the QR code expires, close the dialog and click Connect again to generate a fresh code.

## Step 4. Send a first message

After pairing, send any message to the linked Crux chat from WhatsApp. This lets Crux associate the WhatsApp sender with your signed-in Crux account.

## Done

Once linked, you can message Crux from WhatsApp. Disconnecting WhatsApp in Crux logs out the paired device for your Crux account and removes your channel link.

## Commands

Use these commands in WhatsApp after your account is linked. WhatsApp menus are sent as numbered options, so you can reply with the number shown in the message or type the command directly.

| Command | What it does | Example |
| --- | --- | --- |
| `/help` | Shows the command menu. | Send `/help`, then reply `1` if Projects is the first option. |
| `/start` | Shows the welcome message. | `/start` |
| `/status` | Shows account approval, active session, and model status. | `/status` |
| `/cancel` | Cancels queued messages waiting for the current session. | `/cancel` |

### Projects and Sessions

| Command | What it does | Example |
| --- | --- | --- |
| `/projects` | Lists project folders registered in Crux. | `/projects` |
| `/<folder-name>` | Starts a coding session in a registered folder. | `/crux-frontend` |
| `/sessions` | Shows your 10 most recent sessions. | `/sessions` |
| `/continue <title>` | Resumes a previous session by matching part of its title. | `/continue update connectors` |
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

Examples: `Check why the connector modal is failing` or `Summarize the files changed in this project`.
