// JSON over fetch, same origin. A console call without a session goes to the sign-in page and comes back after.
import { navigate } from "./router";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (res.ok) return data as T;
  const err = (data?.error ?? {}) as { code?: string; message?: string };
  if (res.status === 401 && path.startsWith("/api/console")) {
    const here = location.pathname + location.search;
    if (location.pathname !== "/signin") navigate(`/signin?next=${encodeURIComponent(here)}`, { replace: true });
  }
  throw new ApiError(res.status, err.code ?? `HTTP_${res.status}`, err.message ?? "Something went wrong.");
}

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Couldn't reach the server. Check the connection and try again.");
