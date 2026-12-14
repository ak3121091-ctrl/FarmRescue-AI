import type { SupabaseClient, User } from "@supabase/supabase-js";
import { isValidUserRole } from "@/lib/auth/redirects";
import { isValidIndianMobileDigits, extractIndianMobileDigits } from "@/lib/validation/profile";
import type { BuyerType, Profile, UserRole } from "@/types/api";

export interface UpsertProfileInput {
  id: string;
  email: string | null;
  full_name: string;
  role: UserRole;
  location: string;
  state: string;
  district: string;
  city_village: string;
  organization_name?: string | null;
  buyer_type?: BuyerType | null;
  phone: string;
  latitude?: number | null;
  longitude?: number | null;
  farm_location?: string | null;
  main_crops?: string[];
  typical_available_quantity?: number | null;
  preferred_crops?: string[];
  typical_order_quantity?: number | null;
  preferred_unit?: string | null;
  max_price_per_unit?: number | null;
}

export async function fetchUserProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ profile: Profile | null; error: string | null }> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    return { profile: null, error: error.message };
  }

  return { profile: (data as Profile | null) ?? null, error: null };
}

/**
 * Inserts or updates a profile for newly registered accounts where role selection
 * is explicit. Never allows public calls to assign the `admin` role.
 */
export async function upsertUserProfile(
  supabase: SupabaseClient,
  input: UpsertProfileInput,
): Promise<{ profile: Profile | null; error: string | null }> {
  const safeRole: "farmer" | "buyer" = input.role === "buyer" ? "buyer" : "farmer";
  const effectiveBuyerType =
    safeRole === "buyer" ? (input.buyer_type ?? "restaurant") : null;

  const row: Record<string, unknown> = {
    id: input.id,
    email: input.email,
    full_name: input.full_name.trim(),
    role: safeRole,
    phone: input.phone.trim(),
    state: input.state.trim(),
    district: input.district.trim(),
    city_village: input.city_village.trim(),
    location: input.location.trim(),
    organization_name: input.organization_name?.trim() || null,
    buyer_type: effectiveBuyerType,
  };

  if (safeRole === "farmer") {
    row.farm_location = input.farm_location?.trim() || null;
    row.main_crops = input.main_crops ?? [];
    row.typical_available_quantity = input.typical_available_quantity ?? null;
  } else {
    row.farm_location = null;
    row.main_crops = [];
    row.typical_available_quantity = null;
  }

  if (input.latitude !== undefined) {
    row.latitude = input.latitude;
  }
  if (input.longitude !== undefined) {
    row.longitude = input.longitude;
  }
  if (input.preferred_crops !== undefined) {
    row.preferred_crops = safeRole === "buyer" ? input.preferred_crops : [];
  }
  if (input.typical_order_quantity !== undefined) {
    row.typical_order_quantity =
      safeRole === "buyer" ? input.typical_order_quantity : null;
  }
  if (input.preferred_unit !== undefined) {
    row.preferred_unit = input.preferred_unit?.trim() || null;
  }
  if (input.max_price_per_unit !== undefined) {
    row.max_price_per_unit = input.max_price_per_unit;
  }

  const { data, error } = await supabase
    .from("profiles")
    .upsert(row, { onConflict: "id" })
    .select("*")
    .single();

  if (error) {
    return { profile: null, error: error.message };
  }

  return { profile: data as Profile, error: null };
}

/**
 * Updates an existing user's profile WITHOUT modifying `role`.
 * Preserves existing farmer / buyer / admin roles across profile completion and dashboard edits.
 */
