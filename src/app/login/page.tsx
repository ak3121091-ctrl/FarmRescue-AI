"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { GoogleAuthButton } from "@/components/auth/GoogleAuthButton";
import { useAuth } from "@/components/providers/AuthProvider";
import {
  getDashboardPathForRole,
  sanitizeNextPath,
} from "@/lib/auth/redirects";
import { requireSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  fetchUserProfile,
  needsProfileOnboarding,
  resolveRoleFromSessionUser,
} from "@/lib/supabase/profiles";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    user,
    role,
    isLoading,
    isConfigured,
    configIssue,
    needsOnboarding,
    refreshProfile,
  } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const requestedNext = sanitizeNextPath(searchParams.get("next"));

  useEffect(() => {
    if (isLoading || !user) {
      return;
    }
    if (needsOnboarding) {
      router.replace("/complete-profile");
      return;
    }
    if (role) {
      router.replace(requestedNext ?? getDashboardPathForRole(role));
    }
  }, [isLoading, needsOnboarding, requestedNext, role, router, user]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const form = event.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    setSubmitting(true);
    try {
      const supabase = requireSupabaseBrowserClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      const signedInUser = data.user;
      if (!signedInUser) {
        setErrorMessage("Sign-in succeeded, but no user session was returned.");
        return;
      }

      const { profile } = await fetchUserProfile(supabase, signedInUser.id);
      await refreshProfile();

      if (needsProfileOnboarding(signedInUser, profile)) {
        router.push("/complete-profile");
        return;
      }

      const resolvedRole = resolveRoleFromSessionUser(signedInUser, profile);
      const destination =
        requestedNext ?? getDashboardPathForRole(resolvedRole);
      router.push(destination);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to sign in right now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-md flex-col justify-center px-4 py-12">
      <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm sm:p-8">
        <div className="mb-6">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Welcome back</span>
          </span>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
            Sign in to FarmRescue AI
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Access your Farmer or Buyer dashboard.
          </p>
        </div>

        {!isConfigured ? (
          <div
            role="alert"
            className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
              aria-hidden="true"
            />
            <span>
              {configIssue ??
                "Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local."}
            </span>
          </div>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            aria-live="polite"
            className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="space-y-4">
          <GoogleAuthButton
            disabled={submitting}
            isConfigured={isConfigured}
            onClearError={() => setErrorMessage(null)}
            onError={(msg) => setErrorMessage(msg)}
          />

          <div className="relative flex items-center py-1">
            <div className="grow border-t border-slate-200" />
            <span className="mx-3 shrink-0 text-xs font-medium text-slate-400">
              or sign in with email
            </span>
            <div className="grow border-t border-slate-200" />
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-5">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="login-email"
              className="text-sm font-medium text-slate-800"
            >
              Email address <span aria-hidden="true">*</span>
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              required
              autoComplete="username"
              spellCheck={false}
              autoCapitalize="none"
              enterKeyHint="next"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder="you@farmrescue.example"
              aria-describedby="login-email-error"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
            <p
              id="login-email-error"
              className="fr-error-msg text-xs text-rose-700"
            >
              Enter a valid email address.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="login-password"
              className="text-sm font-medium text-slate-800"
            >
              Password <span aria-hidden="true">*</span>
            </label>
            <div className="relative">
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                required
                minLength={6}
                autoComplete="current-password"
                enterKeyHint="done"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="Enter your password"
                className="fr-input w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-12 pl-3.5 text-slate-900 placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-pressed={showPassword}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute top-1/2 right-2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !isConfigured}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Signing in…</span>
              </>
            ) : (
              <span>Sign in</span>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Don&apos;t have an account?{" "}
          <Link
            href="/signup"
            className="font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
          >
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[55vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
