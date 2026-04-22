# Crux Analytics Dashboard

Local-only admin dashboard for the Crux backend. Reads from the analytics Neon
database via the backend's `/admin/*` API. Not deployed anywhere — runs on your
machine when you want to debug or check metrics.

## Setup

```bash
cd analytics
npm install
cp .env.example .env.development
# Edit .env.development:
#   VITE_BACKEND_URL = http://localhost:3000  (or your hosted backend URL)
```

The admin key is entered at runtime on the login screen — not stored in env.

## Run

```bash
npm run dev
# Opens http://localhost:5174
```

The Vite dev server proxies `/admin/*` to your backend so there are no CORS
issues. Just point `VITE_BACKEND_URL` at wherever the backend is running.

## Pages

| Route | Shows |
|---|---|
| `/` | Today's snapshot — DAU, errors, messages, cost. Auto-refreshes every 30s. |
| `/errors` | Deduped error list. Click to inspect, mark resolved. |
| `/users` | DAU/MAU charts, signups per day, top users by activity. |
| `/users/:id` | Single user's activity timeline (for support debugging). |
| `/activity` | Filterable event firehose. |
| `/performance` | Endpoint latency (avg/p50/p95/p99), error rates, slowest requests. |
| `/cost` | Daily spend, breakdown by model and by user. |

## Auth

On first load you land on `/login`. Enter the admin key (matches `ADMIN_API_KEY`
in the backend's `.env`) and it's verified against `/admin/overview`. On
success the key is stored in `sessionStorage` and attached as
`Authorization: Bearer …` on every subsequent `/admin/*` request.

- Wrong key → "Incorrect key".
- `sessionStorage` clears when the tab closes, so reopening the dashboard
  requires re-entering the key. There is also a Sign out button in the sidebar.
- Any 401 from the backend (e.g., you rotated `ADMIN_API_KEY` server-side)
  auto-kicks back to `/login`.

The key is never read from environment variables and never baked into the
build.

## Architecture

```
Hosted backend ────────────► Crux DB (Neon project #1)
   │
   └── /admin/* routes ────► Analytics DB (Neon project #2)
         ▲
         │
         │ Vite proxy (/admin)
         │
   This dashboard (local only, port 5174)
```
