import fs from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

/**
 * Regression guard for the removals documented in `AGENTS.md` →
 * 「已移除的上游商业入口」: all Excalidraw+ (plus.excalidraw.com /
 * app.excalidraw.com) surfaces were deleted from this fork, so no source file
 * may reintroduce them — usually this happens accidentally when merging
 * upstream.
 *
 * Static scan only: it reads files, it never imports or runs app code.
 * Pure string leftovers in `packages/excalidraw/locales/*.json` are on
 * purpose (see AGENTS.md) and are not scanned.
 */

const ROOT = path.resolve(__dirname, "..", "..");

const SCAN_ROOTS = ["excalidraw-app", "packages"];

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "dev",
  "prod",
  "build",
  "coverage",
  "locales",
]);

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".scss", ".css", ".html"];

/** this file necessarily contains the patterns it forbids */
const SKIP_FILES = new Set([
  path.join("excalidraw-app", "tests", "no-plus-surfaces.test.ts"),
]);

const FORBIDDEN: Array<{ pattern: RegExp; reason: string }> = [
  {
    // MIME type `application/vnd.excalidraw+json` is the file format, not brand
    pattern: /(?<!vnd\.)excalidraw\+/i,
    reason: "Excalidraw+ 品牌文案/链接",
  },
  {
    pattern: /plus\.excalidraw\.com/i,
    reason: "Excalidraw+ 站点链接",
  },
  {
    pattern: /VITE_APP_PLUS_/,
    reason: "已移除的 plus 环境变量",
  },
  {
    pattern: /isExcalidrawPlusSignedUser|excalidrawPlus|excplus-auth/,
    reason: "已移除的 plus 登录标识",
  },
  {
    pattern: /excalidraw-plus-export/,
    reason: "已移除的 plus 导出路由",
  },
  {
    pattern:
      /ExportToExcalidrawPlus|ExcalidrawPlusPromoBanner|ExcalidrawPlusIframeExport|EncryptedIcon/,
    reason: "已删除的 plus 组件",
  },
];

const walk = (dir: string, out: string[] = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        walk(full, out);
      }
    } else if (SOURCE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }

  return out;
};

const collectSources = () =>
  SCAN_ROOTS.flatMap((root) => walk(path.join(ROOT, root))).filter((file) => {
    return !SKIP_FILES.has(path.relative(ROOT, file));
  });

describe("removed Excalidraw+ surfaces", () => {
  const files = collectSources();

  it("scans the app and the packages (guards against a vacuous pass)", () => {
    expect(files.length).toBeGreaterThan(300);
    expect(files.some((file) => file.endsWith("App.tsx"))).toBe(true);
    expect(files.some((file) => file.endsWith("SyncBadge.tsx"))).toBe(true);
  });

  it("has no source file referencing Excalidraw+", () => {
    const violations: string[] = [];

    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);

      lines.forEach((line, index) => {
        for (const { pattern, reason } of FORBIDDEN) {
          if (pattern.test(line)) {
            violations.push(
              `${path.relative(ROOT, file)}:${
                index + 1
              } [${reason}] ${line.trim()}`,
            );
          }
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it("keeps the plus env vars out of the .env files", () => {
    for (const file of [".env.development", ".env.production", ".env.test"]) {
      const full = path.join(ROOT, file);

      if (!fs.existsSync(full)) {
        continue;
      }

      expect(fs.readFileSync(full, "utf8"), file).not.toMatch(/VITE_APP_PLUS_/);
    }
  });

  it("keeps the sync entry points in place", () => {
    const appConstants = fs.readFileSync(
      path.join(ROOT, "excalidraw-app", "app_constants.ts"),
      "utf8",
    );

    expect(appConstants).toMatch(/SYNC_DOC_PARAM/);
    expect(appConstants).toMatch(/VITE_APP_SYNC_URL|SYNC_BASE_URL/);
  });
});
