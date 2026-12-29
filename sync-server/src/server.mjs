import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";

import * as auth from "./auth.mjs";
import { bootstrapAdmin, createAdminHandler } from "./admin.mjs";
import { config } from "./config.mjs";
import { db, now, tx } from "./db.mjs";
import * as invites from "./invites.mjs";
import { incomingWins, toRecord } from "./merge.mjs";
import { openJSON, sealJSON } from "./seal.mjs";
import * as store from "./store.mjs";

// per-image cap lives in `config.maxFileBytes` (SYNC_MAX_FILE_MB, default 4 MB)

// ---------------------------------------------------------------------------
// tiny HTTP toolkit
// ---------------------------------------------------------------------------
class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const corsHeaders = (req) => {
  const origin = req.headers.origin;
  if (!config.corsOrigin || !origin || origin !== config.corsOrigin) {
    return {};
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
};

const baseHeaders = (req) => ({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Cache-Control": "no-store",
  ...corsHeaders(req),
});

const sendJSON = (req, res, status, payload) => {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, {
    ...baseHeaders(req),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
  });
  res.end(body);
};

const sendBytes = (req, res, status, contentType, bytes, extraHeaders = {}) => {
  res.writeHead(status, {
    ...baseHeaders(req),
    "Content-Type": contentType,
    "Content-Length": bytes.length,
    ...extraHeaders,
  });
  res.end(bytes);
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > config.maxBodyBytes) {
        reject(new HttpError(413, "body_too_large", "request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

// ---------------------------------------------------------------------------
// optional static hosting of the built web app (SYNC_WEB_DIR)
// ---------------------------------------------------------------------------
const WEB_MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
};

const webRoot = () => {
  if (!config.webDir) {
    return null;
  }
  const root = path.resolve(config.webDir);
  return fs.existsSync(path.join(root, "index.html")) ? root : null;
};

/**
 * Serve the built app from the same origin as the API.
 *
 * Returns false when the request is not ours (no SYNC_WEB_DIR, or a missing
 * asset), so the caller can answer with the usual JSON 404. Serving both from
 * one origin is what keeps the session cookie (`SameSite=Lax`) working: split
 * hosts would silently drop it on every /api call.
 */
const serveWeb = (req, res, pathname) => {
  const root = webRoot();
  if (!root) {
    return false;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    throw new HttpError(405, "method_not_allowed", "method not allowed");
  }

  const target = path.resolve(
    root,
    "." + path.posix.normalize("/" + pathname),
  );
  const inside = target === root || target.startsWith(root + path.sep);
  const found =
    inside && fs.existsSync(target) && fs.statSync(target).isFile()
      ? target
      : null;
  // hash-routed SPA: unknown extension-less paths get index.html, but a missing
  // /assets/xxx.js must stay a 404 or the browser reports a confusing MIME error
  const file = found || (path.extname(pathname) ? null : path.join(root, "index.html"));
  if (!file) {
    return false;
  }

  const relative = "/" + path.relative(root, file).split(path.sep).join("/");
  // vite puts every content-hashed bundle in /assets/, so those can be cached
  // forever; index.html and the service worker must always be revalidated.
  const cacheControl = relative.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : /^\/(index\.html|sw\.js|service-worker\.js|manifest\.webmanifest)$/.test(
          relative,
        )
      ? "no-store"
      : "public, max-age=3600";
  const body = fs.readFileSync(file);
  sendBytes(
    req,
    res,
    200,
    WEB_MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
    req.method === "HEAD" ? Buffer.alloc(0) : body,
    {
      "Cache-Control": cacheControl,
      ...(req.method === "HEAD" ? { "Content-Length": body.length } : {}),
    },
  );
  return true;
};

const readJSON = async (req) => {
  const buffer = await readBody(req);
  if (!buffer.length) {
    return {};
  }
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_json", "body is not valid JSON");
  }
};

const parseCookies = auth.parseCookies;

const currentUser = (req) => {
  const cookies = parseCookies(req.headers.cookie);
  return auth.sessionUser(cookies[config.cookieName]);
};

const requireUser = (req) => {
  const user = currentUser(req);
  if (!user) {
    throw new HttpError(401, "unauthenticated", "login required");
  }
  return user;
};

/** `/admin` console + `/api/admin/*`; returns true when it handled the request */
const handleAdmin = createAdminHandler({
  HttpError,
  sendJSON,
  sendBytes,
  readJSON,
});

// ---------------------------------------------------------------------------
// documents
// ---------------------------------------------------------------------------
const getOwnedDoc = (user, docId) => {
  const doc = db
    .prepare("SELECT * FROM docs WHERE id = ? AND owner_id = ?")
    .get(docId, user.id);
  if (!doc) {
    // deliberately the same response for "not found" and "not yours"
    throw new HttpError(404, "not_found", "document not found");
  }
  return doc;
};

const loadElements = (docId, sinceRev = 0) =>
  db
    .prepare(
      "SELECT payload FROM elements WHERE doc_id = ? AND last_rev > ? ORDER BY last_rev ASC",
    )
    .all(docId, sinceRev)
    .map((row) => openJSON(row.payload));

const sanitizeAppState = (value) => {
  if (!value || typeof value !== "object") {
    return null;
  }
  const out = {};
  for (const key of config.appStateKeys) {
    if (key in value) {
      out[key] = value[key];
    }
  }
  return out;
};

const canonical = (value) =>
  JSON.stringify(value, Object.keys(value || {}).sort());

const maybeSnapshot = (docId, rev) => {
  // history is written every SYNC_SNAPSHOT_EVERY-th revision (default 5) to keep
  // write amplification sane
  if (rev % config.snapshotEvery !== 1) {
    return;
  }
  const elements = loadElements(docId, 0);
  const snapshot = zlib.gzipSync(Buffer.from(JSON.stringify(elements), "utf8"));
  db.prepare(
    "INSERT OR REPLACE INTO doc_revs (doc_id, rev, snapshot, created_at) VALUES (?, ?, ?, ?)",
  ).run(docId, rev, snapshot, now());
  db.prepare(
    `DELETE FROM doc_revs WHERE doc_id = ? AND rev NOT IN (
       SELECT rev FROM doc_revs WHERE doc_id = ? ORDER BY rev DESC LIMIT ?
     )`,
  ).run(docId, docId, config.maxRevs);
};

const upsertStmt = db.prepare(`
  INSERT INTO elements
    (doc_id, element_id, version, version_nonce, is_deleted, last_rev, payload)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(doc_id, element_id) DO UPDATE SET
    version = excluded.version,
    version_nonce = excluded.version_nonce,
    is_deleted = excluded.is_deleted,
    last_rev = excluded.last_rev,
    payload = excluded.payload
`);
const existingStmt = db.prepare(
  "SELECT version, version_nonce AS versionNonce FROM elements WHERE doc_id = ? AND element_id = ?",
);
const touchStmt = db.prepare(
  "UPDATE elements SET last_rev = ? WHERE doc_id = ? AND element_id = ?",
);

/**
 * Merge a batch of elements pushed by a client.
 *
 * Steady state returns only what actually changed for that client (delta since
 * its `baseRev`), so a save costs a few hundred bytes instead of the whole
 * scene.
 */
const handleSync = (user, docId, body) => {
  const incoming = Array.isArray(body.elements) ? body.elements : [];
  const since = Number.isFinite(Number(body.baseRev)) ? Number(body.baseRev) : 0;
  const appState = sanitizeAppState(body.appState);

  return tx(() => {
    const doc = getOwnedDoc(user, docId);
    const nextRev = doc.rev + 1;
    let accepted = 0;
    let overwritten = 0;
    const seen = new Set();

    for (const element of incoming) {
      const record = toRecord(element);
      if (!record || seen.has(record.id)) {
        continue;
      }
      seen.add(record.id);

      const existing = existingStmt.get(docId, record.id);
      if (incomingWins(record, existing)) {
        upsertStmt.run(
          docId,
          record.id,
          record.version,
          record.versionNonce,
          record.isDeleted,
          nextRev,
          sealJSON(record.element),
        );
        accepted++;
      } else if (
        existing &&
        (existing.version !== record.version ||
          existing.versionNonce !== record.versionNonce)
      ) {
        // server copy wins, but the client must be told, otherwise it keeps its
        // stale version and re-pushes it forever
        touchStmt.run(nextRev, docId, record.id);
        overwritten++;
      }
    }

    const nextAppState =
      appState && canonical(appState) !== canonical(JSON.parse(doc.app_state))
        ? canonical(appState)
        : doc.app_state;
    const appStateChanged = nextAppState !== doc.app_state;

    if (!accepted && !overwritten && !appStateChanged) {
      return {
        rev: doc.rev,
        elements: [],
        appState: JSON.parse(doc.app_state),
        overwritten: 0,
        unchanged: true,
      };
    }

    db.prepare(
      "UPDATE docs SET rev = ?, updated_at = ?, app_state = ? WHERE id = ?",
    ).run(nextRev, now(), nextAppState, docId);
    maybeSnapshot(docId, nextRev);

    return {
      rev: nextRev,
      elements: loadElements(docId, since),
      appState: JSON.parse(nextAppState),
      overwritten,
      unchanged: false,
    };
  });
};

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------
const handleAuth = async (req, res, parts) => {
  const action = parts[1];
  const ip = auth.clientIp(req);

  if (req.method === "POST" && action === "register") {
    if (!config.allowRegistration) {
      throw new HttpError(403, "registration_closed", "registration is closed");
    }
    if (
      !auth.rateLimit(
        `register:${ip}`,
        config.registerRateLimit,
        config.registerRateWindowMs,
      )
    ) {
      throw new HttpError(429, "rate_limited", "too many attempts");
    }
    const body = await readJSON(req);
    const email = auth.normalizeEmail(body.email);
    const password = String(body.password || "");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new HttpError(400, "invalid_email", "invalid email");
    }
    if (password.length < 8) {
      throw new HttpError(400, "weak_password", "password must be 8+ chars");
    }
    // One message for unknown / used up / expired / revoked: whoever holds a dud
    // code does not need to know which kind of dud it is.
    const invite = invites.findUsable(body.invite);
    if (!invite) {
      throw new HttpError(
        400,
        "invalid_invite",
        "a valid invite code is required",
      );
    }
    const exists = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (exists) {
      throw new HttpError(409, "email_taken", "email already registered");
    }
    const id = auth.newId();
    // hash before the transaction: the tx body must stay synchronous, and a
    // code should not be spent on an account that never lands
    const pwd = await auth.hashPassword(password);
    tx(() => {
      if (!invites.consume(invite.code, email)) {
        // someone else took the last use between findUsable() and here
        throw new HttpError(
          400,
          "invalid_invite",
          "a valid invite code is required",
        );
      }
      db.prepare(
        "INSERT INTO users (id, email, pwd, created_at) VALUES (?, ?, ?, ?)",
      ).run(id, email, pwd, now());
      db.prepare(
        `INSERT INTO audit_log (at, actor, action, target, detail, ip)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        now(),
        email,
        "user.register",
        email,
        JSON.stringify({ invite: invites.formatCode(invite.code) }),
        auth.clientIp(req),
      );
    });
    const token = auth.createSession(id, req.headers["user-agent"]);
    res.setHeader("Set-Cookie", auth.sessionCookie(token));
    sendJSON(req, res, 201, { user: { id, email } });
    return;
  }

  if (req.method === "POST" && action === "login") {
    if (
      !auth.rateLimit(
        `login:${ip}`,
        config.loginRateLimit,
        config.loginRateWindowMs,
      )
    ) {
      throw new HttpError(429, "rate_limited", "too many attempts");
    }
    const body = await readJSON(req);
    const email = auth.normalizeEmail(body.email);
    const password = String(body.password || "");
    const row = db
      .prepare("SELECT id, email, pwd FROM users WHERE email = ?")
      .get(email);
    const ok = row ? await auth.verifyPassword(password, row.pwd) : false;
    if (!ok) {
      // constant-ish response: never reveal whether the account exists
      throw new HttpError(401, "invalid_credentials", "wrong email or password");
    }
    const token = auth.createSession(row.id, req.headers["user-agent"]);
    res.setHeader("Set-Cookie", auth.sessionCookie(token));
    sendJSON(req, res, 200, { user: { id: row.id, email: row.email } });
    return;
  }

  if (req.method === "POST" && action === "logout") {
    const cookies = parseCookies(req.headers.cookie);
    auth.destroySession(cookies[config.cookieName]);
    res.setHeader("Set-Cookie", auth.clearCookie());
    sendJSON(req, res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && action === "logout-all") {
    const user = requireUser(req);
    const killed = auth.destroyOtherSessions(user.id, null);
    res.setHeader("Set-Cookie", auth.clearCookie());
    sendJSON(req, res, 200, { ok: true, killed });
    return;
  }

  if (req.method === "POST" && action === "password") {
    const user = requireUser(req);
    if (
      !auth.rateLimit(
        `password:${ip}`,
        config.loginRateLimit,
        config.loginRateWindowMs,
      )
    ) {
      throw new HttpError(429, "rate_limited", "too many attempts");
    }
    const body = await readJSON(req);
    const currentPassword = String(body.currentPassword || "");
    const newPassword = String(body.newPassword || "");
    if (newPassword.length < 8) {
      throw new HttpError(400, "weak_password", "password must be 8+ chars");
    }
    const row = db
      .prepare("SELECT pwd FROM users WHERE id = ?")
      .get(user.id);
    const ok = row ? await auth.verifyPassword(currentPassword, row.pwd) : false;
    if (!ok) {
      throw new HttpError(401, "invalid_credentials", "wrong password");
    }
    const pwd = await auth.hashPassword(newPassword);
    const cookies = parseCookies(req.headers.cookie);
    let revokedSessions = 0;
    tx(() => {
      db.prepare("UPDATE users SET pwd = ? WHERE id = ?").run(pwd, user.id);
      revokedSessions = auth.destroyOtherSessions(
        user.id,
        cookies[config.cookieName],
      );
      db.prepare(
        `INSERT INTO audit_log (at, actor, action, target, detail, ip)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        now(),
        user.email,
        "user.change-password",
        user.email,
        JSON.stringify({ revokedSessions }),
        ip,
      );
    });
    sendJSON(req, res, 200, { ok: true, revokedSessions });
    return;
  }

  if (req.method === "GET" && action === "me") {
    const user = currentUser(req);
    sendJSON(req, res, 200, { user });
    return;
  }

  throw new HttpError(404, "not_found", "unknown auth route");
};

