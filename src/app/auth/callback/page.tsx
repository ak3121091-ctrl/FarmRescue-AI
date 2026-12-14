"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Loader2 } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { getDashboardPathForRole } from "@/lib/auth/redirects";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

function readOAuthErrorFromBrowser(searchParams: URLSearchParams): string | null {
  const queryDesc = searchParams.get("error_description");
  const queryError = searchParams.get("error");
  if (queryDesc || queryError) {
    return (queryDesc || queryError || "").replace(/\+/g, " ").trim();
  }

  if (typeof window !== "undefined" && window.location.hash) {
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const hashDesc = hashParams.get("error_description");
    const hashErr = hashParams.get("error");
    if (hashDesc || hashErr) {
      return (hashDesc || hashErr || "").replace(/\+/g, " ").trim();
    }
  }

  return null;
}

function AuthCallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    user,
    role,
    isLoading,
    isConfigured,
    configIssue,
    profileError,
    needsOnboarding,
    refreshProfile,
    signOut,
  } = useAuth();

  const [callbackError, setCallbackError] = useState<string | null>(null);
  const [exchangingCode, setExchangingCode] = useState(false);
  const [retryingProfile, setRetryingProfile] = useState(false);

  const oauthCode = searchParams.get("code");

  useEffect(() => {
    const urlError = readOAuthErrorFromBrowser(searchParams);
    if (urlError) {
      queueMicrotask(() => setCallbackError(urlError));
      return;
    }

    if (!isConfigured || isLoading || user) {
      return;
    }

    let cancelled = false;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      return;
    }

    void (async () => {
      setExchangingCode(true);
      try {
        const { data, error } = await supabase.auth.getSession();
        if (cancelled) return;

        if (error) {
          setCallbackError(error.message);
          return;
        }

        if (data.session?.user) {
          return;
        }

        if (oauthCode) {
          const { error: exchangeError } =
            await supabase.auth.exchangeCodeForSession(oauthCode);
          if (cancelled) return;
          if (exchangeError) {
            setCallbackError(exchangeError.message);
          }
          return;
        }

        setCallbackError(
          "No active Google authentication session was found. Please sign in again.",
        );
      } catch (err) {
        if (!cancelled) {
          setCallbackError(
            err instanceof Error
              ? err.message
              : "Failed to verify Google authentication callback.",
          );
        }
      } finally {
        if (!cancelled) {
          setExchangingCode(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isConfigured, isLoading, oauthCode, searchParams, user]);

  useEffect(() => {
    if (!isConfigured || isLoading || callbackError || profileError || !user) {
      return;
    }

    if (needsOnboarding) {
      router.replace("/complete-profile");
      return;
    }

    if (role) {
      router.replace(getDashboardPathForRole(role));
    }
  }, [
    callbackError,
    isConfigured,
    isLoading,
    needsOnboarding,
    profileError,
    role,
    router,
    user,
  ]);

  if (!isConfigured) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div
          role="alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-amber-950 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
              aria-hidden="true"
            />
            <div>
              <h1 className="text-base font-semibold">
                Supabase Authentication Not Configured
              </h1>
              <p className="mt-1 text-sm text-amber-900">
                {configIssue ??
                  "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local."}
              </p>
              <Link
                href="/login"
                className="mt-4 inline-flex items-center rounded-xl bg-amber-900 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
              >
                Return to Sign in
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (callbackError) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div
          role="alert"
          className="rounded-3xl border border-rose-200 bg-white p-7 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Google Sign-In Could Not Complete
              </h1>
              <p className="mt-1.5 text-sm text-rose-800">{callbackError}</p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/login"
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Back to Sign in
            </Link>
            <Link
              href="/signup"
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Go to Sign up
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (profileError) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div
          role="alert"
          className="rounded-3xl border border-rose-200 bg-white p-7 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Unable to Load Profile
              </h1>
              <p className="mt-1.5 text-sm text-rose-800">{profileError}</p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={retryingProfile}
              onClick={() => {
                setRetryingProfile(true);
                void refreshProfile().finally(() => setRetryingProfile(false));
              }}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {retryingProfile ? "Retrying…" : "Retry"}
            </button>
            <button
              type="button"
              onClick={() => {
                void signOut().then(() => router.replace("/login"));
              }}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <Loader2
        className="h-8 w-8 animate-spin text-emerald-700"
        aria-hidden="true"
      />
      <p className="text-sm font-semibold text-slate-800">
        {isLoading || exchangingCode || !user
          ? "Completing Google authentication…"
          : needsOnboarding
            ? "Opening profile setup…"
            : "Routing to your dashboard…"}
      </p>
      <p className="text-xs text-slate-500">
        Verifying your session and checking your FarmRescue AI profile.
      </p>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2
            className="h-7 w-7 animate-spin text-emerald-700"
            aria-hidden="true"
          />
        </div>
      }
    >
      <AuthCallbackContent />
    </Suspense>
  );
}
