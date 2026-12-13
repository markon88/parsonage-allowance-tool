// Parsonage: housing allowance tracker (ChurchToolbox pastor's toolkit).
// Record-keeping and a CPA hand-off packet only, never tax advice or tax calculation.
// Receipts are private: kept in R2 and served only to their owner through /api/receipts/:id.
// Auth: shared .churchtoolbox.app session cookie, checked against the Hub
// (id.churchtoolbox.app/api/session/verify). No local accounts; every query is scoped by user_id.

const HUB_VERIFY = 'https://id.churchtoolbox.app/api/session/verify';

// Default categories, from Mark's 2025 Minister's Parsonage Expense Worksheet (same order),
// except his two per-person phone lines are one generic "Cell Phone" (users add sub-categories if they want).
const DEFAULT_CATEGORIES = [
  { name: 'Purchase of Home', children: ['Down Payment', 'Closing Costs', 'Other Related Costs'] },
  { name: 'Rent/House Payment' },
  { name: 'Utility Expenses', note: 'If not already included in house or rent payment',
    children: ['Electricity', 'Internet', 'Gas'] },
  { name: 'Furniture Purchases' },
  { name: 'Remodeling Expense' },
  { name: 'Maintenance/Repairs' },
  { name: 'Security' },
  { name: 'Pest Control' },
  { name: 'Lawn Care' },
  { name: 'Cell Phone' },
];

async function getUser(request) {
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  const res = await fetch(HUB_VERIFY, { headers: { Cookie: cookie } });
  if (!res.ok) return null;
  return res.json(); // { userId, email, name, modules, churchRoles }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

// '' / null / undefined → null; otherwise a non-negative number rounded to cents, or NaN if invalid.
function money(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

// Receipts: photos and PDFs only, up to 15 MB. Anything else is refused, because the file is
// served back on this site to its owner.
const RECEIPT_TYPES = /^(image\/(jpeg|png|gif|webp|heic|heif)|application\/pdf)$/;
const RECEIPT_MAX = 15 * 1024 * 1024;

// Like money(), but allows a minus sign (refunds). Returns NaN if invalid.
function signedMoney(v) {
  const n = Number(v);
  return v === '' || v === null || !Number.isFinite(n) ? NaN : Math.round(n * 100) / 100;
}

const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));

// Checks an expense's fields. Returns { error } or { row } ready to save.
// A category must be one of the user's own and have no sub-categories. An edit may keep the
// category it already has, even if that category has since been hidden or given sub-categories.
async function readEntry(env, uid, b, cur = null) {
  const date = b.date !== undefined ? String(b.date) : cur?.date;
  if (!isDate(date)) return { error: 'Pick a date' };
  // A refund is a negative amount; it lowers the totals. Zero is refused.
  const amount = b.amount !== undefined ? signedMoney(b.amount) : cur?.amount;
  if (!Number.isFinite(amount) || amount === 0) return { error: 'Enter an amount (not 0)' };
  const categoryId = b.category_id !== undefined ? String(b.category_id) : cur?.category_id;
  if (!cur || categoryId !== cur.category_id) {
    const cat = await env.DB.prepare(
      `SELECT id, hidden FROM categories c WHERE id = ? AND user_id = ?
         AND NOT EXISTS (SELECT 1 FROM categories k WHERE k.parent_id = c.id)`
    ).bind(categoryId, uid).first();
    if (!cat) return { error: 'Pick a category' };
  }
  return { row: {
    date,
    year: Number(date.slice(0, 4)),
    amount,
    category_id: categoryId,
    merchant: b.merchant !== undefined ? String(b.merchant).trim() : (cur?.merchant ?? ''),
    note: b.note !== undefined ? String(b.note).trim() : (cur?.note ?? ''),
  } };
}

