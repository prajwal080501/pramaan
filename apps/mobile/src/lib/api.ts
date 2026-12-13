import * as SecureStore from "expo-secure-store";

/** The production API by default; point EXPO_PUBLIC_API_URL at a local API while developing. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || "https://pramaan-api-v2.vercel.app").replace(/\/+$/, "");

const TOKEN_KEY = "verbatix.token";
let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export async function loadToken() {
  token = await SecureStore.getItemAsync(TOKEN_KEY);
  return token;
}
export async function saveToken(t: string | null) {
  token = t;
  if (t) await SecureStore.setItemAsync(TOKEN_KEY, t);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}
export const authHeader = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});
/** Called once by the session provider: a 401 anywhere signs the user out. */
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** A key the API stores the response under, so a retried POST can't record twice. */
export const newKey = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

/** idempotent: true for a fresh key, or a key kept across retries of the same action. */
type Options = { method?: string; body?: unknown; idempotent?: boolean | string; signal?: AbortSignal };

/** JSON request to /api{path}. Throws ApiError with the server's message. */
export async function api<T>(path: string, { method = "GET", body, idempotent, signal }: Options = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, {
      method,
      signal,
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(idempotent ? { "Idempotency-Key": typeof idempotent === "string" ? idempotent : newKey() } : {}),
        ...authHeader(),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("No connection. Check your internet and try again.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) onUnauthorized?.();
  if (!res.ok) throw new ApiError((data as { error?: string }).error || `Request failed (${res.status})`, res.status);
  return data as T;
}
