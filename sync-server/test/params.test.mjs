/**
 * Four-way parameter sync check (see AGENTS.md "参数四处同步"):
 *   src/*.mjs  ↔  docker-compose.yml  ↔  .env.example  ↔  DEPLOY.md §4
 *
 * Run: node test/params.test.mjs
 *
 * Catches the classic Docker mistake: a knob read by the server but missing from
 * `environment:` in compose — the container then silently runs on defaults.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let failures = 0;
const check = (name, condition, detail) => {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` -> ${JSON.stringify(detail)}` : ""}`);
  }
};

const srcFiles = fs
  .readdirSync(path.join(ROOT, "src"))
  .filter((f) => f.endsWith(".mjs"));
const src = srcFiles.map((f) => read(`src/${f}`)).join("\n");
const configSrc = read("src/config.mjs");
const composeSrc = read("docker-compose.yml");
const exampleSrc = read(".env.example");
const deploySrc = read("DEPLOY.md");

// 1. every SYNC_* the server actually reads
const serverVars = [
  ...new Set([...src.matchAll(/(?:process\.env|env)\.(SYNC_[A-Z0-9_]+)/g)].map((m) => m[1])),
].sort();

check("server reads a reasonable number of SYNC_* vars", serverVars.length >= 30, serverVars.length);

// 2. compose passes them into the container
// Zero-dependency extraction of keys under `services.sync.environment:`
const parseComposeEnvKeys = (yml) => {
  const keys = [];
  let inEnv = false;
  let envIndent = -1;
  for (const raw of yml.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith("#")) {
      continue;
    }
    const indent = raw.search(/\S/);
    const trimmed = raw.trim();
    if (!inEnv) {
      if (trimmed === "environment:") {
        inEnv = true;
        envIndent = indent;
      }
      continue;
    }
    if (indent <= envIndent) {
      break;
    }
    const m = trimmed.match(/^([A-Z0-9_]+):/);
    if (m) {
      keys.push(m[1]);
    }
  }
  return keys;
};
const composeEnv = parseComposeEnvKeys(composeSrc);
const missingInCompose = serverVars.filter((k) => !composeEnv.includes(k));
check("every SYNC_* is listed in docker-compose environment", missingInCompose.length === 0, missingInCompose);

// 3. compose does not invent knobs the server never reads (typos land here)
const extraInCompose = composeEnv.filter(
  (k) => k.startsWith("SYNC_") && !serverVars.includes(k),
);
check("docker-compose has no unknown SYNC_* keys", extraInCompose.length === 0, extraInCompose);

// 4. .env.example documents them (commented `# SYNC_X=` lines count as documented)
const exampleKeys = new Set(
  [...exampleSrc.matchAll(/^#?\s*(SYNC_[A-Z0-9_]+)=/gm)].map((m) => m[1]),
);
const missingInExample = serverVars.filter((k) => !exampleKeys.has(k));
check(".env.example documents every SYNC_*", missingInExample.length === 0, missingInExample);

// 5. DEPLOY.md §4 table mentions them
const missingInDeploy = serverVars.filter((k) => !deploySrc.includes(`\`${k}\``));
check("DEPLOY.md documents every SYNC_*", missingInDeploy.length === 0, missingInDeploy);

// 6. defaults agree between config.mjs and compose, except the container-specific
//    ones that intentionally differ (0.0.0.0 bind, TLS-ready cookie, trusted proxy).
const INTENTIONAL = new Set([
  "SYNC_HOST",
  "SYNC_COOKIE_SECURE",
  "SYNC_TRUST_PROXY",
  "SYNC_LOG_REQUESTS",
]);
const configDefault = (key) => {
  const call = configSrc.match(
    new RegExp(`(?:num|bool|list|minutes)\\(\\s*env\\.${key}\\s*,\\s*"?([^),"]*)"?\\s*\\)`),
  );
  if (call) {
    return call[1].trim();
  }
  const fallback = configSrc.match(new RegExp(`env\\.${key}\\s*\\|\\|\\s*"([^"]*)"`));
  return fallback ? fallback[1] : null;
};
const composeDefault = (key) => {
  const pattern = new RegExp(key + ":\\s*\"?\\$\\{" + key + ":-([^}]*)\\}");
  const m = composeSrc.match(pattern);
  return m ? m[1] : null;
};
const mismatches = serverVars
  .filter((key) => !INTENTIONAL.has(key))
  .map((key) => [key, configDefault(key), composeDefault(key)])
  .filter(([, cfg, cmp]) => cfg !== null && cmp !== null && cfg !== cmp)
  .map(([key, cfg, cmp]) => `${key}: config=${cfg} compose=${cmp}`);
check("config.mjs and compose defaults agree", mismatches.length === 0, mismatches);

// 7. the master key is guarded (`:?`), so an unset key cannot silently run plaintext
check(
  "compose guards SYNC_MASTER_KEY",
  /SYNC_MASTER_KEY:\s*\$\{SYNC_MASTER_KEY:\?/.test(composeSrc),
);

const extra = serverVars.filter((k) => !exampleKeys.has(k));
if (extra.length) {
  console.log(`\n  hint: add these to .env.example -> ${extra.join(", ")}`);
}
console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
