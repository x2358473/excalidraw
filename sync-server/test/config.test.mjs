/**
 * Every SYNC_* knob is env-configurable with a sane default.
 * Run: node test/config.test.mjs
 *
 * `config.mjs` reads `process.env` at import time, so each case runs in a child
 * process with a purpose-built environment.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-config-test-"));

let failures = 0;
const check = (name, condition, detail) => {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` -> ${JSON.stringify(detail)}` : ""}`);
  }
};

/** evaluate a snippet with the given extra env, return parsed JSON from stdout */
const run = (env, snippet) => {
  const result = spawnSync(process.execPath, ["-e", snippet], {
    cwd: ROOT,
    env: { ...process.env, SYNC_DATA_DIR: dataDir, ...env },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`child failed: ${result.stderr || result.stdout}`);
  }
  return JSON.parse(result.stdout.trim().split("\n").pop());
};

const CONFIG_DUMP = `
  import { config } from "./src/config.mjs";
  console.log(JSON.stringify({
    port: config.port,
    host: config.host,
    cookieName: config.cookieName,
    cookieSameSite: config.cookieSameSite,
    cookieSecure: config.cookieSecure,
    sessionTtlDays: config.sessionTtlMs / 86400000,
    maxBodyMb: config.maxBodyBytes / 1048576,
    maxFileMb: config.maxFileBytes / 1048576,
    allowRegistration: config.allowRegistration,
    trustProxy: config.trustProxy,
    loginLimit: config.loginRateLimit,
    loginWindowMs: config.loginRateWindowMs,
    registerLimit: config.registerRateLimit,
    registerWindowMs: config.registerRateWindowMs,
    adminCookieName: config.adminCookieName,
    adminSessionHours: config.adminSessionMs / 3600000,
    adminLoginLimit: config.adminLoginRateLimit,
    adminLoginWindowMs: config.adminLoginRateWindowMs,
    adminPageSizeMax: config.adminPageSizeMax,
    scrypt: [config.scryptN, config.scryptR, config.scryptP, config.scryptKeylen],
    maxRevs: config.maxRevs,
    snapshotEvery: config.snapshotEvery,
    deletedTtlDays: config.deletedElementTtlMs / 86400000,
    appStateKeys: config.appStateKeys,
    sqliteSynchronous: config.sqliteSynchronous,
    logRequests: config.logRequests,
  }));
`;

console.log("== defaults (no SYNC_* set) ==");
{
  const env = {};
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("SYNC_")) {
      delete process.env[key];
    }
  }
  const d = run(env, CONFIG_DUMP);
  check("port 3002", d.port === 3002, d.port);
  check("host 127.0.0.1", d.host === "127.0.0.1", d.host);
  check("cookieName excalidraw_sid", d.cookieName === "excalidraw_sid", d.cookieName);
  check("samesite Lax", d.cookieSameSite === "Lax", d.cookieSameSite);
  check("cookieSecure off", d.cookieSecure === false, d.cookieSecure);
  check("session 30d", d.sessionTtlDays === 30, d.sessionTtlDays);
  check("body 16MB / file 4MB", d.maxBodyMb === 16 && d.maxFileMb === 4, d);
  check("registration open", d.allowRegistration === true, d.allowRegistration);
  check("trustProxy off", d.trustProxy === false, d.trustProxy);
  check(
    "login 20/5min, register 10/10min",
    d.loginLimit === 20 &&
      d.loginWindowMs === 300000 &&
      d.registerLimit === 10 &&
      d.registerWindowMs === 600000,
    d,
  );
  check(
    "admin 12h, 10/10min, page 200",
    d.adminSessionHours === 12 &&
      d.adminLoginLimit === 10 &&
      d.adminLoginWindowMs === 600000 &&
      d.adminPageSizeMax === 200,
    d,
  );
  check("scrypt 16384/8/1/32", JSON.stringify(d.scrypt) === "[16384,8,1,32]", d.scrypt);
  check(
    "history 10 revs / every 5 / tombstones 7d",
    d.maxRevs === 10 && d.snapshotEvery === 5 && d.deletedTtlDays === 7,
    d,
  );
  check(
    "synced appState keys",
    JSON.stringify(d.appStateKeys) === '["viewBackgroundColor","gridSize"]',
    d.appStateKeys,
  );
  check("sqlite FULL, no request log", d.sqliteSynchronous === "FULL" && d.logRequests === false, d);
}

