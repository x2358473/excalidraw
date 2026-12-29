// Thin wrapper around the admin API. Everything is same-origin: the console is
// served by the sync server itself, so the session cookie rides along and no
// base URL is configurable on purpose.

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

const request = async (path, { method = "GET", body } = {}) => {
  const response = await fetch(`/api/admin${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: { code: "invalid_response", message: text.slice(0, 200) } };
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error?.code || "",
      data?.error?.message || "",
    );
  }
  return data;
};

const query = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const api = {
  session: () => request("/session"),
  login: (email, password) => request("/login", { method: "POST", body: { email, password } }),
  loginWithToken: (token) => request("/login", { method: "POST", body: { token } }),
  logout: () => request("/logout", { method: "POST" }),

  overview: () => request("/overview"),
  stats: (days = 30) => request(`/stats${query({ days })}`),
  users: (params) => request(`/users${query(params)}`),
  docs: (params) => request(`/docs${query(params)}`),
  audit: (params) => request(`/audit${query(params)}`),
  invites: (params) => request(`/invites${query(params)}`),

  createInvite: (body) => request("/invites", { method: "POST", body }),
  revokeInvite: (code) =>
    request(`/invites/${encodeURIComponent(code)}`, { method: "DELETE" }),

  setRegistration: (allowRegistration) =>
    request("/settings", { method: "POST", body: { allowRegistration } }),
  setRole: (id, role) => request(`/users/${encodeURIComponent(id)}`, { method: "PATCH", body: { role } }),
  resetPassword: (id) => request(`/users/${encodeURIComponent(id)}/reset-password`, { method: "POST" }),
  killSessions: (id) => request(`/users/${encodeURIComponent(id)}/logout`, { method: "POST" }),
  deleteUser: (id) => request(`/users/${encodeURIComponent(id)}`, { method: "DELETE" }),
  deleteDoc: (id) => request(`/docs/${encodeURIComponent(id)}`, { method: "DELETE" }),
  docThumbUrl: (id) => `/api/admin/docs/${encodeURIComponent(id)}/thumb`,

  /** Downloading goes through the browser so the cookie is used as-is. */
  backupUrl: "/api/admin/backup",
};
