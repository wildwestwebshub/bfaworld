// Storage for everything the Worker saves: one Durable Object with its own SQLite database.
// Tables: submissions (all online forms), settings, login_fails (sign-in rate limit).
import { DurableObject } from "cloudflare:workers";

export class MemberStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, form TEXT NOT NULL, data TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'received', amount_cents INTEGER, stripe_session TEXT, paid_at TEXT)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS submissions_form ON submissions (form, id)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS login_fails (ip TEXT NOT NULL, at INTEGER NOT NULL)`);
  }
  add(form, data, { status = "received", amount_cents = null } = {}) {
    return this.sql.exec(`INSERT INTO submissions (created_at, form, data, status, amount_cents) VALUES (?, ?, ?, ?, ?) RETURNING id`,
      new Date().toISOString(), form, JSON.stringify(data), status, amount_cents).one().id;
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
}

export const store = env => env.MEMBERS.get(env.MEMBERS.idFromName("members"));
