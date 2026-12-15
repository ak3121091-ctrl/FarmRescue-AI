# FarmRescue AI — Production Deployment & Scaling Guide

## 1. Architecture & Capacity Planning (~1000 Concurrent Users)

| Layer | Local / Hackathon | Production Target (~1000 Concurrent Users) |
|---|---|---|
| Frontend | Next.js dev / single `next start` | Vercel / Node SSR cluster behind CDN |
| Backend API | Single Uvicorn worker | Multiple stateless Uvicorn/Gunicorn workers (`--workers 4`) behind HTTPS reverse proxy |
| Database / Auth | Supabase Free tier | **Supabase Pro + Supavisor Transaction Pooler (`port 6543`)** |
| Rate Limiting & Public Cache | Process-local (`app/core/security.py`, `app/core/cache.py`) | **Upstash / managed Redis** when scaling beyond 1 backend worker |
| AI Calls | Direct Gemini Flash with semaphore (`GEMINI_MAX_CONCURRENCY=8`) | Gemini pay-as-you-go tier + semaphore bounding + deterministic template fallback |

> **Important note on single-process vs multi-worker state:**
> The built-in `SlidingWindowRateLimiter` and `PublicTTLCache` are thread-safe in-memory singletons ideal for a single FastAPI worker or small deployment. When running multiple Uvicorn workers (`--workers > 1`) or multiple containers for 1000+ concurrent active users, back rate limiting and public listing cache with Redis so quota windows and cache invalidations stay shared across workers.

---

## 2. Required Environment Variables

### Backend (`backend/.env` — never commit!)
| Variable | Required | Purpose |
|---|---|---|
| `SUPABASE_URL` | Yes | Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Yes | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-side privileged key (used strictly on backend for verified operations and atomic RPCs) |
| `GEMINI_API_KEY` | Optional | Google Gemini API key; falls back safely if unset or rate-limited |
| `GEMINI_MODEL` | Optional | Configured in `config.py` (default `gemini-4-hydrogen`) |
| `GEMINI_MAX_CONCURRENCY` | Optional | Max parallel Gemini requests (default `8`) |
| `CORS_ORIGINS` | Yes (prod) | Exact comma-separated frontend origins (e.g. `https://farmrescue.example.com`) |
| `TRUSTED_PROXY_CIDRS` | Yes (prod) | Proxy CIDRs allowed to forward `X-Forwarded-For` (`10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,127.0.0.1/32`) — never `*` |
| `ENVIRONMENT` | Yes (prod) | Set `production` |
| `DEBUG` | Optional | Must be `false` in production |
| `ANYIO_THREAD_POOL_TOKENS` | Optional | Threadpool slots for blocking Supabase calls (default `120`) |
| `PUBLIC_CACHE_TTL_SECONDS` | Optional | TTL for public available-listings cache (default `5.0`) |
| `MAX_REQUEST_BODY_BYTES` | Optional | Payload ceiling in bytes (default `1048576` = 1 MiB) |
| `RATE_LIMIT_ENABLED` | Optional | Toggle per-client rate limiting (default `true`) |
| `RATE_LIMIT_DEFAULT_PER_MINUTE` | Optional | Per-client read cap/min (default `120`) |
| `RATE_LIMIT_WRITE_PER_MINUTE` | Optional | Per-client order/listing write cap/min (default `40`) |
| `RATE_LIMIT_MATCHING_PER_MINUTE` | Optional | Per-client matching cap/min (default `45`) |
| `RATE_LIMIT_AI_PER_MINUTE` | Optional | Per-client AI endpoint cap/min (default `20`) |

### Frontend (`farmrescue-ai/.env.local` / hosting env)
| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | Yes | Public URL of FastAPI backend (no trailing slash) |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase public anon key (NEVER expose `SUPABASE_SERVICE_ROLE_KEY` here) |
| `NEXT_PUBLIC_SITE_URL` | Recommended | Canonical HTTPS origin used for OpenGraph, `sitemap.xml`, and `robots.txt` |

---

## 3. Manual Supabase Migration Steps (Required Before Production Launch)

For fresh installs start with `backend/supabase_schema.sql`. For upgrades apply only outstanding numbered migrations. Never run historical scripts in `backend/history`. Migration 005 backfills order details from current listings because earlier values were not stored. Deploy the database before the API and UI.

Apply migrations strictly in numerical order against your Supabase SQL Editor (after reviewing and taking a database snapshot):

1. `backend/migrations/001_security_and_profile_compatibility.sql`
2. `backend/migrations/002_fix_profile_role_security.sql`
3. `backend/migrations/003_production_hardening_and_notifications.sql`
4. `backend/migrations/004_reviewed_inventory_and_notifications_hardening.sql`
5. `backend/migrations/005_order_history.sql`
6. Verify read-only using `backend/migrations/verify_production_db.sql`

After applying `003`:
- Verify RLS is enabled on `profiles`, `listings`, `orders`, and `notifications`.
- Verify `supabase_realtime` publication includes `public.notifications` (`SELECT * FROM pg_publication_tables WHERE pubname = 'supabase_realtime';`).
- Verify `create_order_with_inventory` and `transition_order_with_inventory` RPCs exist and direct client `INSERT`/`UPDATE` policies on `public.orders` are absent.
- Test with `curl https://<api-host>/api/ready` — confirm `supabase_ready: true`.

---

## 4. Production Server Commands

### Backend (Render / Linux container)
```bash
uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 4 --backlog 2048 --proxy-headers --forwarded-allow-ips="10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,127.0.0.1"
```

### Frontend
```bash
npm ci
npm run build
npm run start
```