const handleDocs = async (req, res, parts, url) => {
  const user = requireUser(req);
  const docId = parts[0];

  // /api/docs
  if (!docId) {
    if (req.method === "GET") {
      const q = (url.searchParams.get("q") || "").trim();
      const rows = db
        .prepare(
          `SELECT d.id, d.name, d.rev, d.created_at, d.updated_at,
                  (SELECT COUNT(*) FROM elements e
                    WHERE e.doc_id = d.id AND e.is_deleted = 0) AS element_count,
                  (SELECT COUNT(*) FROM files f WHERE f.doc_id = d.id) AS file_count,
                  (SELECT 1 FROM thumbs t WHERE t.doc_id = d.id) AS has_thumb
           FROM docs d
           WHERE d.owner_id = ? AND (? = '' OR d.name LIKE '%' || ? || '%')
           ORDER BY d.updated_at DESC`,
        )
        .all(user.id, q, q);
      sendJSON(req, res, 200, {
        docs: rows.map((row) => ({
          id: row.id,
          name: row.name,
          rev: row.rev,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          elementCount: row.element_count,
          fileCount: row.file_count,
          hasThumb: !!row.has_thumb,
        })),
      });
      return;
    }
    if (req.method === "POST") {
      const body = await readJSON(req);
      const id = auth.newId();
      const name = String(body.name || "Untitled").slice(0, 200);
      const at = now();
      db.prepare(
        `INSERT INTO docs (id, owner_id, name, rev, app_state, created_at, updated_at)
         VALUES (?, ?, ?, 0, '{}', ?, ?)`,
      ).run(id, user.id, name, at, at);
      sendJSON(req, res, 201, {
        doc: { id, name, rev: 0, createdAt: at, updatedAt: at },
      });
      return;
    }
    throw new HttpError(405, "method_not_allowed", "method not allowed");
  }

  // /api/docs/:id
  if (parts.length === 1) {
    if (req.method === "GET") {
      const doc = getOwnedDoc(user, docId);
      const since = Number(url.searchParams.get("since") || 0);
      const files = db
        .prepare(
          "SELECT file_id, mime, bytes FROM files WHERE doc_id = ? ORDER BY created_at ASC",
        )
        .all(docId);
      sendJSON(req, res, 200, {
        doc: {
          id: doc.id,
          name: doc.name,
          rev: doc.rev,
          updatedAt: doc.updated_at,
        },
        appState: JSON.parse(doc.app_state),
        elements: loadElements(docId, Number.isFinite(since) ? since : 0),
        files: files.map((file) => ({
          id: file.file_id,
          mimeType: file.mime,
          bytes: file.bytes,
        })),
      });
      return;
    }
    if (req.method === "PATCH") {
      getOwnedDoc(user, docId);
      const body = await readJSON(req);
      const name = String(body.name || "").slice(0, 200);
      if (!name) {
        throw new HttpError(400, "invalid_name", "name required");
      }
      db.prepare("UPDATE docs SET name = ?, updated_at = ? WHERE id = ?").run(
        name,
        now(),
        docId,
      );
      sendJSON(req, res, 200, { doc: { id: docId, name } });
      return;
    }
    if (req.method === "DELETE") {
      getOwnedDoc(user, docId);
      db.prepare("DELETE FROM docs WHERE id = ?").run(docId);
      store.removeDocFiles(docId);
      sendJSON(req, res, 200, { ok: true });
      return;
    }
    throw new HttpError(405, "method_not_allowed", "method not allowed");
  }

  // /api/docs/:id/...
  const action = parts[1];

  if (action === "sync" && req.method === "POST") {
    requireUser(req);
    const body = await readJSON(req);
    sendJSON(req, res, 200, handleSync(user, docId, body));
    return;
  }

  if (action === "files" && parts.length === 2 && req.method === "POST") {
    getOwnedDoc(user, docId);
    const body = await readJSON(req);
    const list = Array.isArray(body.files) ? body.files : [];
    const savedFiles = [];
    const erroredFiles = [];
    const doc = getOwnedDoc(user, docId);
    for (const file of list) {
      try {
        if (!file || typeof file.id !== "string") {
          throw new Error("missing id");
        }
        const { mime, bytes } = store.parseDataURL(file.dataURL);
        if (bytes.length > config.maxFileBytes) {
          throw new Error("file too large");
        }
        const storageKey = store.writeDocFile(docId, file.id, bytes);
        db.prepare(
          `INSERT INTO files (doc_id, file_id, mime, bytes, storage_key, created_rev, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(doc_id, file_id) DO UPDATE SET
             mime = excluded.mime, bytes = excluded.bytes, storage_key = excluded.storage_key`,
        ).run(docId, file.id, mime, bytes.length, storageKey, doc.rev, now());
        savedFiles.push(file.id);
      } catch {
        erroredFiles.push(file?.id);
      }
    }
    sendJSON(req, res, 200, { savedFiles, erroredFiles });
    return;
  }

  if (action === "files" && parts[2] === "get" && req.method === "POST") {
    getOwnedDoc(user, docId);
    const body = await readJSON(req);
    const ids = Array.isArray(body.ids) ? body.ids : [];
    const files = [];
    const erroredFiles = [];
    for (const id of ids) {
      try {
        const row = db
          .prepare(
            "SELECT mime, bytes FROM files WHERE doc_id = ? AND file_id = ?",
          )
          .get(docId, id);
        if (!row) {
          throw new Error("missing");
        }
        const bytes = store.readDocFile(docId, id);
        files.push({
          id,
          mimeType: row.mime,
          dataURL: store.toDataURL(row.mime, bytes),
          created: now(),
          lastRetrieved: now(),
        });
      } catch {
        erroredFiles.push(id);
      }
    }
    sendJSON(req, res, 200, { files, erroredFiles });
    return;
  }

  if (action === "files" && parts[2] && req.method === "GET") {
    getOwnedDoc(user, docId);
    const row = db
      .prepare("SELECT mime FROM files WHERE doc_id = ? AND file_id = ?")
      .get(docId, parts[2]);
    if (!row) {
      throw new HttpError(404, "not_found", "file not found");
    }
    const bytes = store.readDocFile(docId, parts[2]);
    sendBytes(req, res, 200, row.mime, bytes, {
      // sandbox the response: an uploaded SVG must never run as a document on
      // this origin
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "private, max-age=31536000, immutable",
    });
    return;
  }

  if (action === "thumb" && parts.length === 2) {
    getOwnedDoc(user, docId);
    if (req.method === "POST") {
      const body = await readJSON(req);
      const { mime, bytes } = store.parseDataURL(body.dataURL);
      if (bytes.length > 512 * 1024) {
        throw new HttpError(413, "thumb_too_large", "thumbnail too large");
      }
      const storageKey = store.writeThumb(docId, bytes);
      db.prepare(
        `INSERT INTO thumbs (doc_id, mime, storage_key, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(doc_id) DO UPDATE SET mime = excluded.mime,
           storage_key = excluded.storage_key, updated_at = excluded.updated_at`,
      ).run(docId, mime, storageKey, now());
      sendJSON(req, res, 200, { ok: true });
      return;
    }
    if (req.method === "GET") {
      const row = db
        .prepare("SELECT mime FROM thumbs WHERE doc_id = ?")
        .get(docId);
      const bytes = row ? store.readThumb(docId) : null;
      if (!row || !bytes) {
        throw new HttpError(404, "not_found", "no thumbnail");
      }
      sendBytes(req, res, 200, row.mime, bytes, {
        "Cache-Control": "private, max-age=60",
      });
      return;
    }
  }

  if (action === "revs" && req.method === "GET") {
    getOwnedDoc(user, docId);
    const rows = db
      .prepare(
        "SELECT rev, created_at FROM doc_revs WHERE doc_id = ? ORDER BY rev DESC",
      )
      .all(docId);
    sendJSON(req, res, 200, {
      revs: rows.map((row) => ({ rev: row.rev, createdAt: row.created_at })),
    });
    return;
  }

  if (action === "restore" && parts[2] && req.method === "POST") {
    const rev = Number(parts[2]);
    const restored = tx(() => {
      const doc = getOwnedDoc(user, docId);
      const row = db
        .prepare("SELECT snapshot FROM doc_revs WHERE doc_id = ? AND rev = ?")
        .get(docId, rev);
      if (!row) {
        throw new HttpError(404, "not_found", "revision not found");
      }
      const elements = JSON.parse(
        zlib.gunzipSync(Buffer.from(row.snapshot)).toString("utf8"),
      );
      const existingRows = db
        .prepare(
          "SELECT element_id, version, version_nonce, is_deleted, payload FROM elements WHERE doc_id = ?",
        )
        .all(docId);
      const existingById = new Map(
        existingRows.map((existing) => [existing.element_id, existing]),
      );
      const seenIds = new Set();
      const nextRev = doc.rev + 1;
      for (const element of elements) {
        const record = toRecord(element);
        if (!record) {
          continue;
        }
        const cur = existingById.get(record.id);
        const nextVersion = Math.max(record.version, cur ? cur.version : 0) + 1;
        seenIds.add(record.id);
        upsertStmt.run(
          docId,
          record.id,
          // bump above both snapshot and current so the restore beats whatever clients hold
          nextVersion,
          record.versionNonce,
          record.isDeleted,
          nextRev,
          sealJSON({ ...record.element, version: nextVersion }),
        );
      }
      // tombstone elements created after the snapshot so synced clients remove them too
      const timestamp = now();
      for (const existing of existingRows) {
        if (seenIds.has(existing.element_id) || existing.is_deleted) {
          continue;
        }
        const currentEl = openJSON(existing.payload);
        const nextVersion = existing.version + 1;
        upsertStmt.run(
          docId,
          existing.element_id,
          nextVersion,
          existing.version_nonce,
          1,
          nextRev,
          sealJSON({
            ...currentEl,
            id: existing.element_id,
            isDeleted: true,
            version: nextVersion,
            updated: timestamp,
          }),
        );
      }
      db.prepare("UPDATE docs SET rev = ?, updated_at = ? WHERE id = ?").run(
        nextRev,
        timestamp,
        docId,
      );
      return { rev: nextRev, elements: loadElements(docId, 0) };
    });
    sendJSON(req, res, 200, restored);
    return;
  }

  throw new HttpError(404, "not_found", "unknown route");
};

