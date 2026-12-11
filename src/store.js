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
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER,
    name TEXT NOT NULL,
    meta TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_chat ON sessions(chat_id, status);
  CREATE INDEX IF NOT EXISTS idx_events_name ON events(name);
`);

const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userCols.includes('lang')) db.exec("ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'ru'");

const SESSION_TTL = 24 * 60 * 60 * 1000;

export function ensureUser(from, refBy = null) {
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(from.id);
  if (existing) {
    db.prepare('UPDATE users SET username = ?, first_name = ? WHERE id = ?').run(from.username || null, from.first_name || null, from.id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(from.id);
  }
  db.prepare(
    'INSERT INTO users (id, username, first_name, created_at, free_left, ref_by) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(from.id, from.username || null, from.first_name || null, now, config.freeDocs, refBy);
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
    payments: count('SELECT COUNT(*) AS n FROM payments'),
    revenue: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM payments').get().n,
    revenueToday: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE created_at > ?').get(day).n,
    proUsers: count('SELECT COUNT(*) AS n FROM users WHERE pro_until > ?', Date.now()),
    started: count("SELECT COUNT(*) AS n FROM events WHERE name = 'doc_start'"),
    paidSessions: count("SELECT COUNT(*) AS n FROM events WHERE name = 'doc_paid'"),
  };
}

export function activeUserIds() {
  return db.prepare('SELECT id FROM users WHERE blocked = 0').all().map((r) => r.id);
}
