/** Fired when the server says the session is gone (signed out elsewhere, expired, revoked). */
export const UNAUTH_EVENT = "filamentry:unauthenticated";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly excerpt?: string | null, readonly httpStatus?: number | null, readonly retryAfter?: number) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "X-Filamentry": "1" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError("Cannot reach the Filamentry server", 0);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; code?: string; excerpt?: string | null; status?: number | null; retryAfter?: number };
    if (res.status === 401 && d.code === "unauthenticated") window.dispatchEvent(new Event(UNAUTH_EVENT));
    throw new ApiError(d.error ?? `HTTP ${res.status}`, res.status, d.code, d.excerpt, d.status, d.retryAfter);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body?: unknown) => request<T>("POST", url, body ?? {}),
  patch: <T>(url: string, body: unknown) => request<T>("PATCH", url, body),
  put: <T>(url: string, body: unknown) => request<T>("PUT", url, body),
  del: (url: string) => request<void>("DELETE", url),
};