// ---------------------------------------------------------------------------
// server
// ---------------------------------------------------------------------------
const handle = async (req, res, url) => {
  const parts = url.pathname.split("/").filter(Boolean);

  if (req.method === "OPTIONS") {
    res.writeHead(204, baseHeaders(req));
    res.end();
    return;
  }

  if (await handleAdmin(req, res, parts, url)) {
    return;
  }

  // everything that is not the API or the admin console can be the web app
  if (parts[0] !== "api" && serveWeb(req, res, url.pathname)) {
    return;
  }

  if (parts[0] !== "api") {
    throw new HttpError(404, "not_found", "not found");
  }
  const rest = parts.slice(1);

  if (rest[0] === "health") {
    sendJSON(req, res, 200, {
      ok: true,
      atRest: !!config.masterKey,
      registration: config.allowRegistration,
      web: !!webRoot(),
      time: now(),
    });
    return;
  }

  if (rest[0] === "auth") {
    await handleAuth(req, res, rest);
    return;
  }

  if (rest[0] === "docs") {
    await handleDocs(req, res, rest.slice(1), url);
    return;
  }

  throw new HttpError(404, "not_found", "unknown route");
};

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url || "/", `http://${req.headers.host || "local"}`);
  try {
    await handle(req, res, url);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const code = error instanceof HttpError ? error.code : "internal_error";
    if (!(error instanceof HttpError)) {
      console.error("[sync] unhandled", error);
    }
    if (!res.headersSent) {
      sendJSON(req, res, status, {
        error: { code, message: error.message || "internal error" },
      });
    }
  } finally {
    if (config.logRequests) {
      console.log(
        `[sync] ${req.method} ${url.pathname} ${res.statusCode} ${
          Date.now() - started
        }ms`,
      );
    }
  }
});

server.listen(config.port, config.host, () => {
  const bootstrapped = bootstrapAdmin();
  if (bootstrapped) {
    console.log(
      `[sync] admin account ${bootstrapped.email} ${
        bootstrapped.created ? "created" : "promoted"
      }`,
    );
  }
  console.log(
    `[sync] listening on http://${config.host}:${config.port}  data=${
      config.dataDir
    }  at-rest=${config.masterKey ? "on" : "off"}  registration=${
      config.allowRegistration ? "open" : "closed"
    }`,
  );
});

const shutdown = () => {
  // containers get SIGTERM (`docker stop`): stop accepting connections, let
  // in-flight requests finish, then close the sqlite handle so the WAL gets
  // checkpointed instead of being replayed on the next boot.
  const exit = (code) => {
    try {
      db.close();
    } catch {
      // already closed / never opened — nothing to do
    }
    process.exit(code);
  };

  server.close(() => exit(0));
  // keep-alive connections must not hold the container hostage
  setTimeout(() => exit(0), 5000).unref();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
