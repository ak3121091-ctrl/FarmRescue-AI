# FarmRescue AI

An AI-powered surplus agricultural produce recovery platform connecting farmers holding perishable harvests directly with nearby restaurants, retailers, wholesalers, and food processors.

## Architecture

- **Frontend:** Next.js 16 (App Router), TypeScript, Tailwind CSS (`src/`, `public/`)
- **Backend:** Python 3.12, FastAPI (`backend/`)
- **Database & Auth:** Supabase PostgreSQL + Supabase Auth (Email/Password + Google OAuth + Row Level Security)
- **AI & Matching:**
  - Transparent rule-based 4-factor matching engine (`POST /api/matching/recommend`):
    - **Location proximity:** 35%
    - **Quantity alignment:** 30%
    - **Freshness urgency:** 20%
    - **Price compatibility:** 15%
  - Optional Google Gemini integration for crop listing description generation and platform Q&A (`backend/app/services/ai_service.py`), with built-in fallbacks when no key is configured.

## Key Features

- **Landing Page & Indian Localization:** Hero showcase, live surplus marketplace feed (`₹` INR / `kg`), interactive AI matching evaluator, role workspace previews, and responsive navbar/mobile navigation.
- **Role-Based Authentication & Onboarding:**
  - Email/password sign-up and sign-in plus Google OAuth (`/auth/callback`, `/complete-profile`).
  - Structured Indian profile validation (`+91` 10-digit mobile numbers, State, District, City/Village, Farmer crop tags & farm location, Buyer business profile).
  - Protected dashboards for **Farmers** (`/dashboard/farmer`) and **Buyers** (`/dashboard/buyer`) via `AuthGuard`.
- **Marketplace & Order Workflows:** Create/edit/pause crop listings, run buyer/farmer matching, place direct pickup orders, and track order status transitions.

## Local Setup

### 1. Supabase Database Setup
Run [backend/supabase_schema.sql](backend/supabase_schema.sql) in your Supabase SQL Editor to create `profiles`, `listings`, `orders`, triggers, and Row Level Security policies.

If using Google OAuth, enable **Google** under `Authentication -> Providers` and add `http://localhost:3000/auth/callback` under `Authentication -> URL Configuration -> Redirect URLs`.

### 2. Backend (`backend/`)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# Edit .env with your Supabase URL, service-role key, and optional Gemini API key
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

See [backend/README.md](backend/README.md) for the complete endpoint reference and backend test commands.

### 3. Frontend (Project Root)
```powershell
npm install
Copy-Item .env.example .env.local
# Edit .env.local with NEXT_PUBLIC_API_BASE_URL, NEXT_PUBLIC_SUPABASE_URL, and NEXT_PUBLIC_SUPABASE_ANON_KEY
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.