console.log("== overrides via env ==");
{
  const d = run(
    {
      SYNC_PORT: "4100",
      SYNC_HOST: "0.0.0.0",
      SYNC_COOKIE_NAME: "sid_x",
      SYNC_COOKIE_SAMESITE: "strict",
      SYNC_COOKIE_SECURE: "1",
      SYNC_SESSION_TTL_DAYS: "7",
      SYNC_MAX_BODY_MB: "32",
      SYNC_MAX_FILE_MB: "8",
      SYNC_ALLOW_REGISTRATION: "0",
      SYNC_TRUST_PROXY: "yes",
      SYNC_LOGIN_RATE_LIMIT: "3",
      SYNC_LOGIN_RATE_WINDOW_MINUTES: "1",
      SYNC_REGISTER_RATE_LIMIT: "2",
      SYNC_REGISTER_RATE_WINDOW_MINUTES: "2",
      SYNC_ADMIN_COOKIE_NAME: "adm_x",
      SYNC_ADMIN_SESSION_HOURS: "1",
      SYNC_ADMIN_LOGIN_RATE_LIMIT: "4",
      SYNC_ADMIN_LOGIN_RATE_WINDOW_MINUTES: "3",
      SYNC_ADMIN_PAGE_SIZE_MAX: "50",
      SYNC_SCRYPT_N: "32768",
      SYNC_SCRYPT_R: "4",
      SYNC_SCRYPT_P: "2",
      SYNC_SCRYPT_KEYLEN: "64",
      SYNC_MAX_REVS: "3",
      SYNC_SNAPSHOT_EVERY: "1",
      SYNC_DELETED_ELEMENT_TTL_DAYS: "2",
      SYNC_APP_STATE_KEYS: " viewBackgroundColor , theme ,",
      SYNC_SQLITE_SYNCHRONOUS: "normal",
      SYNC_LOG_REQUESTS: "1",
    },
    CONFIG_DUMP,
  );
  check("port/host", d.port === 4100 && d.host === "0.0.0.0", d);
  check(
    "cookie name/samesite/secure/ttl",
    d.cookieName === "sid_x" &&
      d.cookieSameSite === "Strict" &&
      d.cookieSecure === true &&
      d.sessionTtlDays === 7,
    d,
  );
  check("body/file caps", d.maxBodyMb === 32 && d.maxFileMb === 8, d);
  check("SYNC_ALLOW_REGISTRATION=0 closes signups", d.allowRegistration === false, d.allowRegistration);
  check("trustProxy yes -> true", d.trustProxy === true, d.trustProxy);
  check(
    "rate limits",
    d.loginLimit === 3 &&
      d.loginWindowMs === 60000 &&
      d.registerLimit === 2 &&
      d.registerWindowMs === 120000,
    d,
  );
  check(
    "admin knobs",
    d.adminCookieName === "adm_x" &&
      d.adminSessionHours === 1 &&
      d.adminLoginLimit === 4 &&
      d.adminLoginWindowMs === 180000 &&
      d.adminPageSizeMax === 50,
    d,
  );
  check("scrypt knobs", JSON.stringify(d.scrypt) === "[32768,4,2,64]", d.scrypt);
  check(
    "history knobs",
    d.maxRevs === 3 && d.snapshotEvery === 1 && d.deletedTtlDays === 2,
    d,
  );
  check(
    "appState list trims + drops empties",
    JSON.stringify(d.appStateKeys) === '["viewBackgroundColor","theme"]',
    d.appStateKeys,
  );
  check(
    "sqlite normalised + request log",
    d.sqliteSynchronous === "NORMAL" && d.logRequests === true,
    d,
  );
}

console.log("== registration flag accepts the usual spellings ==");
for (const [value, expected] of [
  ["false", false],
  ["0", false],
  ["no", false],
  ["off", false],
  ["true", true],
  ["1", true],
  ["yes", true],
  ["", true],
]) {
  const d = run({ SYNC_ALLOW_REGISTRATION: value }, CONFIG_DUMP);
  check(`SYNC_ALLOW_REGISTRATION=${JSON.stringify(value)} -> ${expected}`, d.allowRegistration === expected, d.allowRegistration);
}

console.log("== cookie / client IP helpers ==");
{
  const out = run(
    {
      SYNC_COOKIE_NAME: "sess",
      SYNC_COOKIE_SAMESITE: "strict",
      SYNC_COOKIE_SECURE: "1",
      SYNC_SESSION_TTL_DAYS: "1",
      SYNC_TRUST_PROXY: "1",
    },
    `
      import { sessionCookie, clearCookie, clientIp } from "./src/auth.mjs";
      const fakeReq = (headers, remote) => ({ headers, socket: { remoteAddress: remote } });
      console.log(JSON.stringify({
        cookie: sessionCookie("tok"),
        cleared: clearCookie(),
        forwarded: clientIp(fakeReq({ "x-forwarded-for": "203.0.113.9, 10.0.0.2" }, "127.0.0.1")),
        realIp: clientIp(fakeReq({ "x-real-ip": "198.51.100.7" }, "127.0.0.1")),
        spoofed: clientIp(fakeReq({ "x-forwarded-for": "not-an-ip" }, "127.0.0.1")),
        direct: clientIp(fakeReq({}, "192.168.1.5")),
      }));
    `,
  );
  check("cookie name + SameSite + Secure + Max-Age", /^sess=tok; Path=\/; HttpOnly; SameSite=Strict; Max-Age=86400; Secure$/.test(out.cookie), out.cookie);
  check("cleared cookie keeps name", /^sess=; .*Max-Age=0/.test(out.cleared), out.cleared);
  check("x-forwarded-for left-most", out.forwarded === "203.0.113.9", out.forwarded);
  check("x-real-ip fallback", out.realIp === "198.51.100.7", out.realIp);
  check("non-IP header ignored", out.spoofed === "127.0.0.1", out.spoofed);
  check("socket address when no proxy headers", out.direct === "192.168.1.5", out.direct);
}

console.log("== trust proxy off ignores forwarded headers ==");
{
  const out = run(
    { SYNC_TRUST_PROXY: "0" },
    `
      import { clientIp } from "./src/auth.mjs";
      console.log(JSON.stringify({
        ip: clientIp({ headers: { "x-forwarded-for": "203.0.113.9" }, socket: { remoteAddress: "127.0.0.1" } }),
      }));
    `,
  );
  check("ignored -> socket address", out.ip === "127.0.0.1", out.ip);
}

fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
