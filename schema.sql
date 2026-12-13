-- Parsonage allowance tracker. Idempotent: safe to run again (npm run db:init).
-- Every table is scoped by user_id (the Hub user id).

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY,
  categories_seeded_at TEXT -- set once, when the default categories are created
);

CREATE TABLE IF NOT EXISTS years (
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  designated_amount REAL,      -- housing allowance designated by the church (also on the W-2)
  fair_rental_value REAL,      -- optional; never required
  notes TEXT DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, year)
);

-- A category with sub-categories is a group heading (e.g. "Utility Expenses");
-- expenses are recorded against the categories that have no sub-categories.
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,              -- NULL = top level
  note TEXT DEFAULT '',        -- small hint shown under the name
  sort INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_categories_user ON categories(user_id);

-- Expenses (build step 2). year is the calendar year of date, kept for fast per-year queries.
-- status and recurring_id are for build step 4 (recurring items); new entries are 'confirmed'.
CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  date TEXT NOT NULL,          -- YYYY-MM-DD
  category_id TEXT NOT NULL,
  amount REAL NOT NULL,
  merchant TEXT DEFAULT '',    -- payee
  note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'confirmed', -- 'confirmed' | 'pending'
  recurring_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_entries_user_year ON entries(user_id, year, date);

-- Receipt files live in R2 (bucket parsonage-receipts) under key = receipt id.
-- Private: served only through /api/receipts/:id to the owner (user_id), never by public link.
CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT,
  size INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_receipts_entry ON receipts(entry_id);
CREATE INDEX IF NOT EXISTS idx_receipts_user ON receipts(user_id);
