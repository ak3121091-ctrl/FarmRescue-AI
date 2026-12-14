"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Loader2, Save, UserCheck } from "lucide-react";
import {
  ProfileFieldsSection,
  buildInitialProfileFormValues,
  validateProfileFormValues,
  type ProfileFormValues,
} from "@/components/auth/ProfileFieldsSection";
import { useAuth } from "@/components/providers/AuthProvider";
import { ErrorAlert, SuccessAlert } from "@/components/ui/FeedbackBanner";
import { requireSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  updateExistingUserProfile,
  upsertUserProfile,
} from "@/lib/supabase/profiles";
import type { UserRole } from "@/types/api";

export function ProfileEditor({ expectedRole }: { expectedRole: UserRole }) {
  const { user, profile, profileError, refreshProfile } = useAuth();

  const effectiveRole: UserRole = profile?.role ?? expectedRole;
  const isBuyer = effectiveRole === "buyer";

  const [values, setValues] = useState<ProfileFormValues>(() =>
    buildInitialProfileFormValues({
      user,
      profile,
      initialRole:
        effectiveRole === "farmer" || effectiveRole === "buyer"
          ? effectiveRole
          : "farmer",
    }),
  );

  const [latitude, setLatitude] = useState(
    profile?.latitude !== null && profile?.latitude !== undefined
      ? String(profile.latitude)
      : "",
  );
  const [longitude, setLongitude] = useState(
    profile?.longitude !== null && profile?.longitude !== undefined
      ? String(profile.longitude)
      : "",
  );
  const [preferredUnit, setPreferredUnit] = useState(
    profile?.preferred_unit ?? "kg",
  );
  const [maxPricePerUnit, setMaxPricePerUnit] = useState(
    profile?.max_price_per_unit !== null &&
      profile?.max_price_per_unit !== undefined
      ? String(profile.max_price_per_unit)
      : "",
  );

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!user) {
      setErrorMsg(
        "Your session has ended. Sign in again to update your profile.",
      );
      return;
    }

    const { data: validated, error: validationError } =
      validateProfileFormValues(values, {
        requireRoleSelection: false,
        lockedRole: effectiveRole,
      });

    if (validationError || !validated) {
      setErrorMsg(
        validationError ?? "Please complete all required profile fields.",
      );
      return;
    }

    const latTrim = latitude.trim();
    const lonTrim = longitude.trim();
    if ((latTrim && !lonTrim) || (!latTrim && lonTrim)) {
      setErrorMsg(
        "Provide both latitude and longitude together, or leave both blank.",
      );
      return;
    }

    const parsedLat = latTrim ? Number(latTrim) : null;
    const parsedLon = lonTrim ? Number(lonTrim) : null;
    if (
      parsedLat !== null &&
      (Number.isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90)
    ) {
      setErrorMsg("Latitude must be between -90 and 90.");
      return;
    }
    if (
      parsedLon !== null &&
      (Number.isNaN(parsedLon) || parsedLon < -180 || parsedLon > 180)
    ) {
      setErrorMsg("Longitude must be between -180 and 180.");
      return;
    }

    const parsedMaxPrice = maxPricePerUnit.trim()
      ? Number(maxPricePerUnit)
      : null;
    if (
      parsedMaxPrice !== null &&
      (Number.isNaN(parsedMaxPrice) || parsedMaxPrice < 0)
    ) {
      setErrorMsg("Max price per unit must be 0 or greater.");
      return;
    }

    setSaving(true);
    try {
      const supabase = requireSupabaseBrowserClient();
      const commonPayload = {
        id: user.id,
        email: user.email ?? profile?.email ?? null,
        full_name: validated.fullName,
        phone: validated.phone,
        state: validated.state,
        district: validated.district,
        city_village: validated.cityVillage,
        location: validated.location,
        organization_name: validated.organizationName,
        latitude: parsedLat,
        longitude: parsedLon,
        farm_location: validated.farmLocation,
        main_crops: validated.mainCrops,
        typical_available_quantity: validated.typicalAvailableQuantity,
        buyer_type: validated.buyerType,
        preferred_crops: validated.preferredCrops,
        typical_order_quantity: validated.typicalOrderQuantity,
        ...(isBuyer
          ? {
              preferred_unit: preferredUnit.trim() || null,
              max_price_per_unit: parsedMaxPrice,
            }
          : {}),
      };

      const { error } = profile
        ? await updateExistingUserProfile(supabase, {
            ...commonPayload,
            role: effectiveRole,
          })
        : await upsertUserProfile(supabase, {
            ...commonPayload,
            role: effectiveRole === "buyer" ? "buyer" : "farmer",
          });

      if (error) {
        setErrorMsg(error);
        return;
      }

      await refreshProfile();
      setSuccessMsg("Profile saved to Supabase successfully.");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not save profile changes.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {profileError ? (
        <ErrorAlert
          message={`Could not load your Supabase profile: ${profileError}`}
        />
      ) : null}
      {errorMsg ? <ErrorAlert message={errorMsg} /> : null}
      {successMsg ? (
        <SuccessAlert message={successMsg} onDismiss={() => setSuccessMsg(null)} />
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-sm sm:p-7"
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <UserCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Account &amp; Matching Profile
              </h2>
              <p className="text-xs text-slate-500">
                Synced directly with your Supabase profile (RLS protected).
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold capitalize text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Role: {effectiveRole}
          </span>
        </div>

        <ProfileFieldsSection
          values={values}
          onChange={setValues}
          roleLocked
          lockedRole={effectiveRole}
          emailValue={user?.email ?? profile?.email ?? null}
          showReadOnlyEmail
          onClearError={() => {
            if (errorMsg) setErrorMsg(null);
            if (successMsg) setSuccessMsg(null);
          }}
        />

        {/* Advanced GPS & Buyer Pricing Preferences */}
        <div className="mt-6 grid gap-5 border-t border-slate-100 pt-5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-lat"
              className="text-sm font-medium text-slate-800"
            >
              Latitude (optional, for GPS distance matching)
            </label>
            <input
              id="profile-lat"
              name="latitude"
              type="number"
              step="any"
              min={-90}
              max={90}
              value={latitude}
              onChange={(e) => setLatitude(e.target.value)}
              placeholder="19.9975"
              className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-lon"
              className="text-sm font-medium text-slate-800"
            >
              Longitude (optional)
            </label>
            <input
              id="profile-lon"
              name="longitude"
              type="number"
              step="any"
              min={-180}
              max={180}
              value={longitude}
              onChange={(e) => setLongitude(e.target.value)}
              placeholder="73.7898"
              className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
            />
          </div>

          {isBuyer ? (
            <>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="profile-unit"
                  className="text-sm font-medium text-slate-800"
                >
                  Preferred unit
                </label>
                <input
                  id="profile-unit"
                  name="preferred_unit"
                  type="text"
                  maxLength={30}
                  value={preferredUnit}
                  onChange={(e) => setPreferredUnit(e.target.value)}
                  placeholder="kg"
                  className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="profile-max-price"
                  className="text-sm font-medium text-slate-800"
                >
                  Max price / unit (₹)
                </label>
                <input
                  id="profile-max-price"
                  name="max_price_per_unit"
                  type="number"
                  step="0.01"
                  min={0}
                  value={maxPricePerUnit}
                  onChange={(e) => setMaxPricePerUnit(e.target.value)}
                  placeholder="45.00"
                  className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
                />
              </div>
            </>
          ) : null}
        </div>

        <div className="mt-6 flex justify-end border-t border-slate-100 pt-5">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Saving changes…</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Save profile</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
