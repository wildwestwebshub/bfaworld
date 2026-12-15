// Storage for everything the Worker saves: one Durable Object with its own SQLite database.
// Tables: submissions (all online forms), settings, login_fails (sign-in rate limit),
// app_forms (forms built in the admin area, "the BFA App"), users (admin logins), ai_chats (AI form helper history).
import { DurableObject } from "cloudflare:workers";

export class MemberStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, form TEXT NOT NULL, data TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'received', amount_cents INTEGER, stripe_session TEXT, paid_at TEXT)`);
    try { this.sql.exec("ALTER TABLE submissions ADD COLUMN fee_cents INTEGER"); } catch { /* already there */ }
    this.sql.exec(`CREATE INDEX IF NOT EXISTS submissions_form ON submissions (form, id)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS login_fails (ip TEXT NOT NULL, at INTEGER NOT NULL)`);
    // draft = the version being edited (by hand or by the AI helper); live = what the public sees (null until published).
    this.sql.exec(`CREATE TABLE IF NOT EXISTS app_forms (
      id TEXT PRIMARY KEY, draft TEXT NOT NULL, live TEXT, sort INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, published_at TEXT, archived INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users (
      email TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, pw_hash TEXT NOT NULL, created_at TEXT NOT NULL, gen INTEGER NOT NULL DEFAULT 1)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ai_chats (form TEXT PRIMARY KEY, messages TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  }
  add(form, data, { status = "received", amount_cents = null, fee_cents = null } = {}) {
    return this.sql.exec(`INSERT INTO submissions (created_at, form, data, status, amount_cents, fee_cents) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      new Date().toISOString(), form, JSON.stringify(data), status, amount_cents, fee_cents).one().id;
  }
  // Processing fees collected, by month (Central time), for the owner's fee report.
  feeReport() {
    return this.sql.exec(`SELECT substr(datetime(paid_at, '-6 hours'), 1, 7) AS month, COUNT(*) AS uses, SUM(COALESCE(fee_cents, 0)) AS fees,
      SUM(COALESCE(amount_cents, 0)) AS total FROM submissions WHERE status = 'paid' GROUP BY month ORDER BY month DESC`).toArray();
  }
  setStripeSession(id, session) { this.sql.exec("UPDATE submissions SET stripe_session = ? WHERE id = ?", session, id); }
  markPaid(id, session) {
    this.sql.exec(`UPDATE submissions SET status = 'paid', paid_at = COALESCE(paid_at, ?), stripe_session = COALESCE(stripe_session, ?)
      WHERE id = ?`, new Date().toISOString(), session, id);
  }
  list(form) {
    return this.sql.exec(`SELECT id, created_at, data, status, amount_cents, paid_at FROM submissions WHERE form = ? ORDER BY id DESC`, form)
      .toArray().map(r => ({ ...r, data: JSON.parse(r.data) }));
  }
  counts() {
    return this.sql.exec(`SELECT form, COUNT(*) AS n, SUM(status = 'paid') AS paid FROM submissions GROUP BY form`).toArray();
  }
  remove(id) { this.sql.exec("DELETE FROM submissions WHERE id = ?", id); }
  // Random key used to sign admin sign-in cookies; made once and kept.
  signingKey() {
    const row = this.sql.exec("SELECT v FROM settings WHERE k = 'signing_key'").toArray()[0];
    if (row) return row.v;
    let s = ""; for (const b of crypto.getRandomValues(new Uint8Array(32))) s += String.fromCharCode(b);
    this.sql.exec("INSERT INTO settings (k, v) VALUES ('signing_key', ?)", btoa(s));
    return btoa(s);
  }
  // At most 8 wrong passwords per IP address per 15 minutes.
  loginBlocked(ip) {
    this.sql.exec("DELETE FROM login_fails WHERE at < ?", Date.now() - 15 * 60 * 1000);
    return this.sql.exec("SELECT COUNT(*) AS n FROM login_fails WHERE ip = ?", ip).one().n >= 8;
  }
  loginFailed(ip) { this.sql.exec("INSERT INTO login_fails (ip, at) VALUES (?, ?)", ip, Date.now()); }

  // ---- settings (JSON values): "payments" = Kate's processing fee + Stripe connected account
  getSetting(k) {
    const row = this.sql.exec("SELECT v FROM settings WHERE k = ?", k).toArray()[0];
    return row ? JSON.parse(row.v) : null;
  }
  setSetting(k, v) { this.sql.exec("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v)); }

  // ---- forms built in the admin area
  appForms(includeArchived = false) {
    return this.sql.exec(`SELECT id, draft, live, sort, updated_at, updated_by, published_at, archived FROM app_forms
      ${includeArchived ? "" : "WHERE archived = 0"} ORDER BY sort, id`).toArray()
      .map(r => ({ ...r, draft: JSON.parse(r.draft), live: r.live ? JSON.parse(r.live) : null }));
  }
  appForm(id) {
    const r = this.sql.exec("SELECT id, draft, live, sort, updated_at, updated_by, published_at, archived FROM app_forms WHERE id = ?", id).toArray()[0];
    return r ? { ...r, draft: JSON.parse(r.draft), live: r.live ? JSON.parse(r.live) : null } : null;
  }
  createAppForm(id, draft, by) {
    const now = new Date().toISOString();
    const sort = (this.sql.exec("SELECT COALESCE(MAX(sort), 90) AS m FROM app_forms").one().m || 90) + 10;
    this.sql.exec("INSERT INTO app_forms (id, draft, sort, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)",
      id, JSON.stringify(draft), sort, now, now, by);
  }
  saveDraft(id, draft, by) {
    this.sql.exec("UPDATE app_forms SET draft = ?, updated_at = ?, updated_by = ? WHERE id = ?", JSON.stringify(draft), new Date().toISOString(), by, id);
  }
  publish(id, by) {
    const now = new Date().toISOString();
    this.sql.exec("UPDATE app_forms SET live = draft, published_at = ?, updated_at = ?, updated_by = ?, archived = 0 WHERE id = ?", now, now, by, id);
  }
  unpublish(id, by) { this.sql.exec("UPDATE app_forms SET live = NULL, updated_at = ?, updated_by = ? WHERE id = ?", new Date().toISOString(), by, id); }
  // Archive hides a form everywhere but keeps it and its submissions; nothing is deleted.
  archive(id, on, by) {
    this.sql.exec("UPDATE app_forms SET archived = ?, live = CASE WHEN ? THEN NULL ELSE live END, updated_at = ?, updated_by = ? WHERE id = ?",
      on ? 1 : 0, on ? 1 : 0, new Date().toISOString(), by, id);
  }
  setSort(id, sort) { this.sql.exec("UPDATE app_forms SET sort = ? WHERE id = ?", sort, id); }

  // ---- admin users (Kate's owner password stays in ADMIN_PASSWORD_HASH; these are extra logins)
  users() { return this.sql.exec("SELECT email, name, role, created_at FROM users ORDER BY name").toArray(); }
  user(email) { return this.sql.exec("SELECT email, name, role, pw_hash, gen FROM users WHERE email = ?", email).toArray()[0] || null; }
  saveUser(email, name, role, pw_hash) {
    this.sql.exec(`INSERT INTO users (email, name, role, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role, pw_hash = excluded.pw_hash, gen = gen + 1`,
      email, name, role, pw_hash, new Date().toISOString());
  }
  removeUser(email) { this.sql.exec("DELETE FROM users WHERE email = ?", email); }

  // ---- AI helper conversation per form (kept exactly as sent and received, append-only)
  aiChat(form) {
    const r = this.sql.exec("SELECT messages FROM ai_chats WHERE form = ?", form).toArray()[0];
    return r ? JSON.parse(r.messages) : [];
  }
  saveAiChat(form, messages) {
    this.sql.exec("INSERT INTO ai_chats (form, messages, updated_at) VALUES (?, ?, ?) ON CONFLICT(form) DO UPDATE SET messages = excluded.messages, updated_at = excluded.updated_at",
      form, JSON.stringify(messages), new Date().toISOString());
  }
  clearAiChat(form) { this.sql.exec("DELETE FROM ai_chats WHERE form = ?", form); }
}

export const store = env => env.MEMBERS.get(env.MEMBERS.idFromName("members"));
