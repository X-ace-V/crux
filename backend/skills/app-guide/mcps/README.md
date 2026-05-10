# MCP Connectors

MCP (Model Context Protocol) connectors give Crux access to external apps and services — GitHub, Notion, Gmail, custom servers, and so on. Crux ships with a built-in set and lets users add their own.

The Settings tab is called **Connectors** (not "MCPs"). It also hosts the messaging-channel integrations (WhatsApp, Telegram, Discord) under an "Apps" subsection — those are not MCPs and are out of scope for this guide.

## Built-in connectors

These ship with Crux and just need to be connected:

`github`, `notion`, `context7`, `canva`, `gmail`, `excalidraw`, `stitch`, `framer`, `remotion`, `web`.

Each uses one of these auth flows:

| Auth type | Examples | What the user provides |
|-----------|----------|------------------------|
| `opencode_oauth` | notion, canva | Browser OAuth — Crux opens a window |
| `custom_oauth` | github, gmail | Browser OAuth via hosted backend |
| `api_key` | stitch | API key pasted into a modal |
| `mcp_url` | framer | Full MCP URL pasted from the source plugin |
| `none` | context7, remotion, web, excalidraw | Nothing — direct connect |

## Guide mode — connecting a built-in connector

1. Open **Settings** (gear icon).
2. Click **Connectors** in the left sidebar.
3. Find the connector in the list.
4. Click **Connect**.
5. Follow the flow that appears:
   - **OAuth connectors** open the provider's authorization page in your browser. Approve, and Crux finishes the connection in the background (auto-detected within ~2 minutes).
   - **API-key connectors** show a modal — paste the key and click **Connect**. (For Stitch: get a key from `stitch.withgoogle.com`.)
   - **MCP-URL connectors** show a modal — paste the full MCP URL from the source plugin (e.g. install the Framer MCP plugin, copy the URL it generates).

To disconnect: click **Disconnect** on the same row.

## Guide mode — adding a custom MCP via Settings

1. **Settings → Connectors**.
2. Scroll to the bottom and click **Add custom connector**.
3. The modal opens with two modes — **Simple** and **Advanced** (toggle at the top).

### Simple mode (remote URL-based MCPs)

Use this when the MCP server has a public URL.

- **Server Name** — display name (becomes the id, slugified).
- **Server URL** — full URL, e.g. `https://mcp-server.example.com/sse`.
- **Environment Variables** (optional) — KEY/value rows for headers or env the server needs.

Click **Add**.

### Advanced mode (local command-based MCPs) — STRICT JSON FORMAT

Use this when the MCP runs as a local subprocess (`npx`, `node`, etc.).

**The JSON shape is mandatory** — parser rejects anything that doesn't match the `mcpServers` envelope.

```json
{
  "mcpServers": {
    "server-name": {
      "command": "npx",
      "args": ["-y", "mcp-server"],
      "env": {
        "API_KEY": "value"
      }
    }
  }
}
```

Rules:
- Top-level key MUST be `mcpServers`. Not `servers`, not `mcp`, not the bare server name.
- The server-name key becomes both the connector name and the id (slugified).
- Only the **first** server entry is used. Don't paste multiple — they'll be silently ignored.
- `command` (string) is required. `args` (array of strings) and `env` (object of string→string) are optional.
- Don't add fields the parser doesn't expect (e.g. `type`, `enabled`, `oauth`) — they're ignored at this surface and may cause confusion.

Click **Add**.

## Guide mode — editing or removing a custom MCP

- **Edit** — click the edit icon on the custom-MCP row in **Settings → Connectors**. Change name, URL, command, env, or OAuth credentials. Save.
- **Delete** — click the delete icon on the same row. Crux disconnects the MCP and removes it from the registry.

Built-in connectors cannot be edited or deleted from this UI.

## Agent mode — backend API

All endpoints require an authenticated user session.

