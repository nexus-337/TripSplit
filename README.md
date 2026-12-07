# TripSplit — Collaborative Multi-Stop Trip Planner & Smart Expense Settlement

TripSplit is a collaborative, mobile-first web application for planning multi-stop group trips, tracking shared & multi-currency expenses with deterministic late-joiner and early-exit fairness, and settling at the end with provably minimal transactions.

---

## Key Features (Core Requirements)

- **Collaborative Trip & Group Management:**
  - Create One-Way or Round-Trip journeys (`ONE_WAY` | `ROUND_TRIP`) with origin, destination, dates, base currency (`INR` default + 10 more ISO-4217 currencies), timezone (`Asia/Kolkata` default), and optional budget.
  - Invite members via shareable `/join/[code]` links or short join codes.
  - Tracks exact join timestamps (`joinedAt`) and optional route stop bounds (`entryStopId` / `exitStopId`), and supports marking members as **Left / Inactive** (`leftAt`) so departed members are excluded from subsequent expenses while still settling prior balances.
  - **Immutable Creator & Configurable Permissions:** The Trip Creator (`isCreator`) is permanently an active `ADMIN` and is the only role allowed to modify the trip's permission preset (`BALANCED`, `STRICT_ADMIN`, `OPEN_COLLAB`, or `CUSTOM` 7-operation matrix). Promoted Admins can manage members/stops/expenses without overriding Creator safeguards.
- **Dynamic Multi-Stop & Round-Trip Route Planning:**
  - Origin, Destination, arbitrary intermediate stops, and Return Journey phases (`OUTBOUND` / `RETURN`) with 1-click **Mirror Outbound Stops** or completely custom return routes.
  - Place Autocomplete (`/api/places/suggest` backed by Photon/OSM + CDN caching) and interactive **Click-on-Map Pin Picker** for accurate stop coordinates.
  - Parallel travel options (`route_leg_variants`) per leg so independent travellers can ride/fly differently on the same leg.
  - Atomic bulk-SQL route reordering with optimistic locking (`routeVersion` & row `version` returning `409 Conflict`), loading feedback, and `ON DELETE SET NULL` protection for expenses.
  - Zero-tedium schedule-inferred **"Currently at / En route"** status banner and 1-tap client-side GPS **"Nearest Stop"** auto-tagging when adding expenses.
- **Smart Expense Tracking & Deterministic Splitting:**
  - Categories: `STAY`, `FOOD`, `TRANSPORT`, `ACTIVITIES`, `SHOPPING`, `OTHER`.
  - Split modes: `EQUAL`, `EXACT`, `PERCENTAGE (%)`, and `SHARES (1x / 1.5x / 2x)`.
  - Upfront / fixed booking flag (`isAdvanceFixed`) for pre-paid hotels, train tickets, and rentals.
  - Exact integer minor-unit math (paise/cents) with Hamilton largest-remainder rounding so `sum(splits) === expenseTotal` always holds.
- **Live Running Balances & End-of-Trip Settlement Dashboard:**
  - Real-time net balance (`Paid − Consumed + Settlements Sent − Settlements Received`) per member.
  - Closing the trip presents Total Cost, Per-Person Average, Category Breakdown chart, Day-Wise Spending Trend chart, Paid vs. Consumed comparison chart, and the Minimized Settlement Plan.

---

## Extra Features Implemented (Section 6)

1. **Interactive Multi-Stop Route Map:** Built with Leaflet + OpenStreetMap (with CSS dark-mode tile styling), showing numbered stop pins, stop spend popups, mode-colored/dashed route legs, DB-cached Nominatim + Photon geocoding, and zero API keys required.
2. **Live Multi-User Sync & Activity Feed:** Instant cross-tab sync via `BroadcastChannel` + visibility-aware adaptive delta sync (`/api/trips/[id]/sync?since=N`) over pooled Neon connections, plus a chronological trip activity log.
3. **1-Click Pre-Loaded Demo Trip ("Rajasthan Heritage Loop") + Evaluator Switcher:** Spawns an isolated sandbox matching Section 9 (`Delhi → Jaipur → Ajmer → Pushkar → Udaipur`; Aman, Riya, Karan, and Day-4 joiner Neha) with a per-tab demo role switcher.
4. **Smart Settlement Toolkit:** Record `Paid` transfers (carried across trip reopen/edits), undo mistakes, 1-click **Copy WhatsApp Summary**, and **UPI Pay Deep Link + Scannable QR Code** for INR trips.
5. **AI Stop Companion (Non-Monetary Only):** Suggests arrival/transit notes, top places to visit, and famous local foods per stop via Google Gemini API (`gemini-2.5-flash`) with a curated deterministic fallback. Never touches monetary calculations.
6. **Multi-Currency Expenses + ISO-4217 FX Conversion:** Log expenses in `USD`, `EUR`, `GBP`, `JPY`, `KWD`, `THB`, `AED`, `SGD`, etc., scaled accurately across 0-, 2-, and 3-decimal currencies using `BigInt` arithmetic.
7. **Extended Split Modes (`%` & Weighted Shares):** Support `0.01%` precision percentage splits and `1x / 1.5x / 2x` weighted shares with exact remainder conservation.
8. **Trip & Category Budget Tracker + CSV / Print-PDF Export:** Optional overall & per-category budgets with progress bars, RFC-4180 CSV ledger export, and print-ready PDF summary reports.

