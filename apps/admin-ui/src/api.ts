import { createSignal } from "solid-js";

const [activeBranch, setActiveBranch] = createSignal("main");
const [activeTenant, setActiveTenant] = createSignal("default");

export { activeBranch, setActiveBranch, activeTenant, setActiveTenant };

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ApiFetchOptions extends RequestInit {
  branchOverride?: string;
  tenantOverride?: string;
}

export function buildHeaders(extra?: HeadersInit, branchOverride?: string, tenantOverride?: string): Headers {
  const headers = new Headers(extra);
  headers.set("x-cakebase-branch", branchOverride ?? activeBranch());
  headers.set("x-cakebase-tenant", tenantOverride ?? activeTenant());
  return headers;
}

export async function apiFetch<T>(path: string, init: ApiFetchOptions = {}): Promise<T> {
  const { branchOverride, tenantOverride, headers: rawHeaders, ...rest } = init;
  const headers = buildHeaders(rawHeaders, branchOverride, tenantOverride);
  if (rest.body && typeof rest.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...rest,
    headers,
  });

  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const json = (await res.json()) as { error?: string; message?: string };
      if (json.error) msg = json.error;
      else if (json.message) msg = json.message;
    } catch {
      // ignore non-JSON error bodies
    }
    throw new ApiError(res.status, msg);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export function formatTime(input: string | number | null | undefined): string {
  if (input === null || input === undefined) return "—";
  const d = typeof input === "number" ? new Date(input) : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input);
  return d.toLocaleString(undefined, {
    hour12: false,
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
