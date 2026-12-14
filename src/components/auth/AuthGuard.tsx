"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { getDashboardPathForRole } from "@/lib/auth/redirects";
import type { UserRole } from "@/types/api";

interface AuthGuardProps {
  allowedRoles?: UserRole[];
  children: ReactNode;
}

export function AuthGuard({ allowedRoles, children }: AuthGuardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const {
    user,
    role,
    isLoading,
    isConfigured,
    configIssue,
    profileError,
    needsOnboarding,
  } = useAuth();

  useEffect(() => {
    if (isLoading || !isConfigured) {
      return;
    }

    if (!user) {
      const next = pathname ? `?next=${encodeURIComponent(pathname)}` : "";
      router.replace(`/login${next}`);
      return;
    }

    if (needsOnboarding) {
      router.replace("/complete-profile");
      return;
    }

    if (allowedRoles && role && !allowedRoles.includes(role)) {
      router.replace(getDashboardPathForRole(role));
    }
  }, [
    allowedRoles,
    isConfigured,
    isLoading,
    needsOnboarding,
    pathname,
    role,
    router,
    user,
  ]);

  if (!isConfigured) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-amber-950 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <h2 className="text-base font-semibold">
                Supabase Authentication Not Configured
              </h2>
              <p className="mt-1 text-sm text-amber-900">
                {configIssue ??
                  "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local."}
              </p>
              <Link
                href="/"
                className="mt-4 inline-flex items-center rounded-lg bg-amber-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-amber-800"
              >
                Return home
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isLoading || !user || needsOnboarding) {
    return (
      <div className="flex min-h-[55vh] flex-col items-center justify-center gap-3 px-4 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
        <p className="text-sm font-medium text-slate-600">
          {needsOnboarding
            ? "Completing your account setup…"
            : "Verifying your session…"}
        </p>
      </div>
    );
  }

  if (allowedRoles && role && !allowedRoles.includes(role)) {
    return (
      <div className="flex min-h-[55vh] flex-col items-center justify-center gap-3 px-4 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
        <p className="text-sm font-medium text-slate-600">
          Redirecting to your dashboard…
        </p>
      </div>
    );
  }

  if (!role) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950 shadow-sm">
          <h2 className="text-base font-semibold">Profile Role Missing</h2>
          <p className="mt-1 text-sm text-rose-900">
            {profileError
              ? `Could not load your user profile: ${profileError}`
              : "Your account does not have an assigned farmer or buyer profile in Supabase yet."}
          </p>
          <p className="mt-2 text-xs text-rose-800">
            Ensure <code>backend/supabase_schema.sql</code> has been executed in
            your Supabase SQL Editor so the profile trigger and table exist.
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