### List
- `GET /api/mcp/all` → built-in + custom: `{ mcps: MCPFullInfo[] }` with `id, name, connected, authType, isCustom?`.
- `GET /api/mcp/available` → connected MCPs only (used by the "+" menu).
- `GET /api/mcp/custom` → user's custom MCPs only (with `clientSecret` and `command` stripped from the response).
- `GET /api/mcp/status` → runtime status from the active SDK client.

### Add custom MCP
`POST /api/mcp/custom`
Body:
```json
{
  "name": "string (required)",
  "url": "string (required if no command)",
  "command": "string (required if no url)",
  "args": ["array of strings (optional, command-mode only)"],
  "env": { "KEY": "value (optional)" },
  "clientId": "string (optional, OAuth)",
  "clientSecret": "string (optional, OAuth)"
}
```
Response: `{ success: true, mcp: {...} }`. Returns `409` if the slugified name collides with a built-in or existing custom MCP. The id is derived from the name (`lowercase`, non-alphanumerics → `-`).

### Update custom MCP
`PUT /api/mcp/custom/:id`
Body: same shape as Add (all fields optional). Returns `404` if not a custom MCP.

### Delete custom MCP
`DELETE /api/mcp/custom/:id` — disconnects the MCP from the active session and removes it from the registry.

### Connect / Disconnect (works for both built-in and custom)
`POST /api/mcp/:id/connect`
Body: `{ apiKey?, mcpUrl?, sessionId? }`

Possible 400 responses:
- `auth_required` — body includes `authUrl` to open in the user's browser.
- `api_key_required` — caller must supply `apiKey`.
- `mcp_url_required` — caller must supply `mcpUrl`.
- `invalid_mcp_url` — supplied URL doesn't look like a valid MCP server.

`POST /api/mcp/:id/disconnect`
Body: `{ sessionId?, sessionOnly? }`. With `sessionOnly: true`, only the current session disconnects — the connector stays marked as connected in the user's DB and re-attaches on the next session.

## Agent-mode workflows

### Add a custom remote MCP
1. Confirm the **name** and **URL** with the user. URL must start with `http://` or `https://`.
2. Ask if any **environment variables** are needed (e.g. for auth headers).
3. `POST /api/mcp/custom` with `{ name, url, env? }`. Server returns `409` if the slugified name collides — pick a different name and retry, don't tell the user it succeeded.
4. Then `POST /api/mcp/:id/connect` to bring it online.
5. Confirm to the user with the returned `id`.

### Add a custom local-command MCP
1. Confirm the **command** (string, e.g. `"npx"`), **args** (array of strings), and any **env vars** (object).
2. Confirm a **name** for it.
3. `POST /api/mcp/custom` with `{ name, command, args, env? }`. Same `409` rule applies.
4. Then `POST /api/mcp/:id/connect`.
5. Confirm.

### Connect a built-in
1. Identify the built-in's id (from `GET /api/mcp/all`).
2. Determine its `authType`:
   - `none` — `POST /api/mcp/:id/connect` directly.
   - `api_key` — ask the user for the key, then `POST /api/mcp/:id/connect` with `{ apiKey }`.
   - `mcp_url` — ask the user for the MCP URL, then `POST /api/mcp/:id/connect` with `{ mcpUrl }`.
   - `opencode_oauth` / `custom_oauth` — `POST /api/mcp/:id/connect`; if the response is `400 auth_required`, surface the `authUrl` to the user and tell them to complete the OAuth flow in their browser. The connection auto-completes in the background once OAuth finishes.

### Remove
1. Confirm with the user.
2. Built-in: `POST /api/mcp/:id/disconnect`.
3. Custom: `DELETE /api/mcp/custom/:id` (handles disconnect + registry removal in one call).

## Notes

- **Trust** — the Add modal warns: "Only use connectors from developers you trust." Mirror that warning in any agent-mode flow that adds an MCP from an external source.
- **Channel integrations are not MCPs** — WhatsApp / Telegram / Discord live in the same Connectors tab under "Apps" but use a different backend (`channelsApi.*`, not `/api/mcp/*`). Don't mix them up.
