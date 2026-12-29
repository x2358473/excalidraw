import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as auth from "./auth.mjs";
import { config } from "./config.mjs";
import { backupTo, db, DB_PATH, now } from "./db.mjs";
import * as invites from "./invites.mjs";
import * as store from "./store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// All three are env-configurable (defaults: excalidraw_admin / 12h / 200).
const ADMIN_COOKIE = config.adminCookieName;
const ADMIN_TTL_MS = config.adminSessionMs;
const PAGE_SIZE_MAX = config.adminPageSizeMax;

// ---------------------------------------------------------------------------
// credentials
//
// The admin password is `SYNC_ADMIN_TOKEN`. When it is unset the whole admin
// surface is disabled (404), so a default install exposes nothing.
// ---------------------------------------------------------------------------
const enabled = () => config.adminToken.length > 0;

const keyOf = () =>
  crypto.createHash("sha256").update(config.adminToken).digest();

const sign = (payload) =>
  crypto.createHmac("sha256", keyOf()).update(payload).digest("base64url");

const equal = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const issueCookie = () => {
  const exp = now() + ADMIN_TTL_MS;
  const value = `${exp}.${sign(String(exp))}`;
  return [
    `${ADMIN_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.floor(ADMIN_TTL_MS / 1000)}`,
    config.cookieSecure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
};

const clearCookie = () =>
  [
    `${ADMIN_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0",
    config.cookieSecure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");

const isAdmin = (req) => {
  if (!enabled()) {
    return false;
  }
  // 1) machine access: curl -H "X-Admin-Token: ..."
  const header = req.headers["x-admin-token"];
  if (typeof header === "string" && header && equal(header, config.adminToken)) {
    return true;
  }
  // 2) browser access: signed, expiring cookie (the token itself never leaves
  //    the server, so a leaked cookie cannot be turned back into the password)
  const raw = auth.parseCookies(req.headers.cookie)[ADMIN_COOKIE];
  if (!raw) {
    return false;
  }
  const [exp, sig] = raw.split(".");
  if (!exp || !sig) {
    return false;
  }
  const expMs = Number(exp);
  if (!Number.isFinite(expMs) || expMs < now()) {
    return false;
  }
  return equal(sign(exp), sig);
};

/**
 * Who is calling, if anyone. Two kinds of principal share the console:
 *  - a user row with `role = 'admin'` logging in with e-mail + password;
 *  - the `SYNC_ADMIN_TOKEN` bearer, which is a break-glass root that keeps
 *    working even if every admin account is deleted.
 */
const currentAdmin = (req) => {
  if (!enabled() && !hasRoleAdmin()) {
    return null;
  }
  const user = auth.sessionUser(auth.parseCookies(req.headers.cookie)[config.cookieName]);
  if (user && user.role === "admin") {
    return { actor: user.email, via: "session", user };
  }
  return isAdmin(req) ? { actor: "token", via: "token", user: null } : null;
};

const hasRoleAdmin = () =>
  !!db.prepare("SELECT 1 AS x FROM users WHERE role = 'admin' LIMIT 1").get();

const audit = (req, actor, action, target, detail) => {
  try {
    db.prepare(
      `INSERT INTO audit_log (at, actor, action, target, detail, ip)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      now(),
      String(actor || "unknown"),
      action,
      target ? String(target) : null,
      detail ? JSON.stringify(detail) : null,
      auth.clientIp(req),
    );
  } catch (error) {
    console.error("[sync] audit write failed", error);
  }
};

/**
 * Promote the account named by `SYNC_ADMIN_EMAIL` at boot. Creating a whole
 * admin user from the environment is convenient on a fresh install and keeps
 * the very first login from depending on the shared token.
 */
const bootstrapAdmin = () => {
  const email = auth.normalizeEmail(process.env.SYNC_ADMIN_EMAIL);
  if (!email) {
    return null;
  }
  const existing = db.prepare("SELECT id, role FROM users WHERE email = ?").get(email);
  if (existing) {
    if (existing.role !== "admin") {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
    }
    return { email, created: false };
  }
  const password = process.env.SYNC_ADMIN_PASSWORD;
  if (!password || password.length < 8) {
    console.warn(
      `[sync] SYNC_ADMIN_EMAIL=${email} has no account yet and SYNC_ADMIN_PASSWORD is missing/short: skipped`,
    );
    return null;
  }
  const id = auth.newId();
  db.prepare(
    "INSERT INTO users (id, email, pwd, created_at, role) VALUES (?, ?, ?, ?, 'admin')",
  ).run(id, email, hashSync(password), now());
  return { email, created: true };
};

