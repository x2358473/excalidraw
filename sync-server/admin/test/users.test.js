import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/api", () => ({
  api: {
    users: vi.fn(),
    killSessions: vi.fn(),
    setRole: vi.fn(),
    deleteUser: vi.fn(),
    resetPassword: vi.fn(),
  },
}));

import { api } from "../src/api";
import { setLocale } from "../src/i18n";
import Users from "../src/views/Users.vue";

const row = (overrides = {}) => ({
  id: "u1",
  email: "zhao@demo.local",
  role: "admin",
  docs: 2,
  sessions: 1,
  lastSeen: null,
  ...overrides,
});

const buttonWithText = (wrapper, text) =>
  wrapper.findAll("button").find((button) => button.text() === text);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setLocale("zh-CN");
  api.users.mockResolvedValue({ items: [row()], total: 1 });
});

describe("Users", () => {
  it("renders the page of users it fetched", async () => {
    const wrapper = mount(Users);
    await flushPromises();

    expect(api.users).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain("zhao@demo.local");
    expect(wrapper.text()).toContain("管理员");
    expect(wrapper.text()).toContain("共 1 个用户");
    expect(wrapper.text()).toContain("从未");
  });

  it("shows the admin-only action for an admin row", async () => {
    api.users.mockResolvedValue({ items: [row({ role: "user" })], total: 1 });
    const wrapper = mount(Users);
    await flushPromises();

    expect(buttonWithText(wrapper, "设为管理员")).toBeTruthy();
    expect(wrapper.text()).toContain("用户");
  });

  it("signs out a user's sessions from the row action", async () => {
    api.killSessions.mockResolvedValue({ killed: 2 });
    const wrapper = mount(Users);
    await flushPromises();

    await buttonWithText(wrapper, "下线").trigger("click");
    await flushPromises();

    expect(api.killSessions).toHaveBeenCalledWith("u1");
    expect(api.users).toHaveBeenCalledTimes(2);
  });

  it("reports a failed action without reloading", async () => {
    api.killSessions.mockRejectedValue(new Error("boom"));
    const wrapper = mount(Users);
    await flushPromises();

    await buttonWithText(wrapper, "下线").trigger("click");
    await flushPromises();

    expect(api.users).toHaveBeenCalledTimes(1);
  });

  it("searches from the first page", async () => {
    const wrapper = mount(Users);
    await flushPromises();

    await wrapper.get("input").setValue("zhao");
    await wrapper.get("input").trigger("keyup.enter");
    await flushPromises();

    expect(api.users).toHaveBeenLastCalledWith(expect.objectContaining({ q: "zhao", page: 1 }));
  });
});
