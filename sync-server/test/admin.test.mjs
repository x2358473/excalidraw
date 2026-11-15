/**
 * Admin console test: `/admin` page + `/api/admin/*`.
 * Spawns the server on a throwaway data dir. Run: node test/admin.test.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { seedInvite, TEST_INVITE } from "./invite-fixture.mjs";

const PORT = 3198;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const BASE = `${ORIGIN}/api`;
const ADMIN_TOKEN = "test-admin-token";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-admin-test-"));

let failures = 0;
const check = (name, condition, detail) => {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` -> ${JSON.stringify(detail)}` : ""}`);
  }
};

const server = spawn(process.execPath, ["src/server.mjs"], {
  cwd: path.join(import.meta.dirname, ".."),
  env: {
    ...process.env,
    SYNC_PORT: String(PORT),
    SYNC_DATA_DIR: dataDir,
    SYNC_ALLOW_REGISTRATION: "true",
    SYNC_ADMIN_TOKEN: ADMIN_TOKEN,
    SYNC_MASTER_KEY: "test-master-key",
    SYNC_PUBLIC_APP_URL: "http://app.example.test",
  },
  stdio: "ignore",
});

const waitForHealth = async () => {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
};

/** one cookie jar per "browser" */
const makeJar = () => {
  let cookie = "";
  const request = async (method, url, body, extraHeaders = {}) => {
    const headers = { ...extraHeaders };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (cookie) {
      headers.Cookie = cookie;
    }
    const full = url.startsWith("http") ? url : `${ORIGIN}${url}`;
    const res = await fetch(full, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      const pair = setCookie.split(";")[0];
      if (/=;?$/.test(pair)) {
        cookie = "";
      } else {
        cookie = pair;
      }
    }
    const contentType = res.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await res.json()
      : await res.text();
    return { status: res.status, body: payload, headers: res.headers };
  };
  return { request, reset: () => (cookie = "") };
};

const adminJar = makeJar();
const userJar = makeJar();

