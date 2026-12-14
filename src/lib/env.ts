const DEFAULT_API_BASE_URL = "http://127.0.0.1:8000";

export interface PublicEnvConfig {
  apiBaseUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

function normalizeApiBaseUrl(rawUrl: string | undefined): string {
  const cleaned = (rawUrl ?? "").trim().replace(/\/+$/, "");
  if (!cleaned) {
    return DEFAULT_API_BASE_URL;
  }
  // Backend routes are registered under /api; strip trailing /api if accidentally included.
  return cleaned.endsWith("/api") ? cleaned.slice(0, -4) : cleaned;
}

export function getApiBaseUrl(): string {
  return normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL);
}

export function getPublicEnvConfig(): PublicEnvConfig {
  return {
    apiBaseUrl: getApiBaseUrl(),
    supabaseUrl: (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim(),
    supabaseAnonKey: (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim(),
  };
}

export function validateSupabasePublicEnv(): {
  isValid: boolean;
  reason: string | null;
} {
  const { supabaseUrl, supabaseAnonKey } = getPublicEnvConfig();

  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      isValid: false,
      reason:
        "Supabase credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.",
    };
  }

  if (
    !supabaseUrl.startsWith("https://") &&
    !supabaseUrl.startsWith("http://")
  ) {
    return {
      isValid: false,
      reason:
        "NEXT_PUBLIC_SUPABASE_URL must be a valid http(s) Supabase project URL.",
    };
  }

  // Never allow a Supabase secret / service-role key in browser env vars.
  if (
    supabaseAnonKey.startsWith("sb_secret_") ||
    supabaseAnonKey.toLowerCase().includes("service_role")
  ) {
    return {
      isValid: false,
      reason:
        "A secret or service-role key must never be placed in NEXT_PUBLIC_SUPABASE_ANON_KEY. Use the public anon/publishable key only.",
    };
  }

  return { isValid: true, reason: null };
}