// Creates the default categories the first time a user opens the app. The user_settings
// insert and the category inserts run in one batch (one transaction), so a second
// request racing this one fails on the primary key and adds nothing.
async function seedCategories(env, uid) {
  const done = await env.DB.prepare('SELECT categories_seeded_at FROM user_settings WHERE user_id = ?').bind(uid).first();
  if (done?.categories_seeded_at) return;
  const insert = env.DB.prepare(
    'INSERT INTO categories (id, user_id, name, parent_id, note, sort) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const stmts = [
    env.DB.prepare("INSERT INTO user_settings (user_id, categories_seeded_at) VALUES (?, datetime('now'))").bind(uid),
  ];
  DEFAULT_CATEGORIES.forEach((c, i) => {
    const id = crypto.randomUUID();
    stmts.push(insert.bind(id, uid, c.name, null, c.note || '', i));
    (c.children || []).forEach((name, j) => stmts.push(insert.bind(crypto.randomUUID(), uid, name, id, '', j)));
  });
  try {
    await env.DB.batch(stmts);
  } catch (err) {
    if (!/UNIQUE|PRIMARY KEY/i.test(err.message)) throw err; // another request seeded first
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    try {
      if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

      const user = await getUser(request);
      if (!user) return json({ error: 'Not logged in' }, 401);
      const uid = user.userId;
      let m;

      // --- Everything the page needs on load ---
      if (pathname === '/api/state' && method === 'GET') {
        await seedCategories(env, uid);
        const [{ results: years }, { results: categories }] = await env.DB.batch([
          env.DB.prepare('SELECT year, designated_amount, fair_rental_value, notes FROM years WHERE user_id = ? ORDER BY year DESC').bind(uid),
          env.DB.prepare('SELECT id, name, parent_id, note, sort, hidden FROM categories WHERE user_id = ? ORDER BY sort, created_at').bind(uid),
        ]);
        return json({ user: { name: user.name, email: user.email }, years, categories });
      }

      // --- Years: create or update one year's settings ---
      m = pathname.match(/^\/api\/years\/(\d{4})$/);
      if (m && method === 'PUT') {
        const year = Number(m[1]);
        if (year < 2000 || year > 2100) return json({ error: 'Pick a year between 2000 and 2100' }, 400);
        const b = await request.json();
        const designated = money(b.designated_amount);
        const frv = money(b.fair_rental_value);
        if (Number.isNaN(designated) || Number.isNaN(frv)) return json({ error: 'Amounts must be numbers of 0 or more' }, 400);
        await env.DB.prepare(
          `INSERT INTO years (user_id, year, designated_amount, fair_rental_value, notes) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, year) DO UPDATE SET designated_amount = excluded.designated_amount,
             fair_rental_value = excluded.fair_rental_value, notes = excluded.notes, updated_at = datetime('now')`
        ).bind(uid, year, designated, frv, String(b.notes || '').trim()).run();
        return json({ ok: true });
      }

      // --- Categories ---
      if (pathname === '/api/categories' && method === 'POST') {
        const b = await request.json();
        const name = String(b.name || '').trim();
        if (!name) return json({ error: 'Name is required' }, 400);
        const parentId = b.parent_id || null;
        if (parentId) {
          // Only one level of nesting: the parent must be one of this user's top-level categories.
          const parent = await env.DB.prepare(
            'SELECT id FROM categories WHERE id = ? AND user_id = ? AND parent_id IS NULL'
          ).bind(parentId, uid).first();
          if (!parent) return json({ error: 'Group not found' }, 404);
        }
        const last = await env.DB.prepare(
          'SELECT MAX(sort) AS s FROM categories WHERE user_id = ? AND parent_id IS ?'
        ).bind(uid, parentId).first();
        const id = crypto.randomUUID();
        await env.DB.prepare(
          'INSERT INTO categories (id, user_id, name, parent_id, sort) VALUES (?, ?, ?, ?, ?)'
        ).bind(id, uid, name, parentId, (last?.s ?? -1) + 1).run();
        return json({ id }, 201);
      }

      m = pathname.match(/^\/api\/categories\/([0-9a-f-]{36})$/);
      if (m && method === 'PATCH') {
        const cur = await env.DB.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ?').bind(m[1], uid).first();
        if (!cur) return json({ error: 'Not found' }, 404);
        const b = await request.json();
        const name = b.name !== undefined ? String(b.name).trim() : cur.name;
        if (!name) return json({ error: 'Name is required' }, 400);
        await env.DB.prepare('UPDATE categories SET name = ?, note = ?, hidden = ? WHERE id = ?').bind(
          name,
          b.note !== undefined ? String(b.note).trim() : cur.note,
          b.hidden !== undefined ? (b.hidden ? 1 : 0) : cur.hidden,
          cur.id
        ).run();
        return json({ ok: true });
      }

      // Move a category up or down among its siblings (swaps sort with the neighbour).
      m = pathname.match(/^\/api\/categories\/([0-9a-f-]{36})\/move$/);
      if (m && method === 'POST') {
        const { dir } = await request.json();
        const { results: sibs } = await env.DB.prepare(
          `SELECT id FROM categories WHERE user_id = ? AND parent_id IS
             (SELECT parent_id FROM categories WHERE id = ? AND user_id = ?)
           ORDER BY sort, created_at`
        ).bind(uid, m[1], uid).all();
        const i = sibs.findIndex(s => s.id === m[1]);
        if (i < 0) return json({ error: 'Not found' }, 404);
        const j = dir === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= sibs.length) return json({ ok: true });
        [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
        // Renumber the whole sibling list so sort values stay clean.
        const upd = env.DB.prepare('UPDATE categories SET sort = ? WHERE id = ? AND user_id = ?');
        await env.DB.batch(sibs.map((s, k) => upd.bind(k, s.id, uid)));
        return json({ ok: true });
      }

      // --- Expenses ---
      // One year's expenses, newest first, each with its receipts (file details only).
      if (pathname === '/api/entries' && method === 'GET') {
        const year = Number(url.searchParams.get('year'));
        if (!(year >= 2000 && year <= 2100)) return json({ error: 'Pick a year' }, 400);
        const [{ results: entries }, { results: receipts }] = await env.DB.batch([
          env.DB.prepare(
            `SELECT id, date, category_id, amount, merchant, note, status FROM entries
             WHERE user_id = ? AND year = ? ORDER BY date DESC, created_at DESC`
          ).bind(uid, year),
          env.DB.prepare(
            `SELECT r.id, r.entry_id, r.filename, r.content_type, r.size FROM receipts r
             JOIN entries e ON e.id = r.entry_id WHERE r.user_id = ? AND e.year = ? ORDER BY r.created_at`
          ).bind(uid, year),
        ]);
        const byEntry = {};
        for (const r of receipts) (byEntry[r.entry_id] ||= []).push(r);
        for (const e of entries) e.receipts = byEntry[e.id] || [];
        return json({ year, entries });
      }

      if (pathname === '/api/entries' && method === 'POST') {
        const { error, row } = await readEntry(env, uid, await request.json());
        if (error) return json({ error }, 400);
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO entries (id, user_id, year, date, category_id, amount, merchant, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(id, uid, row.year, row.date, row.category_id, row.amount, row.merchant, row.note).run();
        return json({ id }, 201);
      }

      m = pathname.match(/^\/api\/entries\/([0-9a-f-]{36})$/);
      if (m && method === 'PATCH') {
        const cur = await env.DB.prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?').bind(m[1], uid).first();
        if (!cur) return json({ error: 'Not found' }, 404);
        const { error, row } = await readEntry(env, uid, await request.json(), cur);
        if (error) return json({ error }, 400);
        await env.DB.prepare(
          `UPDATE entries SET year = ?, date = ?, category_id = ?, amount = ?, merchant = ?, note = ?
           WHERE id = ? AND user_id = ?`
        ).bind(row.year, row.date, row.category_id, row.amount, row.merchant, row.note, cur.id, uid).run();
        return json({ ok: true });
      }

      if (m && method === 'DELETE') {
        const cur = await env.DB.prepare('SELECT id FROM entries WHERE id = ? AND user_id = ?').bind(m[1], uid).first();
        if (!cur) return json({ error: 'Not found' }, 404);
        const { results } = await env.DB.prepare(
          'SELECT id FROM receipts WHERE entry_id = ? AND user_id = ?'
        ).bind(cur.id, uid).all();
        if (results.length) await env.RECEIPTS.delete(results.map(r => r.id));
        await env.DB.batch([
          env.DB.prepare('DELETE FROM receipts WHERE entry_id = ? AND user_id = ?').bind(cur.id, uid),
          env.DB.prepare('DELETE FROM entries WHERE id = ? AND user_id = ?').bind(cur.id, uid),
        ]);
        return json({ ok: true });
      }

      // --- Receipts (private: every request checks the owner) ---
      // Upload: the request body is the file itself; ?filename= gives its name.
      m = pathname.match(/^\/api\/entries\/([0-9a-f-]{36})\/receipts$/);
      if (m && method === 'POST') {
        const entry = await env.DB.prepare('SELECT id FROM entries WHERE id = ? AND user_id = ?').bind(m[1], uid).first();
        if (!entry) return json({ error: 'Expense not found' }, 404);
        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!RECEIPT_TYPES.test(contentType)) return json({ error: 'Receipts must be a photo or a PDF' }, 415);
        const size = Number(request.headers.get('Content-Length') || 0);
        if (!size) return json({ error: 'The file is empty' }, 400);
        if (size > RECEIPT_MAX) return json({ error: 'File too large (15 MB max)' }, 413);
        const filename = (url.searchParams.get('filename') || 'receipt').replace(/[\r\n"\\/]/g, '_').slice(0, 200);
        const id = crypto.randomUUID();
        await env.RECEIPTS.put(id, request.body, { httpMetadata: { contentType } });
        await env.DB.prepare(
          'INSERT INTO receipts (id, entry_id, user_id, filename, content_type, size) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(id, entry.id, uid, filename, contentType, size).run();
        return json({ id, filename }, 201);
      }

      m = pathname.match(/^\/api\/receipts\/([0-9a-f-]{36})$/);
      if (m && method === 'GET') {
        const r = await env.DB.prepare(
          'SELECT id, filename, content_type FROM receipts WHERE id = ? AND user_id = ?'
        ).bind(m[1], uid).first();
        if (!r) return json({ error: 'Not found' }, 404);
        const obj = await env.RECEIPTS.get(r.id);
        if (!obj) return json({ error: 'Not found' }, 404);
        return new Response(obj.body, { headers: {
          'Content-Type': r.content_type || 'application/octet-stream',
          'Content-Disposition': `inline; filename="${r.filename}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        } });
      }

      if (m && method === 'DELETE') {
        const r = await env.DB.prepare('SELECT id FROM receipts WHERE id = ? AND user_id = ?').bind(m[1], uid).first();
        if (!r) return json({ error: 'Not found' }, 404);
        await env.RECEIPTS.delete(r.id);
        await env.DB.prepare('DELETE FROM receipts WHERE id = ? AND user_id = ?').bind(r.id, uid).run();
        return json({ ok: true });
      }

      return json({ error: 'Not found' }, 404);
    } catch (err) {
      console.log(JSON.stringify({ level: 'error', path: pathname, message: err.message }));
      return json({ error: 'Server error' }, 500);
    }
  },
};
