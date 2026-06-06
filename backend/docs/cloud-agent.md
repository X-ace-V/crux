# Crux Cloud Agent (self-hosted second device)

The cloud agent is the SAME local backend that ships inside the desktop app,
running headless in a Docker container on the user's own Linux VPS. It pairs
to the user's account and subscribes to the channels bridge as a second
device — so Telegram/Discord/WhatsApp keep working 24/7 when the PC is off.

## Routing model (hosted decides, per message)

1. **Pinned device** (sticky) — the device that last handled the conversation,
   or whatever the user chose with `/agent desktop|cloud`.
2. Desktop, if online.
3. Cloud, if online.
4. Neither → "Your Crux is offline" notice.

Rules:
- The pin follows successful deliveries (sticky). A device coming back online
  **never** steals the conversation — the user switches with `/agent`, or a
  failover moves it. On desktop reconnect, conversations pinned to cloud get a
  one-line "🖥 Desktop is back online" note (throttled, 10 min).
- Exactly-once: subscribers advertise `?features=ack`; every delivery carries
  a `deliveryId` that must be claimed (`POST /api/channels/bridge/ack`)
  **before** processing. No ack within 5s → device presumed dead, evicted,
  message re-routes to the other device with a "⚠️ took over" notice.
  `{ owner: false }` → drop unprocessed.
- Fast offline: graceful shutdown fires `POST /api/channels/bridge/offline`
  (≤1.5s, best-effort) so failover is instant on clean app quits; the ack
  timeout covers crashes/power cuts.
- Legacy desktop builds (no ack feature) keep today's exact fire-and-forget
  behavior.

## Pairing (E2E — hosted can't read keys)

1. Desktop: `POST /api/cloud/pairing/start` (local route) → generates the code
   `XXXX-XXXX-XXXX-XXXX`, encrypts `{ API keys + fresh syncSecret }` under a
   code-derived key (scrypt → AES-256-GCM), registers `sha256(code)` +
   ciphertext on hosted. The code appears ONLY in the desktop UI.
2. VPS: `docker run -e CRUX_PAIR_CODE=...` → container claims the hash, gets a
   90-day `device:'cloud'` RS256 JWT + the ciphertext, decrypts with the code,
   seeds `models.json`, persists `/data/cloud-device.json`. Token auto-refreshes
   weekly (`/api/cloud/token/refresh`).
3. Key changes on desktop → debounced push of the full snapshot, encrypted
   with the syncSecret (`/api/cloud/config/push`) → stored as newest-version
   ciphertext (Postgres `cloud_device_configs`) → live `config_sync` SSE event,
   or catch-up on the container's next connect. Versioned — stale snapshots
   never apply.

## Merged catalogs (`/projects`, `/sessions`)

Devices push `{ projects, sessions }` to `/api/channels/bridge/catalog` on
connect, after messages, and periodically. Hosted renders one merged menu
labeled 🖥 Desktop / ☁️ Cloud (online devices only). Picking an item sends
`/agent <kind> /<command>` — pin moves, command bridges to that device.
Sessions/history stay per-device (two separate brains, no DB sync in v1).

## Build & publish (multi-arch)

```bash
cd backend
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --build-arg HOSTED_JWT_PUBLIC_KEY=<base64 RS256 PUBLIC pem> \
  -t ghcr.io/<org>/crux-cloud:latest --push .
```

Source protection: all Crux bundles are V8 bytecode (`.jsc`) compiled inside
the build stage (`docker/compile-bytecode.cjs`) with the same Node image the
runtime uses; readable bundles are deleted before any layer is committed.
`.dockerignore` hard-excludes `.env*` and `*.SECRET*`. Only the RS256 PUBLIC
key is baked in.

## Run (user's VPS)

```bash
docker run -d --name crux-cloud --restart=always \
  -v crux-data:/data \
  -e CRUX_PAIR_CODE=XXXX-XXXX-XXXX-XXXX \
  ghcr.io/<org>/crux-cloud:latest
```

No inbound ports — the container connects OUT to hosted (SSE) only.
Re-pairing: generate a new code in the app, `docker rm` + run again with the
new `CRUX_PAIR_CODE` (or just restart with it if `/data` was wiped).

## Deploy checklist (hosted)

- `npx prisma db push` — adds `channel_links.pinned_device` +
  `cloud_device_configs`.
- No env changes. Pairing state is in-memory (15-min TTL); a redeploy mid-pair
  just means clicking "pair" again.

## Not in v1

- Browser control on cloud (Chrome extension is desktop-only; later: headless
  Playwright MCP under the same tool names).
- Cross-device session resume (separate SQLite brains by design).
- Desktop app talking to the cloud agent directly (channels only for now).

## Smoke test

`npx tsx scripts/smoke-bridge-routing.ts` — routing order, pin, ack
ownership, 5s failover, legacy path.