---

## How the Late-Joiner & Settlement Logic Works

### 1. Late-Joiner & Early-Exit Eligibility (`src/domain/eligibility.ts`)
- Each member has a participation window `[joinedAt, leftAt ?? +∞)`.
- Expenses record both `incurredAt` (UTC timestamp) and `incurredPrecision` (`DATE` | `TIMESTAMP`):
  - **`DATE` precision:** Compares `YYYY-MM-DD` calendar dates formatted in the trip's `timezone` (`Asia/Kolkata` by default). This avoids midnight UTC/IST offset mismatches when logging date-only expenses on the same calendar day a member joined.
  - **`TIMESTAMP` precision:** Compares exact UTC instants (`incurredAt >= joinedAt` and `incurredAt <= leftAt`), distinguishing sequential expenses logged before vs. after someone joins or exits on the same day.
- Regular members cannot charge out-of-window members; **Trip Admins** can explicitly override eligibility (`isAdminOverride = true`).

### 2. Deterministic Rounding & Minimum-Transaction Settlement (`src/domain/finance.ts`)
- All monetary figures are stored and computed in **integer minor units** (e.g., paise for INR, yen for JPY, fils for KWD).
- **Splitting (`allocateLargestRemainder`):** Uses `BigInt` multiplication/division and distributes any remainder `+1` minor unit deterministically to participants sorted by largest fractional remainder (tie-breaking by `memberId`), guaranteeing $\sum \text{shares} \equiv \text{total}$.
- **Balance Equation (Reopen-Safe):**
  $$\text{netBalance}_i = \text{expensePaid}_i - \text{expenseConsumed}_i + \text{settlementsPaidOut}_i - \text{settlementsReceived}_i$$
  Analytics totals count expenses only, while recorded `settlement_payments` credit remaining balances cleanly even if a trip is reopened and edited later.
- **Debt Simplification (`simplifyDebts`):**
  1. Nets all member balances (circular debts `A → B → C → A` collapse to `0`).
  2. Cancels exact opposing pairs (`+X` and `-X`), which is provably optimality-preserving.
  3. Runs exact $O(3^N)$ bitmask zero-sum subset partition DP when $N \le 12$ remaining non-zero balances to maximize independent zero-sum subgroups, falling back to greedy largest-creditor/largest-debtor matching ($\le N - 1$ transfers) for larger groups.

---

## Tech Stack & Architecture

- **Framework:** Next.js 15 (App Router, TypeScript)
- **Database & ORM:** Neon Serverless PostgreSQL + Drizzle ORM (`@neondatabase/serverless`)
- **Styling & Visualization:** Tailwind CSS v4 (Dark-First Fintech UI + Light Mode toggle via `next-themes`), Recharts, Leaflet + OpenStreetMap
- **Validation & Testing:** Zod, Vitest
- **Architecture Boundary:** Strictly separated `src/contracts/` (DTOs & Zod schemas), `src/domain/` (pure deterministic logic), `src/server/` (Drizzle DB, services, auth), `src/app/api/` (REST JSON APIs), and `src/frontend/` (isolated UI layer consuming `/api/**` JSON only).

---

## Local Setup & Environment Variables

1. Clone the repository and install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and configure:
   ```bash
   cp .env.example .env.local
   ```
   - `DATABASE_URL`: Neon pooled connection string (`-pooler` hostname)
   - `DIRECT_URL`: Neon direct connection string (for `drizzle-kit push`)
   - `SESSION_SECRET`: 32+ byte random hex string (`openssl rand -hex 32`)
   - `GEMINI_API_KEY`: *(Optional)* Google AI Studio Gemini key for AI Stop Companion
3. Push schema & seed the canonical demo trip (`RAJDEMO`):
   ```bash
   npm run db:push
   npm run db:seed
   ```
4. Run tests and start development server:
   ```bash
   npm test
   npm run dev
   ```
