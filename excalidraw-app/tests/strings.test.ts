import { describe, expect, it } from "vitest";

import {
  SYNC_STRING_KEYS,
  syncString,
  syncTimeAgo,
} from "../data/sync/strings";

const LANGS = ["zh-CN", "zh-TW", "en", "en-US", "de-DE", undefined];

describe("syncString", () => {
  it("has a non-empty string for every key in every language", () => {
    for (const language of LANGS) {
      for (const key of SYNC_STRING_KEYS) {
        const value = syncString(language, key, 3);
        expect(typeof value, `${language}/${key}`).toBe("string");
        expect(value.trim(), `${language}/${key}`).not.toBe("");
        // a missing entry would fall through as `undefined…` or the raw key
        expect(value, `${language}/${key}`).not.toBe(key);
      }
    }
  });

  it("keeps both translations distinct", () => {
    const same = SYNC_STRING_KEYS.filter(
      (key) => syncString("zh-CN", key) === syncString("en", key),
    );
    // only keys that are literally identical in both languages may appear here
    expect(same).toEqual([]);
  });

  it("picks Chinese for zh-* and English for everything else", () => {
    expect(syncString("zh-CN", "boards")).toBe("我的画板");
    expect(syncString("zh-TW", "boards")).toBe("我的画板");
    expect(syncString("en", "boards")).toBe("My boards");
    expect(syncString("de-DE", "boards")).toBe("My boards");
    expect(syncString(undefined, "boards")).toBe("My boards");
  });

  it("interpolates numbers and names", () => {
    expect(syncString("zh-CN", "meta", 3)).toBe("3 个元素");
    expect(syncString("en", "meta", 3)).toBe("3 element(s)");
    expect(syncString("zh-CN", "deleteConfirm", "周会白板")).toContain(
      "周会白板",
    );
    expect(syncString("en", "deleteConfirm", "Standup")).toContain("Standup");
    expect(syncString("en", "defaultBoardName", "11/14/2026")).toBe(
      "Board 11/14/2026",
    );
    expect(syncString("zh-CN", "conflicts", 2)).toContain("2");
  });
});

describe("syncTimeAgo", () => {
  const now = Date.now();
  const minute = 60_000;

  it("uses the just-now label under a minute", () => {
    expect(syncTimeAgo("zh-CN", now - 30_000)).toBe("刚刚");
    expect(syncTimeAgo("en", now - 30_000)).toBe("just now");
  });

  it("counts minutes, hours and days", () => {
    expect(syncTimeAgo("zh-CN", now - 5 * minute)).toBe("5 分钟前");
    expect(syncTimeAgo("en", now - 5 * minute)).toBe("5 min ago");
    expect(syncTimeAgo("zh-CN", now - 3 * 60 * minute)).toBe("3 小时前");
    expect(syncTimeAgo("en", now - 3 * 60 * minute)).toBe("3 h ago");
    expect(syncTimeAgo("zh-CN", now - 2 * 24 * 60 * minute)).toBe("2 天前");
    expect(syncTimeAgo("en", now - 2 * 24 * 60 * minute)).toBe("2 d ago");
  });

  it("falls back to an absolute date past a week", () => {
    const old = now - 10 * 24 * 60 * minute;
    expect(syncTimeAgo("zh-CN", old)).toBe(
      new Date(old).toLocaleDateString("zh-CN"),
    );
    expect(syncTimeAgo("en", old)).toBe(
      new Date(old).toLocaleDateString("en-US"),
    );
    expect(syncTimeAgo("en", old)).not.toContain("ago");
  });
});
