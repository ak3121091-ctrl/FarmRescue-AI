"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { getDashboardPathForRole } from "@/lib/auth/redirects";

export default function DashboardRedirectPage() {
  const router = useRouter();
  const { user, role, isLoading, isConfigured, needsOnboarding } = useAuth();

  useEffect(() => {
    if (isLoading || !isConfigured) {
      return;
    }

    if (!user) {
      router.replace("/login?next=%2Fdashboard");
      return;
    }

    if (needsOnboarding) {
      router.replace("/complete-profile");
      return;
    }

    if (role === "buyer") {
      router.replace("/dashboard/buyer");
    } else if (role === "farmer" || role === "admin") {
      router.replace(getDashboardPathForRole(role));
    }
  }, [isConfigured, isLoading, needsOnboarding, role, router, user]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
      <p className="text-sm font-medium text-slate-600">
        Routing to your workspace…
      </p>
    </div>
  );
}
