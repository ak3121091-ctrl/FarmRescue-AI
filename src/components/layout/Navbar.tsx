"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, Sprout, UserCheck, X } from "lucide-react";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { useAuth } from "@/components/providers/AuthProvider";
import { getDashboardPathForRole } from "@/lib/auth/redirects";

export function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, profile, role, isLoading, needsOnboarding, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const dashboardHref = needsOnboarding
    ? "/complete-profile"
    : getDashboardPathForRole(role);
  const displayName =
    profile?.organization_name ||
    profile?.full_name ||
    user?.email ||
    "Account";

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      setMobileOpen(false);
      router.push("/login");
    } finally {
      setSigningOut(false);
    }
  };

  const roleBadgeClass =
    role === "buyer"
      ? "bg-amber-100 text-amber-900"
      : "bg-emerald-100 text-emerald-800";

  return (
    <header className="sticky top-0 z-40 border-b border-emerald-950/10 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-slate-900 transition-opacity hover:opacity-90"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm">
            <Sprout className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-base font-bold tracking-tight">
              FarmRescue <span className="text-emerald-700">AI</span>
            </span>
            <span className="hidden text-[11px] font-medium text-slate-500 min-[360px]:block">
              Agricultural Surplus Marketplace
            </span>
          </span>
        </Link>

        {/* Desktop navigation */}
        <nav
          aria-label="Primary"
          className="hidden items-center gap-1 lg:flex lg:gap-1.5"
        >
          <Link
            href="/"
            aria-current={pathname === "/" ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              pathname === "/"
                ? "bg-emerald-50 font-semibold text-emerald-800"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            Home
          </Link>

          <Link
            href="/#live-marketplace"
            className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Live Marketplace
          </Link>

          <Link
            href="/#how-it-works"
            className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            How It Works
          </Link>

          <Link
            href="/#ai-matching"
            className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            AI Matching
          </Link>

          {!isLoading && user ? (
            <>
              <Link
                href={dashboardHref}
                aria-current={pathname.startsWith("/dashboard") ? "page" : undefined}
                className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  pathname.startsWith("/dashboard")
                    ? "bg-emerald-50 font-semibold text-emerald-800"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                Dashboard
              </Link>
              <NotificationBell />
              <div className="ml-1 flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 py-1 pr-1.5 pl-3">
                <UserCheck
                  className="h-4 w-4 text-emerald-700"
                  aria-hidden="true"
                />
                <span className="max-w-[160px] truncate text-xs font-semibold text-slate-800">
                  {displayName}
                </span>
                {role ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${roleBadgeClass}`}
                  >
                    {role}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="ml-1 inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{signingOut ? "Signing out…" : "Sign out"}</span>
                </button>
              </div>
            </>
          ) : !isLoading ? (
            <div className="ml-1 flex items-center gap-2">
              <Link
                href="/login"
                aria-current={pathname === "/login" ? "page" : undefined}
                className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                  pathname === "/login"
                    ? "bg-emerald-50 text-emerald-800"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                Sign In
              </Link>
              <Link
                href="/signup"
                aria-current={pathname === "/signup" ? "page" : undefined}
                className="whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800"
              >
                Join Marketplace
              </Link>
            </div>
          ) : null}
        </nav>

        {/* Mobile controls: Notification bell (when signed in) + drawer toggle */}
        <div className="flex items-center gap-1.5 lg:hidden">
          {!isLoading && user && !needsOnboarding ? <NotificationBell /> : null}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav"
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile navigation drawer */}
      {mobileOpen ? (
        <nav
          id="mobile-nav"
          aria-label="Mobile"
          className="border-t border-slate-200 bg-white px-4 py-4 lg:hidden"
        >
          <div className="flex flex-col gap-1.5">
            <Link
              href="/"
              aria-current={pathname === "/" ? "page" : undefined}
              onClick={() => setMobileOpen(false)}
              className={`flex min-h-11 items-center rounded-xl px-3 py-2 text-sm font-medium ${
                pathname === "/"
                  ? "bg-emerald-50 font-semibold text-emerald-800"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              Home
            </Link>

            <Link
              href="/#live-marketplace"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 items-center rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Live Marketplace
            </Link>

            <Link
              href="/#how-it-works"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 items-center rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              How It Works
            </Link>

            <Link
              href="/#ai-matching"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 items-center rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              AI Matching
            </Link>

            {user ? (
              <>
                <Link
                  href={dashboardHref}
                  aria-current={pathname.startsWith("/dashboard") ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`flex min-h-11 items-center rounded-xl px-3 py-2 text-sm font-medium ${
                    pathname.startsWith("/dashboard")
                      ? "bg-emerald-50 font-semibold text-emerald-800"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  Dashboard ({role ?? "user"})
                </Link>
                <Link
                  href="/notifications"
                  aria-current={pathname === "/notifications" ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`flex min-h-11 items-center rounded-xl px-3 py-2 text-sm font-medium ${
                    pathname === "/notifications"
                      ? "bg-emerald-50 font-semibold text-emerald-800"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  Notifications
                </Link>
                <div className="my-1 border-t border-slate-100 pt-2">
                  <p className="px-3 text-xs text-slate-500">
                    Signed in as {displayName}
                  </p>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    disabled={signingOut}
                    className="mt-2 flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>{signingOut ? "Signing out…" : "Sign out"}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  aria-current={pathname === "/login" ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-11 items-center rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  Sign In
                </Link>
                <Link
                  href="/signup"
                  aria-current={pathname === "/signup" ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-11 items-center justify-center rounded-xl bg-emerald-700 px-3 py-2 text-center text-sm font-semibold text-white hover:bg-emerald-800"
                >
                  Join Marketplace
                </Link>
              </>
            )}
          </div>
        </nav>
      ) : null}
    </header>
  );
}
