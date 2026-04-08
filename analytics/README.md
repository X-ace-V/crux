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
#   VITE_BACKEND_URL    = http://localhost:3000  (or your hosted backend URL)
#   VITE_ADMIN_API_KEY  = must match ADMIN_API_KEY in backend/.env
```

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

Single shared API key in `Authorization: Bearer ${VITE_ADMIN_API_KEY}`. The
backend's `/admin/*` routes reject anything without the matching key. The key
lives in `.env.development` (gitignored) and the backend's `.env`.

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
