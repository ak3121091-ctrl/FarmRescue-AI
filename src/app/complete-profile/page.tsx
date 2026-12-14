"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { AlertCircle, CheckCircle2, Loader2, LogOut } from "lucide-react";
import {
  ProfileFieldsSection,
  buildInitialProfileFormValues,
  validateProfileFormValues,
  type ProfileFormValues,
} from "@/components/auth/ProfileFieldsSection";
import { useAuth } from "@/components/providers/AuthProvider";
import { getDashboardPathForRole } from "@/lib/auth/redirects";
import { requireSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  needsRoleSelection,
  updateExistingUserProfile,
  upsertUserProfile,
} from "@/lib/supabase/profiles";
import type { Profile, UserRole } from "@/types/api";

interface CompleteProfileFormProps {
  user: User;
  profile: Profile | null;
  roleLocked: boolean;
  existingRole: UserRole | null;
  onComplete: (targetRole: UserRole) => void;
  onSignOut: () => Promise<void>;
}

function CompleteProfileForm({
  user,
  profile,
  roleLocked,
  existingRole,
  onComplete,
  onSignOut,
}: CompleteProfileFormProps) {
  const { refreshProfile } = useAuth();
  const [values, setValues] = useState<ProfileFormValues>(() =>
    buildInitialProfileFormValues({
      user,
      profile,
      initialRole:
        roleLocked && (existingRole === "farmer" || existingRole === "buyer")
          ? existingRole
          : null,
    }),
  );

  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const form = event.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const { data: validated, error: validationError } =
      validateProfileFormValues(values, {
        requireRoleSelection: !roleLocked,
        lockedRole: existingRole,
      });

    if (validationError || !validated) {
      setErrorMessage(
        validationError ?? "Please complete all required profile fields.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const supabase = requireSupabaseBrowserClient();

      if (roleLocked) {
        const preservedRole: UserRole =
          existingRole ?? profile?.role ?? "farmer";
        const { error: updateError } = await updateExistingUserProfile(
          supabase,
          {
            id: user.id,
            email: user.email ?? profile?.email ?? null,
            role: preservedRole,
            full_name: validated.fullName,
            phone: validated.phone,
            state: validated.state,
            district: validated.district,
            city_village: validated.cityVillage,
            location: validated.location,
            organization_name: validated.organizationName,
            farm_location: validated.farmLocation,
            main_crops: validated.mainCrops,
            typical_available_quantity: validated.typicalAvailableQuantity,
            buyer_type: validated.buyerType,
            preferred_crops: validated.preferredCrops,
            typical_order_quantity: validated.typicalOrderQuantity,
          },
        );

        if (updateError) {
          setErrorMessage(`Could not update your profile: ${updateError}`);
          return;
        }

        // Preserve role without touching auth metadata role on existing accounts
        await supabase.auth.updateUser({
          data: {
            full_name: validated.fullName,
            phone: validated.phone,
            state: validated.state,
            district: validated.district,
            city_village: validated.cityVillage,
            location: validated.location,
            organization_name: validated.organizationName,
          },
        });

        await refreshProfile();
        onComplete(preservedRole);
        return;
      }

      const chosenRole = validated.role;
      if (!chosenRole) {
        setErrorMessage("Please choose Farmer or Buyer to continue.");
        return;
      }

      const { error: upsertError } = await upsertUserProfile(supabase, {
        id: user.id,
        email: user.email ?? profile?.email ?? null,
        role: chosenRole,
        full_name: validated.fullName,
        phone: validated.phone,
        state: validated.state,
        district: validated.district,
        city_village: validated.cityVillage,
        location: validated.location,
        organization_name: validated.organizationName,
        farm_location: validated.farmLocation,
        main_crops: validated.mainCrops,
        typical_available_quantity: validated.typicalAvailableQuantity,
        buyer_type: validated.buyerType,
        preferred_crops: validated.preferredCrops,
        typical_order_quantity: validated.typicalOrderQuantity,
      });

      if (upsertError) {
        setErrorMessage(`Could not save your profile: ${upsertError}`);
        return;
      }

      const { error: metadataError } = await supabase.auth.updateUser({
        data: {
          full_name: validated.fullName,
          role: chosenRole,
          phone: validated.phone,
          state: validated.state,
          district: validated.district,
          city_village: validated.cityVillage,
          location: validated.location,
          organization_name: validated.organizationName,
          farm_location: validated.farmLocation,
          main_crops: validated.mainCrops,
          typical_available_quantity: validated.typicalAvailableQuantity,
          buyer_type: validated.buyerType,
          preferred_crops: validated.preferredCrops,
          typical_order_quantity: validated.typicalOrderQuantity,
        },
      });

      if (metadataError) {
        setErrorMessage(
          `Profile saved, but metadata update failed: ${metadataError.message}`,
        );
        return;
      }

      await refreshProfile();
      onComplete(chosenRole);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to save your profile right now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-xl flex-col justify-center px-4 py-10">
      <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm sm:p-8">
        <div className="mb-6">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {roleLocked
                ? "Profile update required"
                : "Finish setting up your account"}
            </span>
          </span>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
            {roleLocked
              ? "Complete missing profile details"
              : "Complete your FarmRescue AI profile"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {roleLocked
              ? "Add your required Indian mobile number and location details to access your dashboard."
              : "Confirm your contact details and choose whether you are joining as a Farmer or Buyer."}
          </p>
        </div>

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

        <form onSubmit={handleSubmit} className="space-y-6">
          <ProfileFieldsSection
            values={values}
            onChange={setValues}
            roleLocked={roleLocked}
            lockedRole={existingRole}
            emailValue={user.email ?? profile?.email ?? null}
            showReadOnlyEmail
            onClearError={() => {
              if (errorMessage) setErrorMessage(null);
            }}
          />

          <button
            type="submit"
            disabled={submitting || signingOut}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Saving profile…</span>
              </>
            ) : (
              <span>Save &amp; Continue to Dashboard</span>
            )}
          </button>
        </form>

        <div className="mt-5 border-t border-slate-100 pt-4 text-center">
          <button
            type="button"
            disabled={signingOut || submitting}
            onClick={() => {
              setSigningOut(true);
              void onSignOut().finally(() => setSigningOut(false));
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-rose-700 disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {signingOut ? "Signing out…" : "Sign out and use another account"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CompleteProfilePage() {
  const router = useRouter();
  const {
    user,
    profile,
    role,
    isLoading,
    isConfigured,
    configIssue,
    profileError,
    needsOnboarding,
    refreshProfile,
    signOut,
  } = useAuth();
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (isLoading || !isConfigured) {
      return;
    }

    if (!user) {
      router.replace("/login");
      return;
    }

    if (!profileError && !needsOnboarding && role) {
      router.replace(getDashboardPathForRole(role));
    }
  }, [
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
          className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-sm text-amber-950"
        >
          {configIssue ??
            "Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local."}
        </div>
      </div>
    );
  }

  if (isLoading || !user) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
        <Loader2
          className="h-7 w-7 animate-spin text-emerald-700"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-slate-600">
          Loading your account profile…
        </p>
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
          <h1 className="text-lg font-bold text-slate-900">
            Could Not Load Profile
          </h1>
          <p className="mt-1.5 text-sm text-rose-800">{profileError}</p>
          <div className="mt-5 flex gap-3">
            <button
              type="button"
              disabled={retrying}
              onClick={() => {
                setRetrying(true);
                void refreshProfile().finally(() => setRetrying(false));
              }}
              className="flex-1 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {retrying ? "Retrying…" : "Retry"}
            </button>
            <button
              type="button"
              onClick={() => void signOut().then(() => router.replace("/login"))}
              className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!needsOnboarding) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
        <Loader2
          className="h-7 w-7 animate-spin text-emerald-700"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-slate-600">
          Opening your dashboard…
        </p>
      </div>
    );
  }

  const mustChooseRole = needsRoleSelection(user, profile);

  return (
    <CompleteProfileForm
      key={user.id}
      user={user}
      profile={profile}
      roleLocked={!mustChooseRole}
      existingRole={mustChooseRole ? null : (profile?.role ?? role)}
      onComplete={(savedRole) => {
        router.replace(getDashboardPathForRole(savedRole));
      }}
      onSignOut={async () => {
        await signOut();
        router.replace("/login");
      }}
    />
  );
}