// ---------------------------------------------------------------------------
const run = async () => {
  await waitForHealth();
  console.log("\nadmin console");

  // --- page ---------------------------------------------------------------
  const page = await adminJar.request("GET", "/admin");
  check("GET /admin -> 200", page.status === 200, page.status);
  check(
    "/admin is a self-contained page",
    typeof page.body === "string" && page.body.includes("管理台"),
  );
  // the console is either the built SPA (`default-src 'self'`, same-origin
  // assets) or the single-file fallback (`default-src 'none'`) — both must
  // forbid remote origins
  const csp = page.headers.get("content-security-policy") || "";
  check(
    "/admin sets a strict CSP",
    (csp.includes("default-src 'none'") || csp.includes("default-src 'self'")) &&
      !/https?:\/\//.test(csp) &&
      csp.includes("frame-ancestors 'none'"),
    csp,
  );

  // --- unauthenticated ----------------------------------------------------
  const session0 = await adminJar.request("GET", "/api/admin/session");
  check("session: enabled", session0.body.enabled === true, session0.body);
  check("session: not authenticated", session0.body.authenticated === false);

  const denied = await adminJar.request("GET", "/api/admin/overview");
  check("overview requires auth", denied.status === 401, denied.status);

  const wrong = await adminJar.request("POST", "/api/admin/login", {
    token: "nope",
  });
  check("login with wrong token -> 401", wrong.status === 401, wrong.status);

  const login = await adminJar.request("POST", "/api/admin/login", {
    token: ADMIN_TOKEN,
  });
  check("login with right token -> 200", login.status === 200, login.body);

  const session1 = await adminJar.request("GET", "/api/admin/session");
  check("session: authenticated", session1.body.authenticated === true);

  // --- header auth (curl style) -------------------------------------------
  const byHeader = await fetch(`${BASE}/admin/overview`, {
    headers: { "X-Admin-Token": ADMIN_TOKEN },
  });
  check("X-Admin-Token header works", byHeader.ok, byHeader.status);
  const byBadHeader = await fetch(`${BASE}/admin/overview`, {
    headers: { "X-Admin-Token": "wrong" },
  });
  check("bad X-Admin-Token -> 401", byBadHeader.status === 401, byBadHeader.status);

  // --- seed a user + document --------------------------------------------
  seedInvite(dataDir);
  const registered = await userJar.request("POST", "/api/auth/register", {
    email: "alice@example.com",
    password: "supersecret1",
    invite: TEST_INVITE,
  });
  check("registered alice", registered.status === 201, registered.body);
  const aliceId = registered.body.user.id;

  const created = await userJar.request("POST", "/api/docs", {
    name: "Alice board",
  });
  check("created a document", created.status === 201, created.body);
  const docId = created.body.doc.id;

  await userJar.request("POST", "/api/docs", { name: "Second board" });

  // --- overview -----------------------------------------------------------
  const overview = await adminJar.request("GET", "/api/admin/overview");
  check("overview: 1 user", overview.body.users === 1, overview.body);
  check("overview: 2 docs", overview.body.docs === 2, overview.body);
  check("overview: at-rest on", overview.body.atRest === true, overview.body);
  check(
    "overview: exposes app url",
    overview.body.appUrl === "http://app.example.test",
    overview.body.appUrl,
  );
  check(
    "overview: database size > 0",
    overview.body.bytes.database > 0,
    overview.body.bytes,
  );

  // --- users --------------------------------------------------------------
  const users = await adminJar.request("GET", "/api/admin/users?size=10");
  check("users: one row", users.body.items.length === 1, users.body);
  check(
    "users: aggregate doc count",
    users.body.items[0].docs === 2,
    users.body.items[0],
  );
  check(
    "users: aggregate session count",
    users.body.items[0].sessions === 1,
    users.body.items[0],
  );

  const searched = await adminJar.request(
    "GET",
    "/api/admin/users?q=alice%40example",
  );
  check("users: search hit", searched.body.total === 1, searched.body.total);
  const missed = await adminJar.request("GET", "/api/admin/users?q=zzz");
  check("users: search miss", missed.body.total === 0, missed.body.total);
  const wildcard = await adminJar.request("GET", "/api/admin/users?q=%25");
  check(
    "users: LIKE wildcards are escaped",
    wildcard.body.total === 0,
    wildcard.body.total,
  );

  // --- docs ---------------------------------------------------------------
  const docs = await adminJar.request("GET", "/api/admin/docs");
  check("docs: two rows", docs.body.items.length === 2, docs.body);
  check(
    "docs: owner email joined",
    docs.body.items[0].owner === "alice@example.com",
    docs.body.items[0],
  );

  // --- reset password -----------------------------------------------------
  const reset = await adminJar.request(
    "POST",
    `/api/admin/users/${aliceId}/reset-password`,
  );
  check(
    "reset-password returns a secret",
    typeof reset.body.password === "string" && reset.body.password.length >= 12,
    reset.body,
  );
  check(
    "reset-password kills the old session",
    (await userJar.request("GET", "/api/auth/me")).body.user === null,
  );

  const oldPwd = await userJar.request("POST", "/api/auth/login", {
    email: "alice@example.com",
    password: "supersecret1",
  });
  check("old password no longer works", oldPwd.status === 401, oldPwd.status);

  const newPwd = await userJar.request("POST", "/api/auth/login", {
    email: "alice@example.com",
    password: reset.body.password,
  });
  check("new password works", newPwd.status === 200, newPwd.body);

  // --- kick sessions ------------------------------------------------------
  const kicked = await adminJar.request(
    "POST",
    `/api/admin/users/${aliceId}/logout`,
  );
  check("force logout reports killed sessions", kicked.body.killed >= 1, kicked.body);
  check(
    "kicked user is logged out",
    (await userJar.request("GET", "/api/auth/me")).body.user === null,
  );

  // --- settings -----------------------------------------------------------
  const closed = await adminJar.request("POST", "/api/admin/settings", {
    allowRegistration: false,
  });
  check("registration closed", closed.body.registration === false, closed.body);
  const blocked = await makeJar().request("POST", "/api/auth/register", {
    email: "bob@example.com",
    password: "supersecret1",
  });
  check("register rejected while closed", blocked.status === 403, blocked.status);

  const reopened = await adminJar.request("POST", "/api/admin/settings", {
    allowRegistration: true,
  });
  check("registration reopened", reopened.body.registration === true, reopened.body);

  // --- backup -------------------------------------------------------------
  const backup = await fetch(`${ORIGIN}/api/admin/backup`, {
    headers: { "X-Admin-Token": ADMIN_TOKEN },
  });
  const bytes = Buffer.from(await backup.arrayBuffer());
  check("backup download -> 200", backup.ok, backup.status);
  check("backup is a sqlite file", bytes.subarray(0, 15).toString() === "SQLite format 3");
  check(
    "backup has attachment filename",
    (backup.headers.get("content-disposition") || "").includes(".db"),
    backup.headers.get("content-disposition"),
  );

  const noAuthBackup = await fetch(`${ORIGIN}/api/admin/backup`);
  check("backup requires auth", noAuthBackup.status === 401, noAuthBackup.status);

  // --- delete doc ---------------------------------------------------------
  const delDoc = await adminJar.request("DELETE", `/api/admin/docs/${docId}`);
  check("delete doc -> 200", delDoc.status === 200, delDoc.body);
  const afterDoc = await adminJar.request("GET", "/api/admin/docs");
  check("one doc left", afterDoc.body.total === 1, afterDoc.body.total);
  const twice = await adminJar.request("DELETE", `/api/admin/docs/${docId}`);
  check("deleting again -> 404", twice.status === 404, twice.status);

  // --- delete user --------------------------------------------------------
  const delUser = await adminJar.request("DELETE", `/api/admin/users/${aliceId}`);
  check("delete user reports doc count", delUser.body.docs === 1, delUser.body);
  check("delete user removed the row", delUser.body.deleted === true);
  const afterUser = await adminJar.request("GET", "/api/admin/users");
  check("no users left", afterUser.body.total === 0, afterUser.body.total);
  const afterAll = await adminJar.request("GET", "/api/admin/docs");
  check("cascade removed the docs", afterAll.body.total === 0, afterAll.body.total);

  // --- logout -------------------------------------------------------------
  const logout = await adminJar.request("POST", "/api/admin/logout");
  check("admin logout -> 200", logout.status === 200, logout.body);
  const afterLogout = await adminJar.request("GET", "/api/admin/overview");
  check("cookie cleared", afterLogout.status === 401, afterLogout.status);

  // --- unknown route ------------------------------------------------------
  const unknown = await adminJar.request("GET", "/api/admin/nope");
  check("unknown admin route -> 401 (no cookie)", unknown.status === 401, unknown.status);
};

run()
  .catch((error) => {
    failures++;
    console.error("  FAIL unexpected", error);
  })
  .finally(() => {
    server.kill();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // best effort
    }
    console.log(
      failures === 0 ? "\nALL PASSED\n" : `\n${failures} FAILURE(S)\n`,
    );
    process.exit(failures === 0 ? 0 : 1);
  });