export async function updateExistingUserProfile(
  supabase: SupabaseClient,
  input: Omit<UpsertProfileInput, "role"> & { role?: UserRole },
): Promise<{ profile: Profile | null; error: string | null }> {
  const effectiveRole = input.role;
  const row: Record<string, unknown> = {
    full_name: input.full_name.trim(),
    phone: input.phone.trim(),
    state: input.state.trim(),
    district: input.district.trim(),
    city_village: input.city_village.trim(),
    location: input.location.trim(),
    organization_name: input.organization_name?.trim() || null,
  };

  if (effectiveRole === "buyer") {
    row.buyer_type = input.buyer_type ?? "restaurant";
    if (input.preferred_crops !== undefined) {
      row.preferred_crops = input.preferred_crops;
    }
    if (input.typical_order_quantity !== undefined) {
      row.typical_order_quantity = input.typical_order_quantity;
    }
  } else if (effectiveRole === "farmer" || effectiveRole === "admin") {
    row.buyer_type = null;
    if (input.farm_location !== undefined) {
      row.farm_location = input.farm_location?.trim() || null;
    }
    if (input.main_crops !== undefined) {
      row.main_crops = input.main_crops;
    }
    if (input.typical_available_quantity !== undefined) {
      row.typical_available_quantity = input.typical_available_quantity;
    }
  }

  if (input.latitude !== undefined) {
    row.latitude = input.latitude;
  }
  if (input.longitude !== undefined) {
    row.longitude = input.longitude;
  }
  if (input.preferred_unit !== undefined) {
    row.preferred_unit = input.preferred_unit?.trim() || null;
  }
  if (input.max_price_per_unit !== undefined) {
    row.max_price_per_unit = input.max_price_per_unit;
  }

  const { data, error } = await supabase
    .from("profiles")
    .update(row)
    .eq("id", input.id)
    .select("*")
    .single();

  if (error) {
    return { profile: null, error: error.message };
  }

  return { profile: data as Profile, error: null };
}

export function isPublicSignupRole(value: unknown): value is "farmer" | "buyer" {
  return value === "farmer" || value === "buyer";
}

/**
 * Resolves the user's effective role. Only trusts `admin` when stored in
 * the server/DB `profiles` table—never from client-editable `user_metadata`.
 */
export function resolveRoleFromSessionUser(
  user: User | null,
  profile: Profile | null,
): UserRole | null {
  if (profile && isValidUserRole(profile.role)) {
    return profile.role;
  }
  const metaRole = user?.user_metadata?.role;
  if (isPublicSignupRole(metaRole)) {
    return metaRole;
  }
  return null;
}

/**
 * Returns true when an authenticated user has NOT explicitly chosen Farmer or Buyer yet
 * (for example, a brand-new Google OAuth signup where `handle_new_auth_user()` defaulted
 * `role = 'farmer'` with empty profile columns).
 */
export function needsRoleSelection(
  user: User | null,
  profile: Profile | null,
): boolean {
  if (!user) {
    return false;
  }

  if (!profile || !isValidUserRole(profile.role)) {
    return true;
  }

  if (profile.role_locked === true) {
    return false;
  }

  if (profile.role === "admin" || profile.role === "buyer") {
    return false;
  }

  if (isPublicSignupRole(user.user_metadata?.role)) {
    return false;
  }

  const hasAnyExistingProfileData =
    Boolean(profile.organization_name?.trim()) ||
    Boolean(profile.phone?.trim()) ||
    Boolean(profile.state?.trim()) ||
    Boolean(profile.district?.trim()) ||
    Boolean(profile.city_village?.trim()) ||
    Boolean(profile.location?.trim()) ||
    Boolean(profile.farm_location?.trim()) ||
    (profile.main_crops?.length ?? 0) > 0 ||
    profile.typical_available_quantity !== null ||
    (profile.latitude !== null && profile.longitude !== null);

  return !hasAnyExistingProfileData;
}

/**
 * Returns true when the authenticated user must select a role or complete
 * required Indian marketplace profile fields before entering a dashboard.
 */
export function needsProfileOnboarding(
  user: User | null,
  profile: Profile | null,
): boolean {
  if (!user) {
    return false;
  }

  if (needsRoleSelection(user, profile)) {
    return true;
  }

  if (!profile) {
    return true;
  }

  if (profile.full_name.trim().length < 2) {
    return true;
  }

  const phoneDigits = extractIndianMobileDigits(profile.phone);
  if (!isValidIndianMobileDigits(phoneDigits)) {
    return true;
  }

  if (
    !profile.state?.trim() ||
    !profile.district?.trim() ||
    !profile.city_village?.trim()
  ) {
    return true;
  }

  if (profile.role === "buyer") {
    if (!profile.organization_name?.trim() || !profile.buyer_type) {
      return true;
    }
  }

  return false;
}
