import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/api", () => ({
  api: {
    invites: vi.fn(),
    createInvite: vi.fn(),
    revokeInvite: vi.fn(),
  },
}));

// ElMessage / ElMessageBox are auto-imported from element-plus at build time,
// so they have to be replaced at the module level rather than as globals.
vi.mock("element-plus", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    ElMessage: Object.assign(vi.fn(), {
      error: vi.fn(),
      success: vi.fn(),
      warning: vi.fn(),
    }),
    ElMessageBox: { confirm: vi.fn() },
  };
});

import { ElMessageBox } from "element-plus";

import { api } from "../src/api";
import { setLocale } from "../src/i18n";
import Invites from "../src/views/Invites.vue";

const row = (overrides = {}) => ({
  code: "ABCDEFGHJKLM",
  display: "ABCD-EFGH-JKLM",
  link: "https://draw.example.com/?invite=ABCD-EFGH-JKLM",
  note: "产品组 3 月",
  maxUses: 1,
  used: 0,
  remaining: 1,
  status: "active",
  createdBy: "admin",
  createdAt: Date.UTC(2026, 2, 1, 9, 0, 0),
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  lastUsedBy: null,
  ...overrides,
});

const buttonWithText = (wrapper, text) =>
  wrapper.findAll("button").find((button) => button.text() === text);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setLocale("zh-CN");
  api.invites.mockResolvedValue({
    items: [row()],
    total: 1,
    active: 1,
  });
});

describe("Invites", () => {
  it("renders the page of invites it fetched", async () => {
    const wrapper = mount(Invites);
    await flushPromises();

    expect(api.invites).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain("ABCD-EFGH-JKLM");
    expect(wrapper.text()).toContain("可用");
    expect(wrapper.text()).toContain("0 / 1");
    expect(wrapper.text()).toContain("产品组 3 月");
    expect(wrapper.text()).toContain("永不过期");
    expect(wrapper.text()).toContain("可用 1 个");
    expect(wrapper.text()).toContain("共 1 个邀请码");
  });

  it("falls back to a dash for a code without a note or user", async () => {
    api.invites.mockResolvedValue({
      items: [row({ note: "", lastUsedBy: null })],
      total: 1,
      active: 1,
    });
    const wrapper = mount(Invites);
    await flushPromises();

    expect(wrapper.text()).toContain("—");
  });

  it("only offers revoke while the code is still usable", async () => {
    api.invites.mockResolvedValue({
      items: [row(), row({ code: "ZZZZZZZZZZZZ", display: "ZZZZ-ZZZZ-ZZZZ", status: "used", used: 1, remaining: 0 })],
      total: 2,
      active: 1,
    });
    const wrapper = mount(Invites);
    await flushPromises();

    expect(buttonWithText(wrapper, "吊销")).toBeTruthy();
    expect(wrapper.findAll("button").filter((button) => button.text() === "吊销")).toHaveLength(1);
    expect(wrapper.text()).toContain("已用完");
  });

  it("filters from the first page", async () => {
    const wrapper = mount(Invites);
    await flushPromises();

    const select = wrapper.findComponent({ name: "ElSelect" });
    select.vm.$emit("update:modelValue", "used");
    select.vm.$emit("change", "used");
    await flushPromises();

    expect(api.invites).toHaveBeenLastCalledWith(expect.objectContaining({ status: "used", page: 1 }));
  });

  it("asks for an invite with the terms from the dialog and reloads", async () => {
    api.createInvite.mockResolvedValue({
      invite: row({ display: "NEWW-NEWW-NEWW" }),
      active: 2,
    });
    const wrapper = mount(Invites);
    await flushPromises();

    await buttonWithText(wrapper, "生成邀请码").trigger("click");
    wrapper.vm.createDialog.note = "团队";
    wrapper.vm.createDialog.maxUses = 3;
    wrapper.vm.createDialog.expiresInDays = 7;
    await flushPromises();

    expect(wrapper.vm.createDialog.open).toBe(true);

    await wrapper.vm.submitCreate();
    await flushPromises();

    expect(api.createInvite).toHaveBeenCalledWith({ note: "团队", maxUses: 3, expiresInDays: 7 });
    expect(wrapper.vm.created.open).toBe(true);
    expect(wrapper.vm.created.code).toBe("NEWW-NEWW-NEWW");
    expect(api.invites).toHaveBeenCalledTimes(2);
  });

  it("keeps the dialog open and reports when the server refuses", async () => {
    api.createInvite.mockRejectedValue(new Error("boom"));
    const wrapper = mount(Invites);
    await flushPromises();

    await buttonWithText(wrapper, "生成邀请码").trigger("click");
    await wrapper.vm.submitCreate();
    await flushPromises();

    expect(api.invites).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.createDialog.open).toBe(true);
  });

  it("revokes through the row action and reloads", async () => {
    ElMessageBox.confirm.mockResolvedValue("confirm");
    api.revokeInvite.mockResolvedValue({ revoked: true, active: 0 });
    const wrapper = mount(Invites);
    await flushPromises();

    await buttonWithText(wrapper, "吊销").trigger("click");
    await flushPromises();

    expect(api.revokeInvite).toHaveBeenCalledWith("ABCDEFGHJKLM");
    expect(api.invites).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the confirmation is dismissed", async () => {
    ElMessageBox.confirm.mockRejectedValue(new Error("cancel"));
    const wrapper = mount(Invites);
    await flushPromises();

    await buttonWithText(wrapper, "吊销").trigger("click");
    await flushPromises();

    expect(api.revokeInvite).not.toHaveBeenCalled();
    expect(api.invites).toHaveBeenCalledTimes(1);
  });
});
