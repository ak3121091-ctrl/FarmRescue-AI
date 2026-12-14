import { getApiBaseUrl } from "@/lib/env";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { FastAPIErrorBody, ValidationErrorItem } from "@/types/api";

export type AuthMode = "none" | "optional" | "required";

export interface ApiRequestOptions<TBody = unknown> {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: TBody;
  params?: Record<string, string | number | boolean | null | undefined>;
  auth?: AuthMode;
  signal?: AbortSignal;
  headers?: HeadersInit;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly detail: string;
  readonly isNetworkError: boolean;
  readonly isAuthError: boolean;

  constructor(params: {
    message: string;
    status: number;
    code?: string;
    detail?: string;
    isNetworkError?: boolean;
  }) {
    super(params.message);
    this.name = "ApiClientError";
    this.status = params.status;
    this.code = params.code;
    this.detail = params.detail ?? params.message;
    this.isNetworkError = Boolean(params.isNetworkError);
    this.isAuthError = params.status === 401 || params.status === 403;
  }
}

function formatValidationErrors(items: ValidationErrorItem[]): string {
  return items
    .map((item) => {
      const location = item.loc?.filter((part) => part !== "body").join(".");
      if (location && item.msg) {
        return `${location}: ${item.msg}`;
      }
      return item.msg ?? "Validation failed";
    })
    .join("; ");
}

function extractErrorMessage(
  payload: FastAPIErrorBody | string | null,
  status: number,
  fallbackText: string,
): { message: string; code?: string } {
  if (typeof payload === "string" && payload.trim()) {
    return { message: payload.trim() };
  }

  if (payload && typeof payload === "object") {
    const code = typeof payload.error === "string" ? payload.error : undefined;

    if (typeof payload.detail === "string" && payload.detail.trim()) {
      return { message: payload.detail.trim(), code };
    }

    if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      return { message: formatValidationErrors(payload.detail), code };
    }

    if (code) {
      return { message: code.replace(/_/g, " "), code };
    }
  }

  return {
    message: fallbackText || `Request failed with status ${status}.`,
  };
}

function buildUrl(
  path: string,
  params?: Record<string, string | number | boolean | null | undefined>,
): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${base}${normalizedPath}`);

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url.toString();
}

async function resolveAccessToken(): Promise<string | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    return null;
  }
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    return null;
  }
  return data.session?.access_token ?? null;
}

export async function apiRequest<TResponse, TBody = unknown>(
  path: string,
  options: ApiRequestOptions<TBody> = {},
): Promise<TResponse> {
  const {
    method = "GET",
    body,
    params,
    auth = "optional",
    signal,
    headers: customHeaders,
  } = options;

  const headers = new Headers(customHeaders);
  headers.set("Accept", "application/json");

  if (body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (auth !== "none") {
    const token = await resolveAccessToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    } else if (auth === "required") {
      throw new ApiClientError({
        message: "Authentication required. Please sign in to continue.",
        status: 401,
        code: "missing_access_token",
      });
    }
  }

  const targetUrl = buildUrl(path, params);

  const timeoutController = new AbortController();
  const timeoutId =
    typeof window !== "undefined"
      ? window.setTimeout(() => timeoutController.abort("timeout"), 15_000)
      : null;

  const onCallerAbort = () => timeoutController.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      throw new DOMException("The operation was aborted.", "AbortError");
    }
    signal.addEventListener("abort", onCallerAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: timeoutController.signal,
      cache: "no-store",
    });
  } catch (err) {
    if (signal?.aborted) {
      throw err instanceof DOMException
        ? err
        : new DOMException("The operation was aborted.", "AbortError");
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiClientError({
        message: "The request timed out. Please check your connection and try again.",
        status: 408,
        code: "request_timeout",
        isNetworkError: true,
      });
    }
    throw new ApiClientError({
      message: `Unable to reach FarmRescue API at ${getApiBaseUrl()}. Make sure the FastAPI server is running.`,
      status: 0,
      code: "network_error",
      isNetworkError: true,
    });
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    if (signal) signal.removeEventListener("abort", onCallerAbort);
  }

  const contentType = response.headers.get("content-type") ?? "";
  let parsedBody: FastAPIErrorBody | TResponse | string | null = null;

  if (response.status !== 204) {
    if (contentType.includes("application/json")) {
      try {
        parsedBody = (await response.json()) as FastAPIErrorBody | TResponse;
      } catch {
        parsedBody = null;
      }
    } else {
      try {
        parsedBody = await response.text();
      } catch {
        parsedBody = null;
      }
    }
  }

  if (!response.ok) {
    const { message, code } = extractErrorMessage(
      parsedBody as FastAPIErrorBody | string | null,
      response.status,
      response.statusText,
    );
    throw new ApiClientError({
      message,
      status: response.status,
      code,
      detail: message,
    });
  }

  return parsedBody as TResponse;
}

export function getReadableApiError(
  error: unknown,
  fallback = "Something went wrong while communicating with the server.",
): string {
  if (error instanceof ApiClientError) {
    if (error.status === 429) {
      return "Too many requests in a short window. Please wait a moment and try again.";
    }
    return error.detail;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}
