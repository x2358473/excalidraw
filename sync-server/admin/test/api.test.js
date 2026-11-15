import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, api } from "../src/api";

const json = (body, { ok = true, status = 200 } = {}) =>
  Promise.resolve({
    ok,
    status,
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
  });

const raw = (text, { ok = true, status = 200 } = {}) =>
  Promise.resolve({ ok, status, text: async () => text });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("request", () => {
  it("talks to the same origin and sends the session cookie", async () => {
    const fetchMock = vi.fn(() => json({ authenticated: true }));
    vi.stubGlobal("fetch", fetchMock);

    const data = await api.session();

    expect(data).toEqual({ authenticated: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/session");
    expect(init.credentials).toBe("same-origin");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it("serialises query parameters and skips empty ones", async () => {
    const fetchMock = vi.fn(() => json({ items: [], total: 0 }));
    vi.stubGlobal("fetch", fetchMock);

    await api.users({ q: "a b", page: 2, size: 5, action: "", missing: null, stale: undefined });

    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/users?q=a+b&page=2&size=5");
  });

  it("posts JSON bodies with the right content type", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await api.setRole("u1", "admin");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/users/u1");
    expect(init.method).toBe("PATCH");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ role: "admin" }));
  });

  it("encodes ids so an odd id cannot break the path", async () => {
    const fetchMock = vi.fn(() => json({}));
    vi.stubGlobal("fetch", fetchMock);

    await api.deleteDoc("a/b c");

    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/docs/a%2Fb%20c");
  });

  it("turns an error envelope into an ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => json({ error: { code: "bad_request", message: "last admin" } }, { ok: false, status: 400 })),
    );

    const error = await api.setRole("u1", "user").catch((problem) => problem);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.code).toBe("bad_request");
    expect(error.message).toBe("last admin");
  });

  it("keeps a non-JSON error body readable", async () => {
    vi.stubGlobal("fetch", vi.fn(() => raw("<html>nope</html>", { ok: false, status: 502 })));

    const error = await api.overview().catch((problem) => problem);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(502);
    expect(error.message).toContain("<html>nope</html>");
  });

  it("returns null for an empty 200 body", async () => {
    vi.stubGlobal("fetch", vi.fn(() => raw("")));
    await expect(api.logout()).resolves.toBeNull();
  });

  it("lets a network failure propagate", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    await expect(api.overview()).rejects.toThrow("offline");
  });
});

describe("backupUrl", () => {
  it("points at the download endpoint the browser navigates to", () => {
    expect(api.backupUrl).toBe("/api/admin/backup");
  });
});
