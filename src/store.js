import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
const db = new DatabaseSync(config.dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT,
    first_name TEXT,
    created_at INTEGER NOT NULL,
    free_left INTEGER NOT NULL DEFAULT 0,
    pro_until INTEGER NOT NULL DEFAULT 0,
    ref_by INTEGER,
    docs_done INTEGER NOT NULL DEFAULT 0,
    blocked INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    doc_id TEXT NOT NULL,
    answers TEXT NOT NULL DEFAULT '{}',
    step INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'filling',
    msg_id INTEGER,
    edit_mode INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    charge_id TEXT NOT NULL UNIQUE,
    chat_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    amount INTEGER NOT NULL,
    session_id INTEGER,
    created_at INTEGER NOT NULL,
    refunded INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER,
    name TEXT NOT NULL,
    meta TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_state (
    chat_id INTEGER PRIMARY KEY,
    action TEXT NOT NULL,
    data TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS promos (
    code TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    amount INTEGER NOT NULL,
    max_uses INTEGER NOT NULL DEFAULT 0,
    uses INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS promo_uses (
    code TEXT NOT NULL,
    chat_id INTEGER NOT NULL,
    used_at INTEGER NOT NULL,
    PRIMARY KEY (code, chat_id)
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_chat ON sessions(chat_id, status);
  CREATE INDEX IF NOT EXISTS idx_events_name ON events(name);
`);

const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userCols.includes('lang')) db.exec("ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'ru'");
if (!userCols.includes('biz_until')) db.exec('ALTER TABLE users ADD COLUMN biz_until INTEGER NOT NULL DEFAULT 0');
const payCols = db.prepare('PRAGMA table_info(payments)').all().map((c) => c.name);
if (!payCols.includes('refunded')) db.exec('ALTER TABLE payments ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0');

const SESSION_TTL = 24 * 60 * 60 * 1000;
const ADMIN_STATE_TTL = 60 * 60 * 1000;

export function getSetting(key, def) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : def;
}

export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

export function ensureUser(from, refBy = null) {
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(from.id);
  if (existing) {
    db.prepare('UPDATE users SET username = ?, first_name = ? WHERE id = ?').run(from.username || null, from.first_name || null, from.id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(from.id);
  }
  const free = Number(getSetting('free_docs', config.freeDocs));
  db.prepare(
    'INSERT INTO users (id, username, first_name, created_at, free_left, ref_by) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(from.id, from.username || null, from.first_name || null, now, Number.isFinite(free) ? free : config.freeDocs, refBy);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(from.id);
}

export function getUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

export function updateUser(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sql = `UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
  db.prepare(sql).run(...keys.map((k) => fields[k]), id);
}

export function isPro(user) {
  return !!user && user.pro_until > Date.now();
}

export function isBiz(user) {
  return !!user && user.biz_until > Date.now();
}

export function getActiveSession(chatId) {
  const row = db
    .prepare("SELECT * FROM sessions WHERE chat_id = ? AND status IN ('filling','confirm','awaiting_payment') ORDER BY id DESC LIMIT 1")
    .get(chatId);
  if (!row) return null;
  if (Date.now() - row.updated_at > SESSION_TTL) {
    db.prepare("UPDATE sessions SET status = 'expired' WHERE id = ?").run(row.id);
    return null;
  }
  return hydrate(row);
}

export function getSession(id) {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
  return row ? hydrate(row) : null;
}

function hydrate(row) {
  let answers = {};
  try {
    answers = JSON.parse(row.answers);
  } catch {
    answers = {};
  }
  return { ...row, answers };
}

export function createSession(chatId, docId) {
  const now = Date.now();
  db.prepare("UPDATE sessions SET status = 'cancelled' WHERE chat_id = ? AND status IN ('filling','confirm','awaiting_payment')").run(chatId);
  const res = db
    .prepare('INSERT INTO sessions (chat_id, doc_id, answers, step, status, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)')
    .run(chatId, docId, '{}', 'filling', now, now);
  return getSession(Number(res.lastInsertRowid));
}

export function updateSession(id, patch) {
  const fields = { updated_at: Date.now() };
  if (patch.answers !== undefined) fields.answers = JSON.stringify(patch.answers);
  for (const k of ['step', 'status', 'msg_id', 'edit_mode']) {
    if (patch[k] !== undefined) fields[k] = patch[k];
  }
  const keys = Object.keys(fields);
  db.prepare(`UPDATE sessions SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), id);
  return getSession(id);
}

export function recordPayment({ chargeId, chatId, kind, amount, sessionId = null }) {
  const res = db
    .prepare('INSERT OR IGNORE INTO payments (charge_id, chat_id, kind, amount, session_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(chargeId, chatId, kind, amount, sessionId, Date.now());
  return res.changes > 0;
}

export function getPayment(chargeId) {
  return db.prepare('SELECT * FROM payments WHERE charge_id = ?').get(chargeId) || null;
}

export function markRefunded(chargeId) {
  db.prepare('UPDATE payments SET refunded = 1 WHERE charge_id = ?').run(chargeId);
}

export function addEvent(chatId, name, meta = null) {
  db.prepare('INSERT INTO events (chat_id, name, meta, created_at) VALUES (?, ?, ?, ?)').run(chatId, name, meta ? JSON.stringify(meta) : null, Date.now());
}

export function countEvents(chatId, name) {
  return db.prepare('SELECT COUNT(*) AS n FROM events WHERE chat_id = ? AND name = ?').get(chatId, name).n;
}

export function stats() {
  const day = Date.now() - 24 * 60 * 60 * 1000;
  const count = (sql, ...params) => db.prepare(sql).get(...params).n;
  return {
    users: count('SELECT COUNT(*) AS n FROM users'),
    usersToday: count('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', day),
    docsDone: count('SELECT COUNT(*) AS n FROM sessions WHERE status = ?', 'done'),
    docsToday: count("SELECT COUNT(*) AS n FROM sessions WHERE status = 'done' AND updated_at > ?", day),
    payments: count('SELECT COUNT(*) AS n FROM payments WHERE refunded = 0'),
    revenue: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE refunded = 0').get().n,
    revenueToday: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE refunded = 0 AND created_at > ?').get(day).n,
    proUsers: count('SELECT COUNT(*) AS n FROM users WHERE pro_until > ?', Date.now()),
    bizUsers: count('SELECT COUNT(*) AS n FROM users WHERE biz_until > ?', Date.now()),
    started: count("SELECT COUNT(*) AS n FROM events WHERE name = 'doc_start'"),
    paidSessions: count("SELECT COUNT(*) AS n FROM events WHERE name = 'doc_paid'"),
  };
}

export function adminStats() {
  const now = Date.now();
  const day = now - 24 * 60 * 60 * 1000;
  const week = now - 7 * 24 * 60 * 60 * 1000;
  const count = (sql, ...params) => db.prepare(sql).get(...params).n;
  return {
    users: count('SELECT COUNT(*) AS n FROM users'),
    usersToday: count('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', day),
    usersWeek: count('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', week),
    lang: {
      ru: count("SELECT COUNT(*) AS n FROM users WHERE lang != 'ua'"),
      ua: count("SELECT COUNT(*) AS n FROM users WHERE lang = 'ua'"),
    },
    docsDone: count("SELECT COUNT(*) AS n FROM sessions WHERE status = 'done'"),
    docsToday: count("SELECT COUNT(*) AS n FROM sessions WHERE status = 'done' AND updated_at > ?", day),
    payments: count('SELECT COUNT(*) AS n FROM payments WHERE refunded = 0'),
    revenue: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE refunded = 0').get().n,
    revenueToday: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE refunded = 0 AND created_at > ?').get(day).n,
    proUsers: count('SELECT COUNT(*) AS n FROM users WHERE pro_until > ?', now),
    bizUsers: count('SELECT COUNT(*) AS n FROM users WHERE biz_until > ?', now),
    blocked: count('SELECT COUNT(*) AS n FROM users WHERE blocked = 1'),
    started: count("SELECT COUNT(*) AS n FROM events WHERE name = 'doc_start'"),
    paidSessions: count("SELECT COUNT(*) AS n FROM events WHERE name = 'doc_paid'"),
    freeSessions: count("SELECT COUNT(*) AS n FROM events WHERE name = 'doc_free'"),
    topDocs: db.prepare("SELECT doc_id, COUNT(*) AS n FROM sessions WHERE status = 'done' GROUP BY doc_id ORDER BY n DESC LIMIT 10").all(),
  };
}

export function activeUserIds() {
  return db.prepare('SELECT id FROM users WHERE blocked = 0').all().map((r) => r.id);
}

export function segmentIds(filter = 'all') {
  let sql = 'SELECT id FROM users WHERE blocked = 0';
  const params = [];
  if (filter === 'ru') sql += " AND lang != 'ua'";
  else if (filter === 'ua') sql += " AND lang = 'ua'";
  else if (filter === 'paid') sql += ' AND id IN (SELECT DISTINCT chat_id FROM payments WHERE refunded = 0)';
  else if (filter === 'pro') {
    sql += ' AND pro_until > ?';
    params.push(Date.now());
  } else if (filter === 'biz') {
    sql += ' AND biz_until > ?';
    params.push(Date.now());
  }
  return db.prepare(sql).all(...params).map((r) => r.id);
}

export const segmentCount = (filter) => segmentIds(filter).length;

export function getAdminState(chatId) {
  const row = db.prepare('SELECT * FROM admin_state WHERE chat_id = ?').get(chatId);
  if (!row) return null;
  if (Date.now() - row.updated_at > ADMIN_STATE_TTL) {
    db.prepare('DELETE FROM admin_state WHERE chat_id = ?').run(chatId);
    return null;
  }
  let data = {};
  try {
    data = row.data ? JSON.parse(row.data) : {};
  } catch {
    data = {};
  }
  return { action: row.action, data };
}

export function setAdminState(chatId, action, data = {}) {
  db.prepare(
    'INSERT INTO admin_state (chat_id, action, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET action = excluded.action, data = excluded.data, updated_at = excluded.updated_at',
  ).run(chatId, action, JSON.stringify(data), Date.now());
}

export function clearAdminState(chatId) {
  db.prepare('DELETE FROM admin_state WHERE chat_id = ?').run(chatId);
}

export function findUser(query) {
  const q = String(query).trim().replace(/^@/, '');
  if (!q) return null;
  if (/^\d+$/.test(q)) return getUser(Number(q));
  return db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)').get(q) || null;
}

export function recentUsers(limit = 10) {
  return db.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT ?').all(limit);
}

export function userSummary(chatId) {
  return {
    docs: db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE chat_id = ? AND status = 'done'").get(chatId).n,
    payments: db.prepare('SELECT COUNT(*) AS n FROM payments WHERE chat_id = ? AND refunded = 0').get(chatId).n,
    revenue: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE chat_id = ? AND refunded = 0').get(chatId).n,
    refs: db.prepare('SELECT COUNT(*) AS n FROM users WHERE ref_by = ?').get(chatId).n,
  };
}

export function grantDocs(chatId, n) {
  db.prepare('UPDATE users SET free_left = MAX(0, free_left + ?) WHERE id = ?').run(n, chatId);
  return getUser(chatId);
}

export function setFreeDocs(chatId, n) {
  db.prepare('UPDATE users SET free_left = ? WHERE id = ?').run(Math.max(0, n), chatId);
  return getUser(chatId);
}

export function grantPro(chatId, days) {
  const u = getUser(chatId);
  if (!u) return null;
  const base = Math.max(Date.now(), u.pro_until || 0);
  db.prepare('UPDATE users SET pro_until = ? WHERE id = ?').run(base + days * 86400000, chatId);
  return getUser(chatId);
}

export function revokePro(chatId) {
  db.prepare('UPDATE users SET pro_until = 0 WHERE id = ?').run(chatId);
  return getUser(chatId);
}

export function grantBiz(chatId, days) {
  const u = getUser(chatId);
  if (!u) return null;
  const base = Math.max(Date.now(), u.biz_until || 0);
  db.prepare('UPDATE users SET biz_until = ? WHERE id = ?').run(base + days * 86400000, chatId);
  return getUser(chatId);
}

export function revokeBiz(chatId) {
  db.prepare('UPDATE users SET biz_until = 0 WHERE id = ?').run(chatId);
  return getUser(chatId);
}

export function setBlocked(chatId, blocked) {
  db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(blocked ? 1 : 0, chatId);
  return getUser(chatId);
}

export function recentPayments(limit = 10) {
  return db
    .prepare('SELECT p.*, u.username FROM payments p LEFT JOIN users u ON u.id = p.chat_id ORDER BY p.id DESC LIMIT ?')
    .all(limit);
}

export function allPayments() {
  return db.prepare('SELECT p.*, u.username FROM payments p LEFT JOIN users u ON u.id = p.chat_id ORDER BY p.id DESC').all();
}

export function createPromo({ code, kind, amount, maxUses }) {
  db.prepare('INSERT INTO promos (code, kind, amount, max_uses, created_at) VALUES (?, ?, ?, ?, ?)').run(code, kind, amount, maxUses, Date.now());
  return getPromo(code);
}

export function getPromo(code) {
  return db.prepare('SELECT * FROM promos WHERE code = ?').get(code) || null;
}

export function listPromos() {
  return db.prepare('SELECT * FROM promos ORDER BY created_at DESC LIMIT 20').all();
}

export function disablePromo(code) {
  db.prepare('UPDATE promos SET active = 0 WHERE code = ?').run(code);
}

export function usePromo(code, chatId) {
  const promo = getPromo(code);
  if (!promo) return { ok: false, error: 'not_found' };
  if (!promo.active) return { ok: false, error: 'inactive' };
  if (promo.max_uses > 0 && promo.uses >= promo.max_uses) return { ok: false, error: 'limit' };
  const res = db.prepare('INSERT OR IGNORE INTO promo_uses (code, chat_id, used_at) VALUES (?, ?, ?)').run(code, chatId, Date.now());
  if (res.changes === 0) return { ok: false, error: 'used' };
  db.prepare('UPDATE promos SET uses = uses + 1 WHERE code = ?').run(code);
  return { ok: true, promo };
}
