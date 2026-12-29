import { appJotaiStore, atom } from "../../app-jotai";

import { apiFetch, SyncError } from "./api";

export type SyncUser = {
  id: string;
  email: string;
};

export const syncUserAtom = atom<SyncUser | null>(null);
/** true once we asked the server who we are (avoids a login flash) */
export const syncAuthCheckedAtom = atom(false);

export const setSyncUser = (user: SyncUser | null) => {
  appJotaiStore.set(syncUserAtom, user);
};

export const getSyncUser = () => appJotaiStore.get(syncUserAtom);

export const refreshSession = async (): Promise<SyncUser | null> => {
  try {
    const { user } = await apiFetch<{ user: SyncUser | null }>("/auth/me");
    setSyncUser(user);
    return user;
  } catch (error) {
    // server unreachable / not configured: behave as "logged out" rather than
    // blocking the local-only experience
    if (!(error instanceof SyncError) || error.status >= 500) {
      console.warn("[sync] session check failed", error);
    }
    setSyncUser(null);
    return null;
  } finally {
    appJotaiStore.set(syncAuthCheckedAtom, true);
  }
};

export const login = async (email: string, password: string) => {
  const { user } = await apiFetch<{ user: SyncUser }>("/auth/login", {
    method: "POST",
    body: { email, password },
  });
  setSyncUser(user);
  return user;
};

export const register = async (
  email: string,
  password: string,
  invite: string,
) => {
  const { user } = await apiFetch<{ user: SyncUser }>("/auth/register", {
    method: "POST",
    body: { email, password, invite },
  });
  setSyncUser(user);
  return user;
};

export const logout = async () => {
  try {
    await apiFetch("/auth/logout", { method: "POST" });
  } finally {
    setSyncUser(null);
  }
};

export const logoutAll = async () => {
  try {
    await apiFetch<{ ok: boolean; killed: number }>("/auth/logout-all", {
      method: "POST",
    });
  } finally {
    setSyncUser(null);
  }
};

export const changePassword = async (
  currentPassword: string,
  newPassword: string,
) =>
  apiFetch<{ ok: boolean; revokedSessions: number }>("/auth/password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });
