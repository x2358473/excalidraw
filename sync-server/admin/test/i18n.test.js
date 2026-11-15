import { beforeEach, describe, expect, it } from "vitest";

import { formatTime, locale, localeOptions, setLocale, t } from "../src/i18n";

beforeEach(() => {
  localStorage.clear();
  setLocale("zh-CN");
});

describe("t", () => {
  it("interpolates named parameters", () => {
    expect(t("overview.elements", { count: 12 })).toBe("12 个元素");
    expect(t("users.total", { total: 3 })).toBe("共 3 个用户");
  });

  it("switches dictionaries with the locale", () => {
    setLocale("en");
    expect(locale.value).toBe("en");
    expect(t("overview.elements", { count: 12 })).toBe("12 elements");
  });

  it("returns the key itself when nothing is translated", () => {
    expect(t("nope.missing")).toBe("nope.missing");
  });

  it("keeps unknown placeholders untouched", () => {
    expect(t("overview.elements", { other: 1 })).toBe("{count} 个元素");
  });
});

describe("setLocale", () => {
  it("persists the choice and ignores unsupported languages", () => {
    setLocale("en");
    expect(localStorage.getItem("excalidraw-admin-locale")).toBe("en");

    setLocale("kl-KL");
    expect(locale.value).toBe("en");
  });

  it("exposes both options for the switcher", () => {
    expect(localeOptions.map((item) => item.value)).toEqual(["zh-CN", "en"]);
  });
});

describe("formatTime", () => {
  it("uses the empty placeholder for missing timestamps", () => {
    expect(formatTime(null)).toBe("—");
    expect(formatTime(0)).toBe("—");
    expect(formatTime(undefined, "never")).toBe("never");
  });

  it("formats a real timestamp in the active locale", () => {
    const stamp = Date.UTC(2026, 0, 2, 3, 4, 0);
    expect(formatTime(stamp, "")).not.toBe("");
    setLocale("en");
    expect(formatTime(stamp, "")).toContain("2026");
  });
});
