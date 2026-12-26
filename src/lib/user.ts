import { USER_ID_PATTERN } from "../../shared/constants";
import { AUTH_PROVIDERS, type AuthProvider, type MeResponse, type User } from "../../shared/schema";
import { api } from "./api";
import { signal } from "./signal";

const KEY = "fd_user";
const PROVIDER_KEY = "fd_provider";
const REPO_URL_KEY = "fd_repo_url";

function storedUser(): User | undefined {
  try {
    const v = localStorage.getItem(KEY);
    return v && new RegExp(`^${USER_ID_PATTERN}$`).test(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

function storedProvider(): AuthProvider | null {
  try {
    const v = localStorage.getItem(PROVIDER_KEY);
    return v && (AUTH_PROVIDERS as readonly string[]).includes(v) ? (v as AuthProvider) : null;
  } catch {
    return null;
  }
}

function storedRepoUrl(): string | null {
  try {
    const v = localStorage.getItem(REPO_URL_KEY);
    return v || null;
  } catch {
    return null;
  }
}

export type UserLoadState = "idle" | "loading" | "ok" | "error";

/**
 * Who is logged in, for display and optimistic UI only: the server attributes every change to
 * the session, whatever the client thinks. Cached so it is known offline. Before the first
 * /api/me answer on a device it is "" (nobody), and the next server copy corrects anything shown wrong.
 */
export const currentUser = signal<User>(storedUser() ?? "");
export const userKnown = signal<boolean>(storedUser() !== undefined);
export const userLoadState = signal<UserLoadState>(storedUser() !== undefined ? "ok" : "idle");
export const currentProvider = signal<AuthProvider | null>(storedProvider());
export const repoUrl = signal<string | null>(storedRepoUrl());

export async function refreshUser(): Promise<void> {
  if (!userKnown.get()) userLoadState.set("loading");
  try {
    const me = await api<MeResponse>("/me");
    try {
      localStorage.setItem(KEY, me.user);
      if (me.provider) localStorage.setItem(PROVIDER_KEY, me.provider);
      else localStorage.removeItem(PROVIDER_KEY);
      if (me.repoUrl) localStorage.setItem(REPO_URL_KEY, me.repoUrl);
      else localStorage.removeItem(REPO_URL_KEY);
    } catch {
      // Storage blocked: still update in-memory signals.
    }
    currentUser.set(me.user);
    currentProvider.set(me.provider ?? null);
    repoUrl.set(me.repoUrl ?? null);
    userKnown.set(true);
    userLoadState.set("ok");
  } catch {
    // Offline or logged out: keep any cached value; mark error so Settings never spins forever.
    if (!userKnown.get()) userLoadState.set("error");
  }
}

export function forgetUser(): void {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(PROVIDER_KEY);
    localStorage.removeItem(REPO_URL_KEY);
  } catch {
    // Storage blocked: nothing to forget.
  }
}
