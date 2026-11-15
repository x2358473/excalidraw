import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/api", () => ({
  api: { login: vi.fn(), loginWithToken: vi.fn() },
}));

import { api } from "../src/api";
import { setLocale } from "../src/i18n";
import Login from "../src/views/Login.vue";

const mountLogin = (session = { enabled: true }) =>
  mount(Login, { props: { session }, attachTo: document.body });

const submitButton = (wrapper) => wrapper.get("button.el-button--primary");

// The language <el-select> renders its own <input>, so pick the credential
// fields by their autocomplete hints instead of by index.
const fillAccount = async (wrapper, email = "admin@example.com", password = "secret") => {
  await wrapper.get('input[autocomplete="username"]').setValue(email);
  await wrapper.get('input[autocomplete="current-password"]').setValue(password);
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setLocale("zh-CN");
});

describe("Login", () => {
  it("keeps the submit button disabled until the form is filled", async () => {
    const wrapper = mountLogin();
    expect(submitButton(wrapper).attributes("disabled")).toBeDefined();

    await fillAccount(wrapper);

    expect(submitButton(wrapper).attributes("disabled")).toBeUndefined();
  });

  it("signs in with the account and reports completion", async () => {
    api.login.mockResolvedValue({ ok: true });
    const wrapper = mountLogin();

    await fillAccount(wrapper);
    await submitButton(wrapper).trigger("click");
    await flushPromises();

    expect(api.login).toHaveBeenCalledWith("admin@example.com", "secret");
    expect(wrapper.emitted("done")).toHaveLength(1);
  });

  it("shows the server message when the credentials are wrong", async () => {
    api.login.mockRejectedValue(new Error("invalid credentials"));
    const wrapper = mountLogin();

    await fillAccount(wrapper, "admin@example.com", "nope");
    await submitButton(wrapper).trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("invalid credentials");
    expect(wrapper.emitted("done")).toBeUndefined();
  });

  it("explains itself when the console is switched off server-side", () => {
    const wrapper = mountLogin({ enabled: false });
    expect(wrapper.text()).toContain("管理面尚未启用");
  });

  it("renders in English after a language switch", async () => {
    const wrapper = mountLogin();
    expect(wrapper.text()).toContain("同步服务管理台");

    setLocale("en");
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain("Sync server admin");
  });
});
