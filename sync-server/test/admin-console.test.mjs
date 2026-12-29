/**
 * Admin console (Vue SPA build) test: static hosting + RBAC + audit + stats.
 *
 * Deliberately runs with **no** SYNC_ADMIN_TOKEN, so the whole management
 * surface has to be reachable through a `role='admin'` account bootstrapped
 * from SYNC_ADMIN_EMAIL / SYNC_ADMIN_PASSWORD — that is the path real
 * deployments use.
 *
 * Run: node test/admin-console.test.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { seedInvite, TEST_INVITE } from "./invite-fixture.mjs";

const PORT = 3199;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const BASE = `${ORIGIN}/api`;
const ADMIN_EMAIL = "root@example.com";
const ADMIN_PASSWORD = "sup3rSecret!";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-console-test-"));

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
    SYNC_ADMIN_EMAIL: ADMIN_EMAIL,
    SYNC_ADMIN_PASSWORD: ADMIN_PASSWORD,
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
    const res = await fetch(url.startsWith("http") ? url : `${ORIGIN}${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const raw of setCookie) {
      const pair = raw.split(";")[0];
      if (pair.startsWith("excalidraw_")) {
        cookie = pair;
      }
    }
    const type = res.headers.get("content-type") || "";
    let parsed = null;
    let raw = null;
    if (type.includes("application/json")) {
      parsed = await res.json().catch(() => null);
    } else if (type.includes("text/")) {
      parsed = await res.text().catch(() => "");
    } else {
      raw = Buffer.from(await res.arrayBuffer());
      parsed = raw.toString("latin1").slice(0, 200);
    }
    return {
      status: res.status,
      headers: res.headers,
      body: parsed,
      raw,
    };
  };
  return { request, get cookie() { return cookie; } };
};

const main = async () => {
  await waitForHealth();

  const admin = makeJar();

  // --- static hosting -----------------------------------------------------
  const index = await admin.request("GET", "/admin");
  check("GET /admin -> 200", index.status === 200, index.status);
  check(
    "/admin serves the built SPA",
    typeof index.body === "string" && index.body.includes("/admin/assets/"),
    typeof index.body === "string" ? index.body.slice(0, 200) : index.body,
  );
  check(
    "index.html is not cached",
    (index.headers.get("cache-control") || "").includes("no-store"),
    index.headers.get("cache-control"),
  );

  const csp = index.headers.get("content-security-policy") || "";
  check("SPA CSP is same-origin only", csp.includes("default-src 'self'") && !/https?:\/\//.test(csp), csp);
  check("SPA CSP forbids framing", csp.includes("frame-ancestors 'none'"), csp);

  const assetPath = /\/admin\/assets\/[A-Za-z0-9._-]+\.js/.exec(index.body)?.[0];
  check("index.html references a js bundle", !!assetPath, assetPath);

  if (assetPath) {
    const asset = await admin.request("GET", assetPath);
    check("asset -> 200", asset.status === 200, asset.status);
    check(
      "asset is immutable-cached",
      /immutable/.test(asset.headers.get("cache-control") || ""),
      asset.headers.get("cache-control"),
    );
    check(
      "asset is javascript",
      (asset.headers.get("content-type") || "").includes("javascript"),
      asset.headers.get("content-type"),
    );
  }

  const traversal = await admin.request("GET", "/admin/assets/../../src/server.mjs");
  check(
    "path traversal cannot read server source",
    traversal.status === 404 ||
      (typeof traversal.body === "string" && !traversal.body.includes("createAdminHandler")),
    traversal.status,
  );

  const missingAsset = await admin.request("GET", "/admin/assets/nope.js");
  check(
    "a missing hashed asset is a 404, not the shell",
    missingAsset.status === 404,
    missingAsset.status,
  );

  const spaRoute = await admin.request("GET", "/admin/some/deep/route");
  check(
    "an extension-less route falls back to the SPA shell",
    spaRoute.status === 200 && typeof spaRoute.body === "string",
    spaRoute.status,
  );

  // --- unauthenticated ----------------------------------------------------
  const session0 = await admin.request("GET", "/api/admin/session");
  check("session: enabled by the admin account", session0.body?.enabled === true, session0.body);
  check("session: not authenticated yet", session0.body?.authenticated === false, session0.body);

  const overview0 = await admin.request("GET", "/api/admin/overview");
  check("overview: 401 before login", overview0.status === 401, overview0.status);

  // --- login --------------------------------------------------------------
  const wrong = await admin.request("POST", "/api/admin/login", {
    email: ADMIN_EMAIL,
    password: "nope-nope",
  });
  check("login: wrong password rejected", wrong.status === 401, wrong.status);
  check("login: no cookie on failure", !admin.cookie, admin.cookie);

  const login = await admin.request("POST", "/api/admin/login", {
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
  });
  check("login: bootstrap admin accepted", login.status === 200, login.body);
  check("login: via password", login.body?.via === "password", login.body);
  check("login: session cookie set", !!admin.cookie, admin.cookie);

  const session1 = await admin.request("GET", "/api/admin/session");
  check("session: authenticated", session1.body?.authenticated === true, session1.body);
  check("session: actor is the email", session1.body?.actor === ADMIN_EMAIL, session1.body);
  check("session: via session", session1.body?.via === "session", session1.body);

  // --- overview / stats ---------------------------------------------------
  const overview = await admin.request("GET", "/api/admin/overview");
  check("overview: 200 with cookie", overview.status === 200, overview.status);
  check("overview: counts present", typeof overview.body?.users === "number" && overview.body?.users >= 1, overview.body?.users);
  check(
    "overview: storage buckets present",
    ["files", "elements", "snapshots", "database"].every(
      (k) => typeof overview.body?.bytes?.[k] === "number",
    ),
    overview.body?.bytes,
  );
  check("overview: at-rest encryption reported", overview.body?.atRest === true, overview.body?.atRest);
  check("overview: app url passed through", overview.body?.appUrl === "http://app.example.test", overview.body?.appUrl);

  const stats = await admin.request("GET", "/api/admin/stats?days=7");
  check("stats: 200", stats.status === 200, stats.status);
  check("stats: 7 buckets", stats.body?.points?.length === 7, stats.body?.points?.length);
  check(
    "stats: buckets carry the four series",
    stats.body?.points?.every((p) =>
      ["users", "docs", "edits", "sessions"].every((k) => typeof p[k] === "number"),
    ),
    stats.body?.points?.[0],
  );

  const statsBad = await admin.request("GET", "/api/admin/stats?days=999");
  check("stats: clamps absurd ranges", statsBad.status === 200 && statsBad.body?.points?.length <= 180, statsBad.body?.points?.length);

  // --- users --------------------------------------------------------------
  const users = await admin.request("GET", "/api/admin/users?page=1&size=25");
  check("users: 200", users.status === 200, users.status);
  check("users: lists the bootstrap admin", users.body?.items?.some((u) => u.email === ADMIN_EMAIL && u.role === "admin"), users.body?.items);
  const adminId = users.body?.items?.find((u) => u.email === ADMIN_EMAIL)?.id;

  // second account, promoted to admin, so the last-admin guard is testable
  const bob = makeJar();
  seedInvite(dataDir);
  const reg = await bob.request("POST", `${BASE}/auth/register`, {
    email: "bob@example.com",
    password: "bobSecret123",
    invite: TEST_INVITE,
  });
  check("register: second user", reg.status === 200 || reg.status === 201, reg.body);
  const bobId = (await admin.request("GET", "/api/admin/users?q=bob")).body?.items?.[0]?.id;
  check("users: search by email", !!bobId, bobId);

  const promote = await admin.request("PATCH", `/api/admin/users/${bobId}`, { role: "admin" });
  check("users: promote to admin", promote.status === 200 && promote.body?.ok === true, promote.body);
  check(
    "users: role persisted",
    (await admin.request("GET", "/api/admin/users?q=bob")).body?.items?.[0]?.role === "admin",
  );

  const badRole = await admin.request("PATCH", `/api/admin/users/${bobId}`, { role: "root" });
  check("users: rejects unknown roles", badRole.status === 400, badRole.status);

  const demote = await admin.request("PATCH", `/api/admin/users/${bobId}`, { role: "user" });
  check("users: demote while another admin exists", demote.status === 200, demote.body);

  const lastAdmin = await admin.request("PATCH", `/api/admin/users/${adminId}`, { role: "user" });
  check("users: last admin cannot be demoted", lastAdmin.status === 400, lastAdmin.status);

  // --- audit --------------------------------------------------------------
  const audit = await admin.request("GET", "/api/admin/audit?action=admin.login");
  check("audit: login recorded", audit.body?.items?.some((r) => r.action === "admin.login"), audit.body?.items?.length);
  check("audit: actor recorded", audit.body?.items?.some((r) => r.actor === ADMIN_EMAIL), audit.body?.items?.[0]);
  check(
    "audit: role change recorded",
    (await admin.request("GET", "/api/admin/audit?action=user.set-role")).body?.items?.length >= 2,
  );

  // --- settings -----------------------------------------------------------
  const close = await admin.request("POST", "/api/admin/settings", { allowRegistration: false });
  check("settings: close registration", close.status === 200 && close.body?.registration === false, close.body);
  check(
    "settings: overview reflects it",
    (await admin.request("GET", "/api/admin/overview")).body?.registration === false,
  );
  const blocked = await makeJar().request("POST", `${BASE}/auth/register`, {
    email: "eve@example.com",
    password: "eveSecret123",
  });
  check("settings: registration actually closed", blocked.status === 403 || blocked.status === 400, blocked.status);
  const reopen = await admin.request("POST", "/api/admin/settings", { allowRegistration: true });
  check("settings: reopen registration", reopen.status === 200 && reopen.body?.registration === true, reopen.body);

  // --- docs thumbnail preview ---------------------------------------------
  const aliceJar = makeJar();
  const aliceLogin = await aliceJar.request("POST", `${BASE}/auth/login`, {
    email: "bob@example.com",
    password: "bobSecret123",
  });
  check("docs: user login for thumb test", aliceLogin.status === 200, aliceLogin.status);
  const createdDoc = await aliceJar.request("POST", `${BASE}/docs`, { name: "Preview Board" });
  const previewDocId = createdDoc.body?.doc?.id;
  check("docs: doc created for preview", !!previewDocId, createdDoc.body);
  const noThumb = await admin.request("GET", `/api/admin/docs/${previewDocId}/thumb`);
  check("docs: missing thumb -> 404", noThumb.status === 404, noThumb.status);
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const uploadThumb = await aliceJar.request("POST", `${BASE}/docs/${previewDocId}/thumb`, {
    dataURL: png,
  });
  check("docs: user uploaded thumb", uploadThumb.status === 200, uploadThumb.status);
  const adminThumb = await admin.request("GET", `/api/admin/docs/${previewDocId}/thumb`);
  check("docs: admin thumb preview -> 200", adminThumb.status === 200, adminThumb.status);
  check(
    "docs: admin thumb CSP sandbox",
    (adminThumb.headers.get("content-security-policy") || "").includes("sandbox"),
    adminThumb.headers.get("content-security-policy"),
  );
  const docsList = await admin.request("GET", "/api/admin/docs?q=Preview");
  check(
    "docs: list exposes hasThumb=true",
    docsList.body?.items?.some((d) => d.id === previewDocId && d.hasThumb === true),
    docsList.body?.items,
  );

  // --- backup -------------------------------------------------------------
  const backup = await admin.request("GET", "/api/admin/backup");
  const raw = backup.raw || Buffer.alloc(0);
  check("backup: 200", backup.status === 200, backup.status);
  check(
    "backup: attachment",
    (backup.headers.get("content-disposition") || "").includes("attachment"),
    backup.headers.get("content-disposition"),
  );
  check("backup: looks like SQLite", raw.subarray(0, 16).toString("latin1").startsWith("SQLite format 3"), raw.subarray(0, 16).toString("latin1"));

  // --- logout -------------------------------------------------------------
  const out = await admin.request("POST", "/api/admin/logout");
  check("logout: 200", out.status === 200, out.status);
  check("logout: session gone", (await admin.request("GET", "/api/admin/session")).body?.authenticated === false);

  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILURE(S)`);
  server.kill();
  process.exit(failures === 0 ? 0 : 1);
};

main().catch((error) => {
  console.error(error);
  server.kill();
  process.exit(1);
});
