# Connectors

Connectors are MCP servers the agent can use. Manage them in
**Settings → Connectors** (sub-tabs **MCP** and **Plugins**). Credentials you
enter are stored encrypted in your local data folder; OAuth sign-ins come back
to a callback on `127.0.0.1`, never to a Crux server.

| Connector | What you need |
|---|---|
| Google Workspace | Your own Google OAuth client (below) |
| GitHub | A personal access token (below) |
| Notion, Canva | Click Connect and authorize in the browser (OAuth) |
| Framer | The MCP URL from Framer's MCP plugin |
| Context7, Excalidraw, Remotion Video | Nothing, just enable |
| Playwright | Node.js/npm; downloads `@playwright/mcp` on first use |
| Computer Use | macOS: grant Accessibility and Screen Recording when asked |
| Chrome | The Crux browser extension, paired (see the [README](../README.md#browser-extension)) |

## Google Workspace

Crux talks to Gmail, Drive, Calendar, Docs, Sheets and Slides through a local
MCP server using an OAuth client that you own. The same steps are shown in the
app (**Connect** → setup guide).

1. **Project.** In Google Cloud, [create a project](https://console.cloud.google.com/projectcreate)
   (any name, e.g. `crux-personal`) and select it.
2. **APIs.** Enable each in that project:
   [Gmail](https://console.cloud.google.com/apis/library/gmail.googleapis.com),
   [Drive](https://console.cloud.google.com/apis/library/drive.googleapis.com),
   [Calendar](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com),
   [Docs](https://console.cloud.google.com/apis/library/docs.googleapis.com),
   [Sheets](https://console.cloud.google.com/apis/library/sheets.googleapis.com),
   [Slides](https://console.cloud.google.com/apis/library/slides.googleapis.com).
3. **Consent screen.** Open [Google Auth Platform](https://console.cloud.google.com/auth/overview)
   → Get started. Any app name, your email as support and contact email,
   Audience **External**. Leave the publishing status on **Testing**.
4. **Scopes.** In [Data Access](https://console.cloud.google.com/auth/scopes) →
   Add or remove scopes → Manually add scopes, paste:

   ```
   https://www.googleapis.com/auth/gmail.modify
   https://www.googleapis.com/auth/gmail.settings.basic
   https://www.googleapis.com/auth/drive
   https://www.googleapis.com/auth/calendar
   https://www.googleapis.com/auth/documents
   https://www.googleapis.com/auth/spreadsheets
   https://www.googleapis.com/auth/presentations
   ```

   Add to table → Update → Save. Gmail scopes showing as restricted is expected.
5. **Test user.** In [Audience](https://console.cloud.google.com/auth/audience)
   → Test users → Add users, add the Google account you'll connect. Required
   while the app is in Testing.
6. **Client.** In [Clients](https://console.cloud.google.com/auth/clients) →
   Create client → Application type **Desktop app**.
7. **Connect.** Paste the Client ID and Client secret into Crux's Connect
   Google Workspace dialog, click Connect, and allow the permissions with the
   test user account.

Google limits apps in Testing: refresh tokens for external apps in that state
expire after about 7 days, so you may have to reconnect weekly.

## GitHub

Uses GitHub's remote MCP server with a personal access token. In the GitHub
row click the link to open a prefilled
[classic token page](https://github.com/settings/tokens/new?description=Crux&scopes=repo,read:org,read:user,workflow,gist,notifications,project)
with the scopes `repo`, `read:org`, `read:user`, `workflow`, `gist`,
`notifications`, `project`. Fine-grained tokens (`github_pat_...`) work too;
give them access to the repositories and permissions you want the agent to
have. Paste the token into Crux.

## Notion and Canva

Click **Connect**. Your browser opens the service's consent page; after you
allow access it redirects to Crux's local callback and the connector turns on.
Disconnect removes the stored tokens.

## Custom MCP servers

**Add custom connector** has two modes:

Custom or pasted MCP URLs (including the Framer URL) can point anywhere, including `localhost`; Crux doesn't restrict them to public hosts.

- **Simple**: a name, the server URL (HTTP or SSE), and optional headers sent
  with every request, e.g. `Authorization: Bearer <token>`. If the server uses
  OAuth instead, leave headers empty and click **Connect** on its row after
  adding it.
- **Advanced**: paste a standard `mcpServers` JSON config (only the first
  server is used). Use this for local servers started by a command:

  ```json
  {
    "mcpServers": {
      "server-name": {
        "command": "npx",
        "args": ["-y", "mcp-server"],
        "env": { "API_KEY": "value" }
      }
    }
  }
  ```

Headers and env values are stored encrypted. A connector gets whatever the
agent asks of it with the access you gave it, so add only servers you trust.
The **Plugins** sub-tab adds opencode plugins: an npm package, a local `.js`/`.ts` file, or code you paste. For
an npm package, Crux first checks that it exists on `registry.npmjs.org`, and
opencode downloads it from npm when a session starts.
