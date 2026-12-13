# Parsonage — Claude Instructions

Parsonage (housing) allowance tracker for pastors: record expenses instantly or in a monthly check-in, track actual vs. designated allowance, and produce a year-end CPA packet. ChurchToolbox pastor's toolkit, FinanceTools.

**Status:** build steps 1 and 2 written and tested locally (step 1 on 2026-12-11; step 2, expenses + private receipts + dashboard restyle, on 2026-12-13). D1 `parsonage-db` and R2 `parsonage-receipts` were created on 2026-12-13 and `schema.sql` has been run on the remote D1 (all 5 tables). **Worker not deployed yet**: deploy with `npm run deploy` or by importing the repo in the Cloudflare dashboard. Repo: github.com/markon88/parsonage-allowance-tool. Plan + decisions: **`PLAN.md`**.

## Layout
- `src/worker.js`: API. `GET /api/state` (seeds default categories on first visit, then returns years + categories), `PUT /api/years/:year`, `POST /api/categories`, `PATCH /api/categories/:id` (name/note/hidden), `POST /api/categories/:id/move` (up/down among siblings).
  Expenses: `GET /api/entries?year=` (with receipt file details), `POST /api/entries`, `PATCH|DELETE /api/entries/:id` (delete also removes its receipts from R2). Amount can't be 0; a refund is a negative amount (the form has a "This is a refund" box, since the iPhone number pad has no minus key) and lowers the totals. Category must be the user's own and have no sub-categories (an edit may keep its current one).
  Receipts: `POST /api/entries/:id/receipts?filename=` (raw file body; photos and PDF only, 15 MB max), `GET /api/receipts/:id` (owner only, `Cache-Control: private, no-store`), `DELETE /api/receipts/:id`. R2 key = receipt id. `receipts.user_id` is checked on every request. There is no public receipt link.
- `public/index.html`: single-file SPA. Home is a dashboard (year chips, recorded-so-far vs designated bar, counts, by-category totals, five most recent), plus all-expenses list by month, add/edit expense form with receipts, year settings, categories editor. Cream and burgundy palette (Mark picked it Dec 13, 2026): cream background `#f8f1e6`, burgundy header `#6b1f2a` and main color `--accent #7a2433`, rose-tan second color `#c08a77` for category bars, serif (Source Serif 4, Georgia fallback) for the big total.
- `schema.sql`: idempotent (`npm run db:init`). Tables: `user_settings`, `years`, `categories`, `entries`, `receipts`. `entries.status`/`recurring_id` are for build step 4.
- `screenshots/dashboard-sample.png`: still of the dashboard with made-up sample data.
- Categories: one level of nesting; a category with sub-categories is a group heading, and expenses go only to categories without sub-categories. Hiding a group hides its children. Categories are hidden, never deleted.
- Seeding runs in one D1 batch with the `user_settings` insert, so racing first loads can't double-seed.
- Local testing: Hub login doesn't work on localhost. Test from a scratch copy whose `getUser` reads an `X-Test-User` header; never add a bypass to the real worker. Test data is always made up; never Mark's real figures.

## Ground rules
- **Record-keeping plus a CPA hand-off packet, never tax advice or tax calculation.** Wording such as "ask your CPA" is fine; computing taxable amounts as advice is not.
- **Build it like Reimburse** (`../Reimburse/`, read its CLAUDE.md): plain-JS Worker, D1, R2, single-file SPA, Hub cookie auth via `id.churchtoolbox.app/api/session/verify`, all data scoped by `user_id`. No frameworks, no build step, nothing Mark didn't ask for.
- Receipts are **private** (do not copy Reimburse's public-by-id `/r/:id` pattern).
- iOS: light-only page, inputs ≥16px.
- No AI receipt scanning yet (deferred until FacilityLog is proven).

## Source data
- Mark's current worksheets: `~/Documents/Taxes/<year> Taxes/<year>_ParsonageWorksheet.numbers` (2025 also has an `.xlsx`). The category list and Jan–Dec grid layout come from the 2025 sheet.

## Portfolio status (shared across all projects)

@~/Documents/AppsAndWebsite/HQ/PORTFOLIO.md
