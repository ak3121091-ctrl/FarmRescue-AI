"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  UserPlus,
} from "lucide-react";
import { GoogleAuthButton } from "@/components/auth/GoogleAuthButton";
import {
  ProfileFieldsSection,
  buildInitialProfileFormValues,
  validateProfileFormValues,
  type ProfileFormValues,
  type SelectableRole,
} from "@/components/auth/ProfileFieldsSection";
import { useAuth } from "@/components/providers/AuthProvider";
import { getDashboardPathForRole } from "@/lib/auth/redirects";
import { requireSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  fetchUserProfile,
  needsProfileOnboarding,
  updateExistingUserProfile,
  upsertUserProfile,
} from "@/lib/supabase/profiles";

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    user,
    role: currentRole,
    isLoading,
    isConfigured,
    configIssue,
    needsOnboarding,
    refreshProfile,
  } = useAuth();

  const initialRoleParam = searchParams.get("role");
  const initialRole: SelectableRole | null =
    initialRoleParam === "buyer"
      ? "buyer"
      : initialRoleParam === "farmer"
        ? "farmer"
        : null;

  const [values, setValues] = useState<ProfileFormValues>(() =>
    buildInitialProfileFormValues({ initialRole }),
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmationNotice, setConfirmationNotice] = useState<string | null>(
    null,
  );

  useEffect(() => {
    if (isLoading || !user || confirmationNotice) {
      return;
    }
    if (needsOnboarding) {
      router.replace("/complete-profile");
      return;
    }
    if (currentRole) {
      router.replace(getDashboardPathForRole(currentRole));
    }
  }, [
    confirmationNotice,
    currentRole,
    isLoading,
    needsOnboarding,
    router,
    user,
  ]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setConfirmationNotice(null);

    const form = event.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const { data: validated, error: validationError } =
      validateProfileFormValues(values, { requireRoleSelection: true });

    if (validationError || !validated || !validated.role) {
      setErrorMessage(
        validationError ?? "Please complete all required profile fields.",
      );
      return;
    }

    const selectedRole = validated.role;
    const cleanedEmail = email.trim();
    if (!cleanedEmail) {
      setErrorMessage("Email address is required.");
      return;
    }

    setSubmitting(true);
    try {
      const supabase = requireSupabaseBrowserClient();

      // Strictly restrict signup metadata role to `'farmer' | 'buyer'` — never `'admin'`.
      const { data, error } = await supabase.auth.signUp({
        email: cleanedEmail,
        password,
        options: {
          data: {
            full_name: validated.fullName,
            role: selectedRole,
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
        },
      });

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      if (data.session && data.user) {
        const { profile: existingProfile } = await fetchUserProfile(
          supabase,
          data.user.id,
        );

        const profilePayload = {
          id: data.user.id,
          email: data.user.email ?? cleanedEmail,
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
        };

        // Preserve any existing role on existing profile, otherwise assign selectedRole
        const profileResult = existingProfile
          ? await updateExistingUserProfile(supabase, {
              ...profilePayload,
              role: existingProfile.role,
            })
          : await upsertUserProfile(supabase, {
              ...profilePayload,
              role: selectedRole,
            });

        if (profileResult.error) {
          setErrorMessage(
            `Account created, but profile setup returned an error: ${profileResult.error}`,
          );
          return;
        }

        await refreshProfile();

        if (needsProfileOnboarding(data.user, profileResult.profile)) {
          router.push("/complete-profile");
          return;
        }

        router.push(
          getDashboardPathForRole(profileResult.profile?.role ?? selectedRole),
        );
        return;
      }

      setConfirmationNotice(
        `Account created for ${cleanedEmail}. Please check your inbox to confirm your email address, then sign in to complete setup and access your ${selectedRole} dashboard.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to create your account right now. Please try again.",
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
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Create your account</span>
          </span>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
            Join FarmRescue AI
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Complete your Indian contact and role details to join as a Farmer or
            Buyer.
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

        {confirmationNotice ? (
          <div
            role="status"
            aria-live="polite"
            className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950"
          >
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <div>
                <h2 className="text-sm font-semibold">
                  Check your email to confirm signup
                </h2>
                <p className="mt-1 text-sm text-emerald-900">
                  {confirmationNotice}
                </p>
              </div>
            </div>
            <Link
              href="/login"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Go to sign in
            </Link>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              <GoogleAuthButton
                disabled={submitting}
                isConfigured={isConfigured}
                onClearError={() => setErrorMessage(null)}
                onError={(msg) => setErrorMessage(msg)}
              />
              <p className="text-center text-xs text-slate-500">
                New Google accounts will select Farmer or Buyer and confirm
                phone &amp; location right after connecting.
              </p>

              <div className="relative flex items-center py-1">
                <div className="grow border-t border-slate-200" />
                <span className="mx-3 shrink-0 text-xs font-medium text-slate-400">
                  or create account with email
                </span>
                <div className="grow border-t border-slate-200" />
              </div>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-6">
              <ProfileFieldsSection
                values={values}
                onChange={setValues}
                onClearError={() => {
                  if (errorMessage) setErrorMessage(null);
                }}
              />

              {/* Email & Password credentials */}
              <div className="space-y-4">
                <div className="border-b border-slate-100 pb-2">
                  <h2 className="text-xs font-bold tracking-wider text-emerald-800 uppercase">
                    Login Credentials
                  </h2>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="signup-email"
                    className="text-sm font-medium text-slate-800"
                  >
                    Email address <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id="signup-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="username"
                    spellCheck={false}
                    autoCapitalize="none"
                    enterKeyHint="next"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    aria-describedby="signup-email-error"
                    className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
                  />
                  <p
                    id="signup-email-error"
                    className="fr-error-msg text-xs text-rose-700"
                  >
                    Enter an email address in the format you@example.com.
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="signup-password"
                    className="text-sm font-medium text-slate-800"
                  >
                    Password <span aria-hidden="true">*</span>
                  </label>
                  <span
                    id="signup-password-help"
                    className="text-xs text-slate-500"
                  >
                    Minimum 8 characters.
                  </span>
                  <div className="relative">
                    <input
                      id="signup-password"
                      name="new-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      enterKeyHint="done"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Create a strong password"
                      aria-describedby="signup-password-help"
                      className="fr-input w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-12 pl-3.5 text-slate-900 placeholder:text-slate-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-pressed={showPassword}
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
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
              </div>

              <button
                type="submit"
                disabled={submitting || !isConfigured}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Creating account…</span>
                  </>
                ) : (
                  <span>
                    {values.selectedRole === "buyer"
                      ? "Create Buyer account"
                      : values.selectedRole === "farmer"
                        ? "Create Farmer account"
                        : "Create account"}
                  </span>
                )}
              </button>
            </form>
          </>
        )}

        <p className="mt-6 text-center text-sm text-slate-600">
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[55vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
        </div>
      }
    >
      <SignupForm />
    </Suspense>
  );
}