// hashPassword is async; bootstrapping happens once at import time, so do the
// tiny bit of synchronous work with the same parameters via a blocking call.
const hashSync = (password) => {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
const int = (value, fallback) => {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const paging = (url) => {
  const size = Math.min(int(url.searchParams.get("size"), 25), PAGE_SIZE_MAX);
  const page = Math.max(int(url.searchParams.get("page"), 1), 1);
  return { size, page, offset: (page - 1) * size };
};

const like = (query) => `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

const removeDocFiles = (docIds) => {
  for (const id of docIds) {
    for (const dir of ["files", "thumbs"]) {
      try {
        fs.rmSync(path.join(config.dataDir, dir, id), {
          recursive: true,
          force: true,
        });
      } catch (error) {
        console.error(`[sync] could not remove ${dir}/${id}`, error);
      }
    }
  }
};

// ---------------------------------------------------------------------------
// queries
// ---------------------------------------------------------------------------
const overview = () => {
  const users = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  const docs = db.prepare("SELECT COUNT(*) AS n FROM docs").get().n;
  const elements = db
    .prepare("SELECT COUNT(*) AS n FROM elements WHERE is_deleted = 0")
    .get().n;
  const files = db.prepare("SELECT COUNT(*) AS n FROM files").get();
  const sessions = db
    .prepare("SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?")
    .get(now()).n;

  const fileBytes = db
    .prepare("SELECT COALESCE(SUM(bytes), 0) AS n FROM files")
    .get().n;
  const payloadBytes = db
    .prepare("SELECT COALESCE(SUM(LENGTH(payload)), 0) AS n FROM elements")
    .get().n;
  const snapshotBytes = db
    .prepare("SELECT COALESCE(SUM(LENGTH(snapshot)), 0) AS n FROM doc_revs")
    .get().n;

  let dbBytes = 0;
  try {
    dbBytes = fs.statSync(DB_PATH).size;
  } catch {
    dbBytes = 0;
  }

  return {
    users,
    docs,
    elements,
    files: files.n,
    sessions,
    invites: invites.countActive(),
    bytes: {
      files: fileBytes,
      elements: payloadBytes,
      snapshots: snapshotBytes,
      database: dbBytes,
    },
    recentDocs: db
      .prepare(
        `SELECT d.id, d.name, d.updated_at AS updatedAt, u.email AS owner
           FROM docs d JOIN users u ON u.id = d.owner_id
          ORDER BY d.updated_at DESC LIMIT 5`,
      )
      .all(),
    registration: config.allowRegistration,
    atRest: !!config.masterKey,
    dataDir: config.dataDir,
    maxRevs: config.maxRevs,
    appUrl: config.publicAppUrl,
  };
};

const listUsers = (url) => {
  const { size, page, offset } = paging(url);
  const q = (url.searchParams.get("q") || "").trim();
  const pattern = like(q);

  const total = db
    .prepare(
      "SELECT COUNT(*) AS n FROM users WHERE (? = '' OR email LIKE ? ESCAPE '\\')",
    )
    .get(q, pattern).n;

  const items = db
    .prepare(
      `SELECT u.id, u.email, u.role, u.created_at AS createdAt,
              (SELECT COUNT(*) FROM docs d WHERE d.owner_id = u.id) AS docs,
              (SELECT COUNT(*) FROM sessions s
                WHERE s.user_id = u.id AND s.expires_at > ?) AS sessions,
              (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id)
                AS lastSeen,
              (SELECT COALESCE(SUM(f.bytes), 0) FROM files f
                JOIN docs d ON d.id = f.doc_id
               WHERE d.owner_id = u.id) AS bytes
         FROM users u
        WHERE (? = '' OR u.email LIKE ? ESCAPE '\\')
        ORDER BY u.created_at DESC
        LIMIT ? OFFSET ?`,
    )
    .all(now(), q, pattern, size, offset);

  return { items, total, page, size };
};

const listDocs = (url) => {
  const { size, page, offset } = paging(url);
  const q = (url.searchParams.get("q") || "").trim();
  const pattern = like(q);

  const total = db
    .prepare(
      `SELECT COUNT(*) AS n FROM docs d JOIN users u ON u.id = d.owner_id
        WHERE (? = '' OR d.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')`,
    )
    .get(q, pattern, pattern).n;

  const items = db
    .prepare(
      `SELECT d.id, d.name, d.rev, d.updated_at AS updatedAt,
              u.email AS owner, u.id AS ownerId,
              (SELECT COUNT(*) FROM elements e
                WHERE e.doc_id = d.id AND e.is_deleted = 0) AS elements,
              (SELECT COALESCE(SUM(f.bytes), 0) FROM files f
                WHERE f.doc_id = d.id) AS bytes,
              (SELECT 1 FROM thumbs t WHERE t.doc_id = d.id) AS hasThumb
         FROM docs d JOIN users u ON u.id = d.owner_id
        WHERE (? = '' OR d.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')
        ORDER BY d.updated_at DESC
        LIMIT ? OFFSET ?`,
    )
    .all(q, pattern, pattern, size, offset)
    .map((row) => ({ ...row, hasThumb: !!row.hasThumb }));

  return { items, total, page, size };
};

const listAudit = (url) => {
  const { size, page, offset } = paging(url);
  const action = (url.searchParams.get("action") || "").trim();
  const total = db
    .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE (? = '' OR action = ?)")
    .get(action, action).n;
  const items = db
    .prepare(
      // target is a user or doc id; resolve it to something a human can read.
      // deleted rows simply stop matching, and the id stays as a fallback.
      `SELECT a.id, a.at, a.actor, a.action, a.target, a.detail, a.ip,
              u.email AS targetEmail, d.name AS targetDoc
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.target
         LEFT JOIN docs d ON d.id = a.target
        WHERE (? = '' OR a.action = ?)
        ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    )
    .all(action, action, size, offset);
  return { items, total, page, size };
};

/**
 * Daily counts for the dashboard charts. Elements carry no timestamp of their
 * own (they are versioned, not dated), so the x-axis is built from the tables
 * that do: users, docs, sessions and the audit trail.
 */
const series = (days) => {
  const span = Math.min(Math.max(days, 7), 180);
  const since = now() - span * 86_400_000;
  const day = (column) =>
    `strftime('%Y-%m-%d', ${column} / 1000, 'unixepoch', 'localtime')`;

  const buckets = new Map();
  for (let i = span - 1; i >= 0; i--) {
    const date = new Date(now() - i * 86_400_000);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
      2,
      "0",
    )}-${String(date.getDate()).padStart(2, "0")}`;
    buckets.set(key, { date: key, users: 0, docs: 0, edits: 0, sessions: 0 });
  }

  const bump = (rows, field) => {
    for (const row of rows) {
      const bucket = buckets.get(row.d);
      if (bucket) {
        bucket[field] += row.n;
      }
    }
  };

  bump(
    db
      .prepare(
        `SELECT ${day("created_at")} AS d, COUNT(*) AS n FROM users
          WHERE created_at >= ? GROUP BY d`,
      )
      .all(since),
    "users",
  );
  bump(
    db
      .prepare(
        `SELECT ${day("created_at")} AS d, COUNT(*) AS n FROM docs
          WHERE created_at >= ? GROUP BY d`,
      )
      .all(since),
    "docs",
  );
  bump(
    db
      .prepare(
        `SELECT ${day("updated_at")} AS d, COUNT(*) AS n FROM docs
          WHERE updated_at >= ? GROUP BY d`,
      )
      .all(since),
    "edits",
  );
  bump(
    db
      .prepare(
        `SELECT ${day("created_at")} AS d, COUNT(*) AS n FROM sessions
          WHERE created_at >= ? GROUP BY d`,
      )
      .all(since),
    "sessions",
  );

  return { days: span, points: [...buckets.values()] };
};

const setRole = (userId, role) => {
  if (role !== "user" && role !== "admin") {
    return { ok: false, reason: "invalid role" };
  }
  const user = db.prepare("SELECT id, role FROM users WHERE id = ?").get(userId);
  if (!user) {
    return { ok: false, reason: "no such user" };
  }
  if (role === "user" && user.role === "admin") {
    const admins = db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")
      .get().n;
    if (admins <= 1) {
      // locking yourself out of your own console is never what you meant
      return { ok: false, reason: "last admin" };
    }
  }
  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
  return { ok: true, role };
};

const resetPassword = async (userId) => {
  const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
  if (!user) {
    return null;
  }
  // 12 random bytes -> 16 url-safe chars: long enough, still readable out loud
  const password = crypto
    .randomBytes(12)
    .toString("base64url")
    .replace(/[-_]/g, "")
    .slice(0, 16);
  db.prepare("UPDATE users SET pwd = ? WHERE id = ?").run(
    await auth.hashPassword(password),
    userId,
  );
  // an admin reset means "this account may be compromised": drop its sessions
  killSessions(userId);
  return password;
};

const killSessions = (userId) =>
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId).changes;

