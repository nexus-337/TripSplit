# TripSplit

**Collaborative Multi-Stop Trip Planner, Group Workspace & Smart Expense Settlement**

TripSplit is a mobile-first Next.js 15 web application for planning multi-stop and round-trip group journeys, tracking shared and multi-currency expenses with deterministic late-joiner and early-exit fairness, chatting in real time, and settling up with minimal transactions.

---

## Table of Contents

- [Core Features](#core-features)
- [Additional & Power Features](#additional--power-features)
- [How Fairness, Splitting & Settlement Work](#how-fairness-splitting--settlement-work)
- [Tech Stack & Architecture](#tech-stack--architecture)
- [Database Schema Overview](#database-schema-overview)
- [Environment Variables](#environment-variables)
- [Local Development Setup](#local-development-setup)
- [Deploying to Vercel + Neon](#deploying-to-vercel--neon)
- [Testing & Scripts](#testing--scripts)

---

## Core Features

### 1. Collaborative Trips, Invites & Governance
- **One-Way & Round-Trip Journeys:** Create `ONE_WAY` or `ROUND_TRIP` trips with origin, destination, dates, base currency (`INR` default across 11 supported currencies), IANA timezone (`Asia/Kolkata` default + automatic browser detection), and optional overall + per-category budgets.
- **Instant Invites:** Share short invite codes or `/join/[code]` links so friends can join immediately without a slow sign-up flow.
- **Late-Joiner & Early-Exit Support:** Tracks member join timestamps (`joinedAt`), optional early departure timestamps (`leftAt` / self-service **Leave Trip** / Admin reactivation), and optional route stop windows (`entryStopId` / `exitStopId`). Stops bound to a member's entry/exit window are protected from accidental deletion or overwrite.
- **Role Safeguards & 4 Permission Presets:**
  - The Trip Creator (`isCreator`) is permanently an active `ADMIN` and is the sole owner of the trip's permissions policy.
  - Choose from `BALANCED`, `STRICT_ADMIN`, `OPEN_COLLAB`, or a `CUSTOM` 7-operation matrix covering route edits, reordering, deletion, expense creation/editing/deletion, and settlement recording.
- **Reopen-Safe Trip Lifecycle:** **Close Trip & Settle** locks route, expense, settings, and role/bound edits while keeping settlement actions and display name/UPI updates available; **Reopen Trip** restores editing cleanly without losing prior settlement transfers.

### 2. Dynamic Multi-Stop Route & Leg Planning
- **Stops, Phases & Return Mirroring:** Manage `ORIGIN`, `INTERMEDIATE`, `DESTINATION`, `RETURN_STOP`, and `RETURN_HOME` stops with notes, timestamps, stay durations, 1-click **Mirror Outbound Stops**, custom return legs, and safe conversion back to `ONE_WAY`.
- **Place Search & Map Pin Picker:** Autocomplete via `/api/places/suggest` (OpenStreetMap Photon + fallback city index + PostgreSQL `geocode_cache`) alongside an interactive click-on-map coordinate picker (`MapPinPicker`).
- **Travel Modes & Parallel Leg Variants:** Assign `CAR`, `BUS`, `TRAIN`, `FLIGHT`, `BIKE`, or `WALK` per leg, and attach parallel **Leg Variants** (`route_leg_variants`) when different group members take different transport on the same leg.
- **Google Maps Integration:** 1-click **Open in Google Maps** links for full outbound/return itineraries as well as individual legs and variants.
- **Concurrency & Schedule Awareness:** Optimistic locking (`routeVersion` + stop row `version` returning `409 Conflict`), two-phase atomic SQL reordering, inferred **"Currently at / En route"** stage banners, and client-side GPS **"Nearest Stop"** auto-tagging when adding expenses.

### 3. Expense Tracking & Deterministic Splitting
- **Categories:** `STAY`, `FOOD`, `TRANSPORT`, `ACTIVITIES`, `SHOPPING`, and `OTHER`.
- **4 Split Modes:** `EQUAL`, `EXACT`, `PERCENTAGE` (`0.01%` basis-point precision), and `SHARES` (weighted shares such as `1x`, `1.5x`, `2x`).
- **Fixed / Pre-Booked Tag (`isAdvanceFixed`):** Flag advance hotel bookings, train tickets, and rentals in the expense ledger and CSV export.
- **Multi-Currency + FX Scaling:** Log expenses in `INR`, `USD`, `EUR`, `GBP`, `AED`, `THB`, `SGD`, `JPY`, `AUD`, `CAD`, or `KWD` (handling 0-, 2-, and 3-decimal minor units cleanly via `BigInt` math and configurable `fxRateMicros`).

---

## Additional & Power Features

- **Real-Time Group Chat (`Chat` Tab):** Built-in collaborative trip chat showing active and departed member chips, unread badges, and lightweight message appends (`SendMessageResponseDTO`).
- **Cross-Browser Secret Login Codes:** Zero-password onboarding paired with signed, revocable `HttpOnly` session cookies (`{ uid, ver, exp }`). Users can generate, reveal, and copy a personal **Secret Login Code** (`TSK-XXXX-XXXX-XXXX`) to restore all joined/created trips on any other browser (`AES-256-GCM` encrypted at rest + `HMAC-SHA256` lookup hash).
- **Live Multi-Tab & Cross-Device Sync:** Instant cross-tab propagation via `BroadcastChannel` plus visibility-aware adaptive delta polling (`/api/trips/[id]/sync`) and a full chronological **Activity Log**.
- **Interactive Multi-Stop Route Map:** Leaflet + OpenStreetMap map (`RouteMap`) with numbered stop markers, per-stop spend popups, color-coded/dashed legs, and dark/light theme support (`next-themes`).
- **AI Stop Companion (Non-Monetary):** Generates arrival summaries, top places to visit, local foods, and practical tips via Google Gemini (`gemini-2.5-flash`) with prompt boundary sanitization, Zod schema validation, a 30-day PostgreSQL cache (`stop_guides_cache`), and a deterministic curated fallback when offline or unconfigured. Never touches currency or split math.
- **Settlement Toolkit, Charts & Exports:**
  - Live analytics powered by Recharts (Category Breakdown, Day-Wise Spending Trend, Paid vs. Consumed comparison, and budget progress bars).
  - Direct pairwise balances and minimized settlement plan side-by-side.
  - Idempotent 1-step **Mark Paid** and **Void** settlement controls (`settlement_payments` with `409 IDEMPOTENCY_CONFLICT` protection).
  - **UPI Pay Deep Links + Scannable QR Code** for `INR` trips and 1-click **Copy WhatsApp Summary**.
  - **RFC-4180 CSV Export** (with formula-injection neutralization) and **Print / PDF** summary styling.
- **1-Click Live Demo Sandbox (`RAJDEMO`):** Launches the pre-loaded *"Rajasthan Heritage Loop"* (`Delhi -> Jaipur -> Ajmer -> Pushkar -> Udaipur` with Aman, Riya, Karan, and Day-4 joiner Neha) and an interactive demo actor/role switcher.
- **Production Hardening:**
  - Postgres-backed distributed rate limiting (`rate_limits`) across auth/recovery, session creation, invite lookups, trip/demo creation, geocoding, AI stop guides, and chat, respecting trusted proxy headers (`x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`).
  - Strict `Content-Security-Policy` and security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`) plus JSON `Content-Type` enforcement.

---

## How Fairness, Splitting & Settlement Work

### 1. Participation Window Eligibility (`src/domain/eligibility.ts`)
- Every member has a participation window `[joinedAt, leftAt ?? +∞)`.
- **`DATE`-precision expenses** compare `YYYY-MM-DD` calendar dates formatted in `trip.timezone` so timezone boundaries never exclude a same-day joiner.
- **`TIMESTAMP`-precision expenses** compare exact UTC instants so expenses logged earlier/later on the same day correctly exclude/include members who joined mid-day or left early.
- Standard users cannot include ineligible members in a split; **Trip Admins** can explicitly override participation checks when needed (`isAdminOverride`).

### 2. Integer Minor-Unit Conservation & Minimum-Transaction Settlement (`src/domain/finance.ts`)
- All monetary values are stored in 64-bit integer minor units (`bigint` in PostgreSQL, e.g., paise for `INR`, fils for `KWD`, yen for `JPY`).
- **Hamilton Largest-Remainder Allocation (`allocateLargestRemainder`):** Uses exact `BigInt` quotients and distributes `+1` remainder minor units deterministically by largest remainder (tie-breaking by `memberId`), guaranteeing $\sum \text{shares} = \text{expenseTotal}$.
- **Reopen-Safe Net Balance Formula:**
  $$\text{netBalance}_i = \text{expensePaid}_i - \text{expenseConsumed}_i + \text{settlementsPaidOut}_i - \text{settlementsReceived}_i$$
- **Minimum-Transaction Simplification (`simplifyDebts`):**
  1. Nets circular debts to zero and cancels exact opposing pairs (`+X` and `-X`).
  2. For $N \le 12$ remaining non-zero balances, runs exact $O(3^N)$ bitmask subset-partition DP to maximize independent zero-sum subgroups (reducing total transfers to $N - k$).
  3. Falls back cleanly to greedy creditor/debtor matching ($\le N - 1$ transfers) when $N > 12$.

---

## Tech Stack & Architecture

- **Framework:** Next.js 15 (App Router, React 19, TypeScript)
- **Database & ORM:** Neon Serverless PostgreSQL + Drizzle ORM (`@neondatabase/serverless`)
- **UI & Charts:** Tailwind CSS v4, Lucide Icons, Recharts, Leaflet + OpenStreetMap, `qrcode`, `next-themes`
- **Validation & Tests:** Zod, Vitest

```text
src/
├── contracts/          # Shared TypeScript DTOs & Zod request/payload schemas
├── domain/             # Pure deterministic math, currency/FX, eligibility, route logic & permissions
├── server/
│   ├── auth/           # HMAC-SHA256 session tokens & AES-256-GCM secret login code crypto
│   ├── db/             # Drizzle Neon pool singleton, schema, and RAJDEMO seed script
│   ├── http/           # Error handling, JSON/UUID guards, and distributed Postgres rate limiter
│   └── services/       # Transactional business logic (trips, routes, expenses, settlements, chat, AI, geocoding)
├── app/
│   ├── api/            # Next.js App Router REST endpoints
│   ├── join/[code]/    # Invite join page
│   ├── trips/[id]/     # Trip workspace page
│   └── page.tsx        # Landing page, demo launcher, trip creation & secret-code recovery
└── frontend/
    ├── components/     # Workspace tabs (Overview, Route, Expenses, Chat, Settle), Map, Modals, Primitives
    ├── lib/            # Client API wrapper & BroadcastChannel helpers
    └── theme/          # ThemeProvider (Dark / Light mode)
tests/                  # Vitest suites covering contracts, domain math, permissions & server hardening
```

---

## Database Schema Overview

Defined in [`src/server/db/schema.ts`](src/server/db/schema.ts):

| Group | Tables |
| --- | --- |
| **Auth & Security** | `user_accounts`, `rate_limits` |
| **Trips & Members** | `trips`, `trip_members` |
| **Route & Legs** | `route_stops`, `route_legs`, `route_leg_variants`, `route_leg_variant_members` |
| **Finance & Budgets** | `expenses`, `expense_splits`, `category_budgets`, `settlement_payments` |
| **Collaboration & Cache** | `trip_messages`, `activity_logs`, `geocode_cache`, `stop_guides_cache` |

---

## Environment Variables

Configure these variables in `.env.local` for local development (or Vercel Project Settings in production):

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | **Yes** | Pooled Neon PostgreSQL connection string (`-pooler` hostname) |
| `DIRECT_URL` | For CLI migrations | Direct Neon connection string used by `drizzle-kit` (falls back to `DATABASE_URL` if unset) |
| `SESSION_SECRET` | **Yes in Prod** | Secret key (`≥ 16` chars; recommend `openssl rand -hex 32`) used for signing session cookies and encrypting/hashing secret login codes |
| `GEMINI_API_KEY` | Optional | Google Gemini API key for AI Stop Companion (uses curated fallback if omitted) |
| `GEMINI_MODEL` | Optional | Override default Gemini model (`gemini-3.5-flash-lite`, with `gemini-3.5-flash` fallback) |
| `GEOCODER_USER_AGENT` | Optional | Custom `User-Agent` sent to Photon / Nominatim geocoding APIs |

### Example `.env.local`

```dotenv
# Required: Neon PostgreSQL (pooled URL for app runtime, direct URL for Drizzle CLI migrations)
DATABASE_URL="postgresql://neondb_owner:<password>@<ep-endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=require"
DIRECT_URL="postgresql://neondb_owner:<password>@<ep-endpoint>.<region>.aws.neon.tech/neondb?sslmode=require"

# Required in production (minimum 16 chars; generate with: openssl rand -hex 32)
SESSION_SECRET="<64-char-hex-secret>"

# Optional: enables live Gemini AI stop guides (uses built-in curated guides if omitted)
GEMINI_API_KEY="<your-google-gemini-api-key>"

# Optional: custom User-Agent sent to Photon / Nominatim geocoding services
GEOCODER_USER_AGENT="TripSplit/1.0 (https://your-app.vercel.app; you@example.com)"
```

---

## Local Development Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Create `.env.local`** with `DATABASE_URL`, `DIRECT_URL`, `SESSION_SECRET`, and optionally `GEMINI_API_KEY` and `GEOCODER_USER_AGENT`.

3. **Push the schema and seed the canonical `RAJDEMO` trip:**
   ```bash
   npm run db:push
   npm run db:seed
   ```

4. **Start the development server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

---

## Deploying to Vercel + Neon

1. **Prepare your Neon database:** Push the Drizzle schema and run the seed script against your production Neon database:
   ```bash
   DIRECT_URL="<prod-direct-url>" DATABASE_URL="<prod-pooled-url>" npm run db:push
   DATABASE_URL="<prod-pooled-url>" npm run db:seed
   ```
   *(If you point Vercel to a fresh Neon DB, generate a dedicated production `SESSION_SECRET` via `openssl rand -hex 32`. If you share an existing Neon DB, reuse the same `SESSION_SECRET` so existing secret login codes remain valid.)*
2. **Import the GitHub repo** in Vercel (**Add New -> Project** -> Next.js defaults).
3. **Add Environment Variables** (`DATABASE_URL`, `SESSION_SECRET`, and optional `GEMINI_API_KEY` / `GEOCODER_USER_AGENT`) under **Project Settings -> Environment Variables**.
4. **Deploy / Redeploy** and verify live demo launch (`/join/RAJDEMO`), secret-code recovery, place search, and settlement views.

---

## Testing & Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run Next.js development server |
| `npm run build` | Build optimized production bundle |
| `npm run start` | Serve production build |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit & hardening suites (`tests/*.test.ts`) |
| `npm run db:push` | Push Drizzle schema to PostgreSQL |
| `npm run db:seed` | Seed / verify canonical `RAJDEMO` trip and creator roles |
| `npm run db:studio` | Open Drizzle Studio database explorer |
