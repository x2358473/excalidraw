import { SYNC_BASE_URL } from "../../app_constants";

export class SyncError extends Error {
  code: string;
  status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SyncError";
    this.status = status;
    this.code = code;
  }
}

const apiUrl = (path: string) => `${SYNC_BASE_URL}/api${path}`;

/**
 * Thin fetch wrapper: always sends/receives cookies, always JSON, and turns
 * error payloads into `SyncError` so callers can branch on `code`.
 */
export const apiFetch = async <T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> => {
  const { method = "GET", body, signal } = options;

  const response = await fetch(apiUrl(path), {
    method,
    credentials: "include",
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => null)
    : null;

  if (!response.ok) {
    const error = payload?.error;
    throw new SyncError(
      response.status,
      error?.code || "request_failed",
      error?.message || `request failed (${response.status})`,
    );
  }

  return payload as T;
};

/** fetches a binary endpoint (thumbnail) and returns an object URL */
export const fetchImageObjectUrl = async (path: string) => {
  const response = await fetch(apiUrl(path), { credentials: "include" });
  if (!response.ok) {
    return null;
  }
  return URL.createObjectURL(await response.blob());
};