const deleteUser = (userId) => {
  const docIds = db
    .prepare("SELECT id FROM docs WHERE owner_id = ?")
    .all(userId)
    .map((row) => row.id);
  const result = db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  if (result.changes) {
    removeDocFiles(docIds);
  }
  return { deleted: result.changes > 0, docs: docIds.length };
};

const deleteDoc = (docId) => {
  const result = db.prepare("DELETE FROM docs WHERE id = ?").run(docId);
  if (result.changes) {
    removeDocFiles([docId]);
  }
  return result.changes > 0;
};

const setRegistration = (value) => {
  config.allowRegistration = !!value;
  db.prepare(
    "INSERT INTO meta (key, value) VALUES ('allow_registration', ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(config.allowRegistration ? "1" : "0");
  return config.allowRegistration;
};

// Restore a runtime toggle so an admin's choice survives a restart. An explicit
// `SYNC_ALLOW_REGISTRATION` in the environment always wins.
const applySavedSettings = () => {
  if (process.env.SYNC_ALLOW_REGISTRATION !== undefined) {
    return;
  }
  try {
    const row = db
      .prepare("SELECT value FROM meta WHERE key = 'allow_registration'")
      .get();
    if (row) {
      config.allowRegistration = row.value === "1";
    }
  } catch {
    // meta table not ready yet: keep the env default
  }
};
applySavedSettings();

// ---------------------------------------------------------------------------
// html
// ---------------------------------------------------------------------------
let pageCache = null;
const adminPage = () => {
  if (pageCache === null) {
    pageCache = fs.readFileSync(path.join(__dirname, "admin.html"));
  }
  return pageCache;
};

// ---------------------------------------------------------------------------
// handler
// ---------------------------------------------------------------------------
export const createAdminHandler = ({ HttpError, sendJSON, sendBytes, readJSON }) => {
  const requireAdmin = (req) => {
    if (!enabled()) {
      throw new HttpError(404, "not_found", "admin is disabled");
    }
    if (!isAdmin(req)) {
      throw new HttpError(401, "unauthenticated", "admin token required");
    }
  };

  const html = (req, res, status, text, headers = {}) =>
    sendBytes(req, res, status, "text/html; charset=utf-8", Buffer.from(text), {
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      ...headers,
    });

  // The Vue console lives in `admin/dist` after `npm --prefix admin run build`.
  // Without a build we fall back to the dependency-free single-file page, so a
  // plain `node src/server.mjs` still gives you a working console.
  const MIME = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".json": "application/json; charset=utf-8",
    ".woff2": "font/woff2",
  };
  const APP_CSP =
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  const distRoot = path.join(__dirname, "..", "admin", "dist");
  const hasDist = () => fs.existsSync(path.join(distRoot, "index.html"));

  /** Resolve a request path inside dist; returns null when it escapes. */
  const distFile = (relative) => {
    const resolved = path.resolve(distRoot, "." + path.posix.normalize("/" + relative));
    if (!resolved.startsWith(path.resolve(distRoot) + path.sep)) {
      return null;
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return null;
    }
    return resolved;
  };

  const serveApp = (req, res, relative) => {
    // Extension-less paths are SPA routes and fall back to the shell; anything
    // that looks like a file must resolve, because a missed hashed chunk that
    // answers with index.html shows up as a confusing MIME error in the browser.
    const file = distFile(relative) || (path.extname(relative) ? null : distFile("index.html"));
    if (!file) {
      if (path.extname(relative) || hasDist()) {
        html(req, res, 404, "<!doctype html><title>404</title>Not found");
        return;
      }
      html(req, res, 200, adminPage());
      return;
    }
    const body = fs.readFileSync(file);
    const ext = path.extname(file).toLowerCase();
    const isIndex = path.basename(file) === "index.html";
    sendBytes(req, res, 200, MIME[ext] || "application/octet-stream", body, {
      "Content-Security-Policy": APP_CSP,
      // hashed asset names can be cached forever; the entry point must not be
      "Cache-Control": isIndex
        ? "no-store"
        : "public, max-age=31536000, immutable",
    });
  };

  const routeApi = async (req, res, parts, url) => {
    // parts = ["api", "admin", ...rest]
    const rest = parts.slice(2);
    const action = rest[0] || "";

    if (req.method === "POST" && action === "login") {
      const ip = auth.clientIp(req);
      if (
        !auth.rateLimit(
          `admin-login:${ip}`,
          config.adminLoginRateLimit,
          config.adminLoginRateWindowMs,
        )
      ) {
        throw new HttpError(429, "rate_limited", "too many attempts");
      }
      const body = await readJSON(req);

      // (a) break-glass: the shared token from the environment
      if (body.token !== undefined) {
        const token = String(body.token || "");
        if (!enabled() || !token || !equal(token, config.adminToken)) {
          throw new HttpError(401, "invalid_token", "wrong admin token");
        }
        res.setHeader("Set-Cookie", issueCookie());
        audit(req, "token", "admin.login", "token", { via: "token" });
        sendJSON(req, res, 200, { ok: true, via: "token" });
        return;
      }

      // (b) a normal account that carries role = 'admin'
      const email = auth.normalizeEmail(body.email);
      const password = String(body.password || "");
      const row = db
        .prepare("SELECT id, email, pwd, role FROM users WHERE email = ?")
        .get(email);
      const ok = row ? await auth.verifyPassword(password, row.pwd) : false;
      if (!ok || row.role !== "admin") {
        // same answer for "no such user", "wrong password" and "not an admin"
        throw new HttpError(401, "invalid_credentials", "wrong email or password");
      }
      res.setHeader("Set-Cookie", auth.sessionCookie(auth.createSession(row.id, req.headers["user-agent"])));
      audit(req, row.email, "admin.login", row.email, { via: "password" });
      sendJSON(req, res, 200, { ok: true, via: "password", user: { id: row.id, email: row.email } });
      return;
    }

    if (req.method === "POST" && action === "logout") {
      const cookies = auth.parseCookies(req.headers.cookie);
      auth.destroySession(cookies[config.cookieName]);
      res.setHeader("Set-Cookie", [clearCookie(), auth.clearCookie()].join(", "));
      sendJSON(req, res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && action === "session") {
      // deliberately allowed without auth so the page can tell apart
      // "not logged in" from "admin disabled"
      const admin = currentAdmin(req);
      sendJSON(req, res, 200, {
        enabled: enabled() || hasRoleAdmin(),
        authenticated: !!admin,
        actor: admin ? admin.actor : null,
        via: admin ? admin.via : null,
        appUrl: admin ? config.publicAppUrl || "" : "",
      });
      return;
    }

    const admin = currentAdmin(req);
    if (!admin) {
      throw new HttpError(401, "unauthenticated", "login required");
    }

    if (req.method === "GET" && action === "overview") {
      sendJSON(req, res, 200, overview());
      return;
    }

    if (req.method === "GET" && action === "users") {
      sendJSON(req, res, 200, listUsers(url));
      return;
    }

    if (req.method === "GET" && action === "docs" && rest.length === 1) {
      sendJSON(req, res, 200, listDocs(url));
      return;
    }

    // invite codes: the only way to get an account, so the console owns them
    if (req.method === "GET" && action === "invites") {
      sendJSON(req, res, 200, {
        ...invites.listInvites(url),
        active: invites.countActive(),
      });
      return;
    }

    if (req.method === "POST" && action === "invites") {
      const body = await readJSON(req);
      const created = invites.createInvite({
        note: body.note,
        maxUses: body.maxUses,
        expiresInDays: body.expiresInDays,
        createdBy: admin.actor,
      });
      if (!created.ok) {
        throw new HttpError(400, "invalid_request", created.reason);
      }
      audit(req, admin.actor, "invite.create", created.invite.code, {
        note: created.invite.note,
        maxUses: created.invite.maxUses,
        expiresAt: created.invite.expiresAt,
      });
      sendJSON(req, res, 200, {
        invite: created.invite,
        active: invites.countActive(),
      });
      return;
    }

    if (req.method === "DELETE" && rest[0] === "invites" && rest[1]) {
      const code = decodeURIComponent(rest[1]);
      const result = invites.revokeInvite(code);
      if (!result.ok) {
        throw new HttpError(404, "not_found", "no such invite");
      }
      if (result.revoked) {
        audit(req, admin.actor, "invite.revoke", invites.normalizeCode(code), null);
      }
      sendJSON(req, res, 200, {
        revoked: result.revoked,
        active: invites.countActive(),
      });
      return;
    }

    if (req.method === "POST" && action === "settings") {
      const body = await readJSON(req);
      const registration = setRegistration(body.allowRegistration);
      audit(req, admin.actor, "settings.registration", null, { registration });
      sendJSON(req, res, 200, { registration });
      return;
    }

    if (req.method === "GET" && action === "stats") {
      sendJSON(req, res, 200, series(int(url.searchParams.get("days"), 30)));
      return;
    }

    if (req.method === "GET" && action === "audit") {
      sendJSON(req, res, 200, listAudit(url));
      return;
    }

    if (req.method === "GET" && action === "backup") {
      const file = backupTo(
        path.join(
          config.dataDir,
          "backups",
          `sync-${new Date().toISOString().replace(/[:.]/g, "-")}.db`,
        ),
      );
      const bytes = fs.readFileSync(file);
      fs.rmSync(file, { force: true });
      sendBytes(req, res, 200, "application/octet-stream", bytes, {
        "Content-Disposition": `attachment; filename="${path.basename(file)}"`,
      });
      return;
    }

    // /api/admin/users/:id/<op>
    if (rest[0] === "users" && rest[1]) {
      const userId = decodeURIComponent(rest[1]);
      const op = rest[2] || "";

      if (req.method === "POST" && op === "reset-password") {
        const password = await resetPassword(userId);
        if (!password) {
          throw new HttpError(404, "not_found", "no such user");
        }
        audit(req, admin.actor, "user.reset-password", userId, null);
        sendJSON(req, res, 200, { password });
        return;
      }

      if (req.method === "POST" && op === "logout") {
        const killed = killSessions(userId);
        audit(req, admin.actor, "user.logout", userId, { killed });
        sendJSON(req, res, 200, { killed });
        return;
      }

      if (req.method === "PATCH" && !op) {
        const body = await readJSON(req);
        const result = setRole(userId, String(body.role || ""));
        if (!result.ok) {
          throw new HttpError(
            result.reason === "no such user" ? 404 : 400,
            "bad_request",
            result.reason,
          );
        }
        audit(req, admin.actor, "user.set-role", userId, { role: result.role });
        sendJSON(req, res, 200, result);
        return;
      }

      if (req.method === "DELETE" && !op) {
        const result = deleteUser(userId);
        audit(req, admin.actor, "user.delete", userId, result);
        sendJSON(req, res, 200, result);
        return;
      }
    }

    // /api/admin/docs/:id/thumb
    if (
      req.method === "GET" &&
      rest[0] === "docs" &&
      rest[1] &&
      rest[2] === "thumb"
    ) {
      const docId = decodeURIComponent(rest[1]);
      const row = db
        .prepare("SELECT mime FROM thumbs WHERE doc_id = ?")
        .get(docId);
      const bytes = row ? store.readThumb(docId) : null;
      if (!row || !bytes) {
        throw new HttpError(404, "not_found", "no thumbnail");
      }
      res.writeHead(200, {
        "Content-Type": row.mime,
        "Content-Length": bytes.length,
        "Cache-Control": "private, max-age=60",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(bytes);
      return;
    }

    // /api/admin/docs/:id
    if (req.method === "DELETE" && rest[0] === "docs" && rest[1]) {
      const docId = decodeURIComponent(rest[1]);
      if (!deleteDoc(docId)) {
        throw new HttpError(404, "not_found", "no such document");
      }
      audit(req, admin.actor, "doc.delete", docId, null);
      sendJSON(req, res, 200, { ok: true });
      return;
    }

    throw new HttpError(404, "not_found", "unknown admin route");
  };

  /** Returns true when the request was handled here. */
  return async (req, res, parts, url) => {
    const isPage = parts[0] === "admin";
    const isApi = parts[0] === "api" && parts[1] === "admin";

    if (!isPage && !isApi) {
      return false;
    }

    if (isPage) {
      if (hasDist()) {
        serveApp(req, res, parts.slice(1).join("/"));
      } else {
        html(req, res, 200, adminPage());
      }
      return true;
    }

    await routeApi(req, res, parts, url);
    return true;
  };
};

export { ADMIN_COOKIE, bootstrapAdmin };
