# Parsonage Allowance Tracker — Plan

*Drafted 2026-12-11. Phase 1 of the "pastor tax packet" idea (Oct 2026).*

## Goal

Replace the year-end scramble of filling in `Taxes/<year>/<year>_ParsonageWorksheet.numbers` with a phone-friendly site where expenses get recorded **the moment they happen** (or in a quick monthly check-in), and the year-end worksheet + receipts are generated for the CPA automatically.

**Positioning:** record-keeping and a clean CPA hand-off packet, not tax advice or tax calculation.

## Why now

- The church must designate the housing allowance **before** the year it applies to. A tool that shows your 2026 actuals by the end of December helps set the right 2027 designation.
- The 2025 worksheet's "Parsonage Allowance per W-2" cell was left blank. The app should always keep the designated amount next to the actual amount.

## Phase 1 — just for Mark (MVP)

### 1. Year setup
- Year and **designated allowance** (from the church/conference designation; it also appears on the W-2).
- Optional **fair rental value** in the year settings. It is never required, and the tool doesn't help work it out (that's for Mark and his CPA).
- Categories pre-loaded from your 2025 worksheet:
  - Purchase of Home (Down Payment, Closing Costs, Other Related Costs)
  - Rent/House Payment
  - Utilities: Electricity, Internet, Gas
  - Furniture Purchases · Remodeling Expense · Maintenance/Repairs
  - Security · Pest Control · Lawn Care
  - Cell Phone (one default category; add sub-categories such as one per person if wanted)
- Categories can be added, renamed or hidden.

### 2. Instant entry (phone)
- One screen: amount, category, date (defaults to today), merchant/note, and an optional receipt photo.
- Add it to the iPhone home screen. The page must stay light-only with inputs ≥16px (lessons from Reimburse).

### 3. Recurring items
- Set up once: house payment or rent, internet, phones, security, etc., each with its usual monthly amount.
- Each month these appear as **"pending, tap to confirm"**, so fixed costs need no typing.
- Bills that change each month (electric, gas) are recurring with **no preset amount**; you type in the amount.

### 4. Monthly check-in
- On the 1st of each month, an email says: "December: confirm 5 recurring items, enter electric bill." It links straight to the check-in screen.
- A Cloudflare Cron Trigger sends the email, using the same sender the Hub already uses.

### 5. Dashboard
- Year-to-date **actual vs. designated**, with a projected year-end total based on the pace so far.
- A plain note when actual spending is running below the designation (the unused part is generally taxable). The note says "ask your CPA", not a tax calculation.
- A month-by-category grid that matches the layout of your Numbers worksheet.

### 6. Year-end CPA packet
- **Worksheet PDF and XLSX** in the same Jan–Dec × category format as `2025_ParsonageWorksheet`, with designated, actual and excess/(shortfall) at the bottom.
- **Receipts ZIP** named `YYYY-MM-DD_category_merchant_amount.jpg`.
- A **CSV** of every entry.
- A "Next year's designation" helper: this year's actuals plus a buffer you pick, so you have a number to give the church board.

**Mark's note (2026-12-13):** the packet emails the CPA the required documentation (likely without receipts), and a separate **downloadable full-year bundle** includes the receipts, for his own records.

### 7. History
- Import the 2025 worksheet (and 2022 if wanted) so you can compare years.

## Build approach

Build it the same way as **Reimburse**, which already works and has the receipt-photo pieces:

| Piece | Choice |
|---|---|
| Location | `ChurchToolbox/FinanceTools/Parsonage/` |
| URL | `parsonage.churchtoolbox.app` |
| Backend | Plain-JS Worker (`src/worker.js`), no build step |
| Data | D1 `parsonage-db` |
| Receipts | R2 `parsonage-receipts` (receipts are private, unlike Reimburse's public-by-id links) |
| Login | Hub cookie → `id.churchtoolbox.app/api/session/verify`; all data scoped by `user_id` |
| Frontend | Single-file SPA `public/index.html` |
| Reminders | Cron Trigger (1st of month) |

### Data model (draft)
```
years       (user_id, year, designated_amount, fair_rental_value NULL, notes)
categories  (id, user_id, name, parent_id, sort, hidden)
recurring   (id, user_id, category_id, amount NULL=variable, day_of_month, active)
entries     (id, user_id, year, date, category_id, amount, merchant, note,
             status 'confirmed'|'pending', recurring_id NULL)
receipts    (id, entry_id, r2_key, filename, uploaded_at)
```

### Build order
1. Schema, Hub auth, year setup, categories seeded from 2025.
2. Instant entry, receipt upload, entry list and edit.
3. Dashboard grid and actual-vs-designated.
4. Recurring items, pending/confirm, monthly email.
5. Year-end export (XLSX/PDF/CSV/ZIP) and next-year designation helper.
6. Import 2025 worksheet.

Steps 1–3 already make it usable day to day; steps 4–5 make it something you won't forget to use.

## Decisions (answered by Mark 2026-12-11)

- **Rent or own:** Mark owns and records his mortgage payment under "Rent/House Payment". **Fair rental value is an optional field in the year settings**, never required, and the tool does not help determine it. When it is entered, the dashboard and the CPA worksheet show it next to designated and actual (the three amounts the limit is based on) with an "ask your CPA" note. The tool does not compute the excludable amount. When it is blank, only designated vs. actual is shown.
- **Cell phones:** keep both phone categories and count them in the total. Every category shows its own year total (on the dashboard and on the CPA worksheet), so a category like phones is easy to see and remove if the CPA says to. Ask the CPA before relying on them.
- **Standalone or ChurchToolbox:** ChurchToolbox FinanceTools app at `parsonage.churchtoolbox.app`, Hub login, free toolkit tile in MODULE_CATALOG, reusing Reimburse's code. It may become a paid add-on later.
- **AI receipt scanning:** left out of v1 (photo attach + typed amount). Revisit after FacilityLog's scanner is proven.

## Phase 2+ (later, not now)

- Mileage: link or merge `AppsAndWebsite/MileageTracker` (currently Google Apps Script) into the same packet.
- Other ministry/business expenses and charitable giving (MyGivingTracker) → one complete CPA packet.
- Selling it to other pastors: onboarding, pricing against MHA Tracker (~$70/yr) and My Housing Allowance (~$50/yr), with the all-in-one packet as the selling point.
