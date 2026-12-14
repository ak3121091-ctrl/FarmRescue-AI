import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getPublicEnvConfig, validateSupabasePublicEnv } from "@/lib/env";

let browserClient: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return validateSupabasePublicEnv().isValid;
}

export function getSupabaseConfigIssue(): string | null {
  return validateSupabasePublicEnv().reason;
}

export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (typeof window === "undefined") {
    return null;
  }

  const validation = validateSupabasePublicEnv();
  if (!validation.isValid) {
    return null;
  }

  if (!browserClient) {
    const { supabaseUrl, supabaseAnonKey } = getPublicEnvConfig();
    browserClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }

  return browserClient;
}

export function requireSupabaseBrowserClient(): SupabaseClient {
  const issue = getSupabaseConfigIssue();
  if (issue) {
    throw new Error(issue);
  }
  const client = getSupabaseBrowserClient();
  if (!client) {
    throw new Error(
      "Supabase browser authentication is only available in the browser.",
    );
  }
  return client;
}
