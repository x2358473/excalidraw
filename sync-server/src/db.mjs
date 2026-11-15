import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

import { config } from "./config.mjs";

// Preflight: a bind-mounted /data owned by root is the single most common
// "it crashes on boot" report. Fail with an actionable message instead of the
// bare `Error: unable to open database file` from SQLite.
try {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.accessSync(config.dataDir, fs.constants.W_OK);
} catch {
  const uid = typeof process.getuid === "function" ? process.getuid() : "?";
  console.error(
    `[sync] data dir is not writable: ${config.dataDir} (running as uid ${uid})`,
  );
  console.error(
    "[sync] if you bind-mount a host directory, give it to the container user:",
  );
  console.error(`[sync]   sudo chown -R 1000:1000 ${config.dataDir}`);
  console.error(
    "[sync] or use the named volume from docker-compose.yml (docker initialises it for you)",
  );
  process.exit(1);
}

const DB_PATH = path.join(config.dataDir, "sync.db");

export const db = new DatabaseSync(DB_PATH);

// ---------------------------------------------------------------------------
// pragmas
//
// `synchronous = FULL` costs ~1-3ms per commit and guarantees that a committed
// transaction survives a power cut. At our write rate (a few per second) that
// is irrelevant, and durability is the whole point of a sync server.
// ---------------------------------------------------------------------------
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = ${config.sqliteSynchronous};
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  PRAGMA wal_autocheckpoint = 1000;
`);

// ---------------------------------------------------------------------------
// schema
// ---------------------------------------------------------------------------
db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id         TEXT PRIMARY KEY,
    email      TEXT NOT NULL UNIQUE,
    pwd        TEXT NOT NULL,             -- scrypt$N$r$p$salt$hash
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT PRIMARY KEY,          -- sha256(token), the raw token only lives in the cookie
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS docs (
    id         TEXT PRIMARY KEY,
    owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    rev        INTEGER NOT NULL DEFAULT 0,
    app_state  TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS docs_owner ON docs(owner_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS elements (
    doc_id        TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
    element_id    TEXT NOT NULL,
    version       INTEGER NOT NULL,
    version_nonce INTEGER NOT NULL,
    is_deleted    INTEGER NOT NULL DEFAULT 0,
    last_rev      INTEGER NOT NULL,
    payload       BLOB NOT NULL,          -- JSON (optionally encrypted at rest)
    PRIMARY KEY (doc_id, element_id)
  );
  CREATE INDEX IF NOT EXISTS elements_doc_rev ON elements(doc_id, last_rev);

  CREATE TABLE IF NOT EXISTS files (
    doc_id     TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
    file_id    TEXT NOT NULL,
    mime       TEXT NOT NULL,
    bytes      INTEGER NOT NULL,
    storage_key TEXT NOT NULL,
    created_rev INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (doc_id, file_id)
  );

  CREATE TABLE IF NOT EXISTS thumbs (
    doc_id     TEXT PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE,
    mime       TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS doc_revs (
    doc_id     TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
    rev        INTEGER NOT NULL,
    snapshot   BLOB NOT NULL,             -- gzip(JSON(elements[]))
    created_at INTEGER NOT NULL,
    PRIMARY KEY (doc_id, rev)
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         INTEGER NOT NULL,
    actor      TEXT NOT NULL,             -- admin e-mail, or "token"
    action     TEXT NOT NULL,             -- e.g. "user.delete"
    target     TEXT,                      -- e-mail / doc id
    detail     TEXT,                      -- free-form JSON
    ip         TEXT
  );
  CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at DESC);

  -- Invite codes are the only way in: registration is closed to strangers, and
  -- whoever wants an account asks an admin for a code. Codes are soft-deleted
  -- (revoked_at) so the audit trail keeps pointing at something.
  CREATE TABLE IF NOT EXISTS invites (
    code         TEXT PRIMARY KEY,        -- AAAA-BBBB-CCCC, stored without dashes
    note         TEXT,                    -- who this one was meant for
    max_uses     INTEGER NOT NULL DEFAULT 1,
    used         INTEGER NOT NULL DEFAULT 0,
    created_by   TEXT,                    -- admin e-mail, or "token"
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER,                 -- null = never expires
    revoked_at   INTEGER,                 -- null = still valid
    last_used_at INTEGER,
    last_used_by TEXT                     -- e-mail of the last account created
  );
  CREATE INDEX IF NOT EXISTS invites_created ON invites(created_at DESC);
`);

// `role` was added after the first release; keep both fresh and upgraded
// databases on the same shape.
const userColumns = db
  .prepare("PRAGMA table_info(users)")
  .all()
  .map((column) => column.name);
if (!userColumns.includes("role")) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
}

db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").run(
  "schema_version",
  "1",
);

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Run `fn` inside an IMMEDIATE transaction.
 *
 * IMMEDIATE takes the write lock up front. Without it a read-then-write
 * transaction can fail with SQLITE_BUSY_SNAPSHOT when another writer commits in
 * between, which `busy_timeout` cannot rescue.
 */
export const tx = (fn) => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // already rolled back
    }
    throw error;
  }
};

export const now = () => Date.now();

/** WAL checkpoint + `VACUUM INTO` style backup, callable from cron/admin. */
export const backupTo = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const escaped = file.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  return file;
};

export { DB_PATH };
