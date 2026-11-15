import { beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "../src/i18n";
import { actionLabel, actionOptions, bytes, formatDetail } from "../src/format";

beforeEach(() => {
  setLocale("zh-CN");
});

describe("bytes", () => {
  it("keeps bytes without decimals", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(512)).toBe("512 B");
  });

  it("steps up through the units", () => {
    expect(bytes(1024)).toBe("1.0 KB");
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(1024 * 1024)).toBe("1.0 MB");
    expect(bytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(bytes(3 * 1024 * 1024 * 1024)).toBe("3.0 GB");
  });

  it("drops the decimal for large values and tolerates garbage", () => {
    expect(bytes(100 * 1024)).toBe("100 KB");
    expect(bytes(null)).toBe("0 B");
    expect(bytes("not a number")).toBe("0 B");
  });
});

describe("formatDetail", () => {
  it("translates the known audit payload keys and values", () => {
    expect(formatDetail('{"via":"password"}')).toBe("方式=账号密码");
    expect(formatDetail('{"role":"admin"}')).toBe("角色=管理员");
    expect(formatDetail('{"killed":3}')).toBe("下线会话=3");
  });

  it("renders booleans as on/off", () => {
    expect(formatDetail('{"registration":true}')).toBe("注册=开放");
    expect(formatDetail('{"registration":false}')).toBe("注册=关闭");
  });

  it("leaves unknown fields and plain text alone", () => {
    expect(formatDetail('{"foo":"bar"}')).toBe("foo=bar");
    expect(formatDetail("not json")).toBe("not json");
    expect(formatDetail(null)).toBe("—");
    expect(formatDetail("")).toBe("—");
  });

  it("follows the active locale", () => {
    setLocale("en");
    expect(formatDetail('{"via":"token"}')).toBe("Via=Token");
  });
});

describe("actions", () => {
  it("labels every known server action", () => {
    expect(actionLabel("admin.login")).toBe("登录管理台");
    expect(actionLabel("user.set-role")).toBe("修改角色");
    expect(actionLabel("settings.registration")).toBe("注册开关");
    expect(actionLabel("invite.create")).toBe("生成邀请码");
    expect(actionLabel("invite.revoke")).toBe("吊销邀请码");
    expect(actionLabel("user.register")).toBe("注册账号");
  });

  it("falls back to the raw action for anything unknown", () => {
    expect(actionLabel("something.new")).toBe("something.new");
  });

  it("offers a filter option per known action", () => {
    const options = actionOptions();
    expect(options).toHaveLength(10);
    expect(options.map((item) => item.value)).toContain("doc.delete");
    expect(options.map((item) => item.value)).toContain("invite.create");
    expect(options.every((item) => item.label && item.label !== item.value)).toBe(true);
  });
});
