import type { UserRole } from "@/types/api";

export function isValidUserRole(value: unknown): value is UserRole {
  return value === "farmer" || value === "buyer" || value === "admin";
}

export function getDashboardPathForRole(role: UserRole | null | undefined): string {
  if (role === "buyer") {
    return "/dashboard/buyer";
  }
  if (role === "farmer" || role === "admin") {
    return "/dashboard/farmer";
  }
  return "/dashboard";
}

export function sanitizeNextPath(
  nextPath: string | null | undefined,
): string | null {
  if (!nextPath) {
    return null;
  }
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return null;
  }
  if (
    trimmed === "/login" ||
    trimmed === "/signup" ||
    trimmed === "/auth/callback" ||
    trimmed === "/complete-profile"
  ) {
    return null;
  }
  return trimmed;
}
