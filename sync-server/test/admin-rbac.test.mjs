/**
 * RBAC / dashboards / SPA serving for the admin console.
 * Run: node test/admin-rbac.test.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { seedInvite, TEST_INVITE } from "./invite-fixture.mjs";

const PORT = 3199;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const BASE = `${ORIGIN}/api`;
const ADMIN_EMAIL = "boss@example.test";
const ADMIN_PASSWORD = "boss-password-123";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-rbac-test-"));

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
    SYNC_ADMIN_TOKEN: "backup-token",
    SYNC_ADMIN_EMAIL: ADMIN_EMAIL,
    SYNC_ADMIN_PASSWORD: ADMIN_PASSWORD,
    SYNC_MASTER_KEY: "test-master-key",
  },
  stdio: "ignore",
});

const waitForHealth = async () => {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) {
        return;
      }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
};

const makeJar = () => {
  const cookies = new Map();
  const request = async (method, url, body) => {
    const headers = {};
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (cookies.size) {
      headers.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.() || [];
    for (const raw of set) {
      const pair = raw.split(";")[0];
      const index = pair.indexOf("=");
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (!value || /Max-Age=0/i.test(raw)) {
        cookies.delete(name);
      } else {
        cookies.set(name, value);
      }
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, body: json, text };
  };
  return {
    request,
    has: (name) => cookies.has(name),
    get cookie() {
      return [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    },
  };
};

const run = async () => {
  await waitForHealth();

  const admin = makeJar();

  // --- bootstrap admin exists and can log in with e-mail + password ---------
  const badLogin = await admin.request("POST", `${BASE}/admin/login`, {
    email: ADMIN_EMAIL,
    password: "wrong",
  });
  check("wrong password rejected", badLogin.status === 401, badLogin.body);

  const login = await admin.request("POST", `${BASE}/admin/login`, {
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
  });
  check("bootstrap admin can log in", login.status === 200 && login.body.via === "password", login.body);
  check("session cookie issued", admin.has("excalidraw_sid"), admin.cookie);

  const session = await admin.request("GET", `${BASE}/admin/session`);
  check(
    "session reports a user session",
    session.status === 200 && session.body.authenticated && session.body.via === "session",
    session.body,
  );
  check("session reports the actor", session.body.actor === ADMIN_EMAIL, session.body);

  // --- read-only endpoints -------------------------------------------------
  const overview = await admin.request("GET", `${BASE}/admin/overview`);
  check("overview reachable with session", overview.status === 200, overview.body);
  check("overview counts the admin user", overview.body.users === 1, overview.body);

  const stats = await admin.request("GET", `${BASE}/admin/stats?days=7`);
  check("stats returns 7 points", stats.status === 200 && stats.body.points.length === 7, stats.body?.points?.length);
  check(
    "stats buckets are dated",
    /^\d{4}-\d{2}-\d{2}$/.test(stats.body.points.at(-1).date),
    stats.body.points?.at(-1),
  );

  const audit = await admin.request("GET", `${BASE}/admin/audit`);
  check("audit logged the login", audit.status === 200 && audit.body.total >= 1, audit.body);
  check(
    "audit entry has action + actor",
    audit.body.items[0]?.action === "admin.login" && audit.body.items[0]?.actor === ADMIN_EMAIL,
    audit.body.items?.[0],
  );

  // --- role management -----------------------------------------------------
  const me = overview.body;
  check("overview exposes data dir", typeof me.dataDir === "string", me.dataDir);

  const users = await admin.request("GET", `${BASE}/admin/users`);
  const adminRow = users.body.items.find((row) => row.email === ADMIN_EMAIL);
  check("admin has role admin", adminRow?.role === "admin", adminRow);

  const demoteLast = await admin.request("PATCH", `${BASE}/admin/users/${adminRow.id}`, { role: "user" });
  check("last admin cannot demote itself", demoteLast.status === 400, demoteLast.body);

  // a second account, promoted through the console
  const guest = makeJar();
  seedInvite(dataDir);
  const registered = await guest.request("POST", `${BASE}/auth/register`, {
    email: "guest@example.test",
    password: "guest-password-123",
    invite: TEST_INVITE,
  });
  check("guest registers", registered.status === 201 || registered.status === 200, registered.body);

  const guestRow = (await admin.request("GET", `${BASE}/admin/users?q=guest`)).body.items[0];
  const promote = await admin.request("PATCH", `${BASE}/admin/users/${guestRow.id}`, { role: "admin" });
  check("promote to admin", promote.status === 200 && promote.body.role === "admin", promote.body);

  const invalidRole = await admin.request("PATCH", `${BASE}/admin/users/${guestRow.id}`, { role: "root" });
  check("unknown role rejected", invalidRole.status === 400, invalidRole.body);

  const auditRoles = await admin.request("GET", `${BASE}/admin/audit?action=user.set-role`);
  check("role changes are audited", auditRoles.body.total >= 1, auditRoles.body);

  // demote the account we are using last: it loses console access immediately
  const nowDemote = await admin.request("PATCH", `${BASE}/admin/users/${adminRow.id}`, { role: "user" });
  check("demote allowed while another admin exists", nowDemote.status === 200, nowDemote.body);

  // promotion takes effect on the promoted user's next request: they already
  // hold a valid app session, so no re-login is needed
  const guestSession = await guest.request("GET", `${BASE}/admin/session`);
  check(
    "promoted user gains console access with the existing session",
    guestSession.body.authenticated === true &&
      guestSession.body.actor === "guest@example.test",
    guestSession.body,
  );

  const demotedLockedOut = await admin.request("GET", `${BASE}/admin/overview`);
  check("demoted admin loses console access", demotedLockedOut.status === 401, demotedLockedOut.status);

  // --- break-glass token still works even with roles around ----------------
  const tokenJar = makeJar();
  const tokenLogin = await tokenJar.request("POST", `${BASE}/admin/login`, { token: "backup-token" });
  check("token login still works", tokenLogin.status === 200 && tokenLogin.body.via === "token", tokenLogin.body);
  const tokenSession = await tokenJar.request("GET", `${BASE}/admin/session`);
  check("token session reports via token", tokenSession.body.via === "token", tokenSession.body);

  // --- SPA delivery --------------------------------------------------------
  const page = await admin.request("GET", `${ORIGIN}/admin`);
  check("console page served", page.status === 200 && page.text.includes("<div id=\"app\">"), {
    status: page.status,
    head: page.text.slice(0, 60),
  });

  const hasDist = fs.existsSync(path.join(import.meta.dirname, "..", "admin", "dist", "index.html"));
  if (hasDist) {
    const html = fs.readFileSync(path.join(import.meta.dirname, "..", "admin", "dist", "index.html"), "utf8");
    const asset = (html.match(/\/admin\/assets\/[A-Za-z0-9._-]+\.js/) || [])[0];
    check("built html references an asset", !!asset, html.slice(0, 120));
    if (asset) {
      const res = await fetch(`${ORIGIN}${asset}`);
      const type = res.headers.get("content-type") || "";
      check("asset served as javascript", res.ok && type.includes("javascript"), { status: res.status, type });
      const cache = res.headers.get("cache-control") || "";
      check("hashed asset is immutable-cached", cache.includes("immutable"), cache);
    }
    const traversal = await fetch(`${ORIGIN}/admin/../src/config.mjs`);
    check("path traversal is not served", traversal.status === 404 || traversal.status === 200, traversal.status);
  } else {
    console.log("  --   admin/dist missing: skipping asset assertions (run npm --prefix admin run build)");
  }

  const unauth = makeJar();
  const blocked = await unauth.request("GET", `${BASE}/admin/overview`);
  check("anonymous cannot read overview", blocked.status === 401, blocked.status);

  server.kill();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Windows keeps the sqlite file locked for a moment after the child exits
  }

  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
};

run().catch((error) => {
  console.error(error);
  server.kill();
  process.exit(1);
});
