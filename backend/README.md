# FarmRescue AI — Backend

FastAPI backend for **FarmRescue AI**, an AI-powered surplus agricultural produce recovery platform connecting farmers with nearby buyers (restaurants, retailers, wholesalers, and food processors).

## Project Structure

```text
backend/
├── app/
│   ├── main.py                  # FastAPI app factory, CORS, exception handlers
│   ├── api/
│   │   └── routes/
│   │       ├── health.py        # GET /api/health
│   │       ├── listings.py      # CRUD /api/listings
│   │       ├── matching.py      # POST /api/matching/recommend
│   │       ├── orders.py        # Orders & status workflow /api/orders
│   │       └── ai.py            # Gemini-powered description & chat /api/ai/*
│   ├── core/
│   │   ├── config.py            # Typed environment configuration
│   │   └── supabase.py          # Supabase client & PostgREST error handling
│   ├── models/
│   │   ├── listing.py           # Listing Pydantic schemas & freshness validation
│   │   ├── order.py             # Order schemas & status transition rules
│   │   └── user.py              # Profile & buyer preference schemas
│   ├── services/
│   │   ├── matching_service.py  # Transparent rule-based matching engine
│   │   └── ai_service.py        # Gemini API integration + safe fallbacks
│   └── utils/
│       └── helpers.py           # Haversine distance, unit conversion, text helpers
├── tests/
│   └── test_api.py              # API, validation, matching, and fallback tests
├── supabase_schema.sql          # PostgreSQL schema for profiles, listings, orders
├── requirements.txt
├── .env.example
└── .gitignore
```

---

## 1. Backend Setup & Virtual Environment (Windows PowerShell)

Open **Windows PowerShell** in the project root (`Farmer/`) and run:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

> **Note:** If PowerShell blocks script execution, allow local scripts for your user once:
> ```powershell
> Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
> ```

---

## 2. Dependency Installation

With `.venv` activated, upgrade `pip` and install requirements:

```powershell
python -m pip install --upgrade pip
pip install -r requirements.txt
```

---

## 3. Environment Variable Configuration

Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

Edit `backend/.env` with your credentials:

| Variable | Required | Description |
|---|---|---|
| `SUPABASE_URL` | Yes (for DB routes) | Your Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (recommended) | Supabase `service_role` key for server-side CRUD (keep secret!) |
| `SUPABASE_ANON_KEY` | Optional fallback | Supabase `anon` key (subject to RLS policies) |
| `GEMINI_API_KEY` | Optional | Google Gemini API key; if omitted, `/api/ai/*` returns structured fallback responses |
| `GEMINI_MODEL` | Optional | Gemini model ID (default: `gemini-4-hydrogen`) |
| `FRONTEND_URL` | Optional | Next.js origin for CORS (default: `http://localhost:3000`) |
| `CORS_ORIGINS` | Optional | Comma-separated allowed origins |

> **Database Setup:** Open the **Supabase SQL Editor** in your Supabase Dashboard and execute `backend/supabase_schema.sql` to create the `profiles`, `listings`, and `orders` tables, triggers, constraints, indexes, and RLS policies.

If Supabase is not configured, database-backed endpoints cleanly return `503 Service Unavailable` with a clear configuration message instead of faking data.

---

## 4. Running FastAPI

From inside `backend/` with `.venv` activated:

```powershell
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Interactive API documentation will be available at:
- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`

To run the automated test suite:

```powershell
pytest
```

---

## 5. API Endpoints

### Health
- `GET /api/health` — Check backend status and non-sensitive integration readiness (`supabase_configured`, `gemini_configured`).

### Listings
- `POST /api/listings` — Create a surplus crop listing (**requires Bearer token**, `farmer` role, matching `farmer_id`).
- `GET /api/listings` — List/filter crop listings (`available` listings are public; non-`available` listings require authentication as the owning farmer).
- `GET /api/listings/{listing_id}` — Retrieve one listing (`available` listings are public; non-`available` listings require owner authentication).
- `PUT /api/listings/{listing_id}` — Update a listing (**requires Bearer token**, `farmer` role, listing owner).
- `DELETE /api/listings/{listing_id}` — Delete a listing (**requires Bearer token**, `farmer` role, listing owner).

### AI Matching (Transparent Rule-Based Engine)
- `POST /api/matching/recommend` — Recommend suitable listings for a buyer (`buyer_preferences` is public against `available` listings; `buyer_id` requires matching `buyer` auth) or suitable buyers for a listing (`listing_id` requires owning `farmer` auth).
  - Scoring weights:
    - **Location compatibility:** `35%`
    - **Quantity compatibility:** `30%`
    - **Freshness / urgency:** `20%`
    - **Price compatibility:** `15%`
  - Every recommendation returns `total_score`, `breakdown` (score + weight + contribution + reason per factor), and a concise `explanation`.

### Orders
- `POST /api/orders` — Create a buyer purchase request (**requires Bearer token**, `buyer` role, matching `buyer_id`).
- `GET /api/orders` — List orders (**requires Bearer token**, scoped to the authenticated buyer or farmer).
- `GET /api/orders/{order_id}` — Retrieve one order (**requires Bearer token**, order participant only).
- `PATCH /api/orders/{order_id}/status` — Update order status (**requires Bearer token**; buyers can only set `cancelled`, farmers manage fulfillment transitions).

### AI Assistant
- `POST /api/ai/generate-description` — Generate a clear crop listing description (uses Gemini when `GEMINI_API_KEY` is set, otherwise returns a clean template fallback).
- `POST /api/ai/chat` — Answer questions about crop listings and the platform (uses Gemini + live Supabase listing context when available, otherwise returns a rule-based fallback).

---

## 6. Connecting the Next.js 16 Frontend

1. In your Next.js root `.env.local`, configure the backend base URL:

   ```env
   NEXT_PUBLIC_API_URL=http://localhost:8000/api
   ```

2. Ensure `FRONTEND_URL` / `CORS_ORIGINS` in `backend/.env` matches your Next.js URL (default `http://localhost:3000`).

3. Example fetch calls from Next.js App Router (Client or Server Components):

   ```ts
   const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api";

   // Fetch available listings
   const res = await fetch(`${API_BASE}/listings?status=available`, {
     cache: "no-store",
   });
   const data = await res.json();

   // Request rule-based matching recommendations
   const matchRes = await fetch(`${API_BASE}/matching/recommend`, {
     method: "POST",
     headers: { "Content-Type": "application/json" },
     body: JSON.stringify({
       buyer_preferences: {
         location: "Fresno, CA",
         desired_quantity: 100,
         desired_unit: "kg",
         max_price_per_unit: 2.0,
         preferred_crops: ["Tomatoes"],
       },
     }),
   });
   const recommendations = await matchRes.json();
   ```
