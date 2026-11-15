import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/api", () => ({
  api: { session: vi.fn(), logout: vi.fn() },
}));

import { api } from "../src/api";
import { setLocale } from "../src/i18n";
import App from "../src/App.vue";

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setLocale("zh-CN");
});

describe("App", () => {
  it("asks for a session and falls back to the login screen", async () => {
    api.session.mockResolvedValue({ enabled: true, authenticated: false });
    const wrapper = mount(App);
    await flushPromises();

    expect(api.session).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain("同步服务管理台");
    expect(wrapper.find(".console-layout").exists()).toBe(false);
  });

  it("offers the language switcher even before signing in", async () => {
    api.session.mockResolvedValue({ enabled: true, authenticated: false });
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.find(".locale-select").exists()).toBe(true);
  });

  it("treats an unreachable session endpoint as disabled", async () => {
    api.session.mockRejectedValue(new Error("404"));
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain("管理面尚未启用");
  });
});
