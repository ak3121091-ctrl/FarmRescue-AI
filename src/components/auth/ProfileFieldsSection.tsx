"use client";

import type { User } from "@supabase/supabase-js";
import { Building2, ShieldCheck, Tractor } from "lucide-react";
import { CropTagPicker } from "@/components/auth/CropTagPicker";
import {
  BUYER_TYPE_OPTIONS,
  INDIAN_STATES_AND_UTS,
  composeStructuredLocation,
  extractIndianMobileDigits,
  normalizeCropList,
  validateAndFormatIndianPhone,
} from "@/lib/validation/profile";
import type { BuyerType, Profile, UserRole } from "@/types/api";

export type SelectableRole = "farmer" | "buyer";

export interface ProfileFormValues {
  selectedRole: SelectableRole | null;
  fullName: string;
  phoneDigits: string;
  state: string;
  district: string;
  cityVillage: string;
  organizationName: string;
  farmLocation: string;
  mainCrops: string[];
  typicalAvailableQty: string;
  buyerType: BuyerType;
  preferredCrops: string[];
  typicalOrderQty: string;
}

function getMetadataString(user: User | null, key: string): string {
  const val = user?.user_metadata?.[key];
  return typeof val === "string" ? val.trim() : "";
}

function isBuyerTypeValue(value: unknown): value is BuyerType {
  return (
    value === "restaurant" ||
    value === "retailer" ||
    value === "wholesaler" ||
    value === "food_processor" ||
    value === "other"
  );
}

export function buildInitialProfileFormValues(options: {
  user?: User | null;
  profile?: Profile | null;
  initialRole?: SelectableRole | null;
}): ProfileFormValues {
  const { user = null, profile = null, initialRole = null } = options;

  const fullName =
    profile?.full_name?.trim() ||
    getMetadataString(user, "full_name") ||
    getMetadataString(user, "name");

  const phoneRaw = profile?.phone ?? getMetadataString(user, "phone");
  const phoneDigits = extractIndianMobileDigits(phoneRaw);

  const state = profile?.state?.trim() || getMetadataString(user, "state");
  const district =
    profile?.district?.trim() || getMetadataString(user, "district");
  const cityVillage =
    profile?.city_village?.trim() || getMetadataString(user, "city_village");

  const organizationName =
    profile?.organization_name?.trim() ||
    getMetadataString(user, "organization_name");

  const farmLocation =
    profile?.farm_location?.trim() ||
    getMetadataString(user, "farm_location") ||
    cityVillage;

  const mainCrops = normalizeCropList(
    (profile?.main_crops?.length ?? 0) > 0
      ? profile?.main_crops
      : user?.user_metadata?.main_crops,
  );

  const preferredCrops = normalizeCropList(
    (profile?.preferred_crops?.length ?? 0) > 0
      ? profile?.preferred_crops
      : user?.user_metadata?.preferred_crops,
  );

  const metaAvail = user?.user_metadata?.typical_available_quantity;
  const typicalAvailableQty =
    profile?.typical_available_quantity !== null &&
    profile?.typical_available_quantity !== undefined
      ? String(profile.typical_available_quantity)
      : typeof metaAvail === "number" && metaAvail > 0
        ? String(metaAvail)
        : "";

  const metaOrder = user?.user_metadata?.typical_order_quantity;
  const typicalOrderQty =
    profile?.typical_order_quantity !== null &&
    profile?.typical_order_quantity !== undefined
      ? String(profile.typical_order_quantity)
      : typeof metaOrder === "number" && metaOrder > 0
        ? String(metaOrder)
        : "";

  const buyerTypeCandidate =
    profile?.buyer_type ?? user?.user_metadata?.buyer_type;
  const buyerType: BuyerType = isBuyerTypeValue(buyerTypeCandidate)
    ? buyerTypeCandidate
    : "restaurant";

  return {
    selectedRole: initialRole,
    fullName,
    phoneDigits,
    state,
    district,
    cityVillage,
    organizationName,
    farmLocation,
    mainCrops,
    typicalAvailableQty,
    buyerType,
    preferredCrops,
    typicalOrderQty,
  };
}

export interface ValidatedProfileData {
  role: SelectableRole | null;
  fullName: string;
  phone: string;
  state: string;
  district: string;
  cityVillage: string;
  location: string;
  organizationName: string | null;
  farmLocation: string | null;
  mainCrops: string[];
  typicalAvailableQuantity: number | null;
  buyerType: BuyerType | null;
  preferredCrops: string[];
  typicalOrderQuantity: number | null;
}

export function validateProfileFormValues(
  values: ProfileFormValues,
  options: { requireRoleSelection: boolean; lockedRole?: UserRole | null },
): { data: ValidatedProfileData | null; error: string | null } {
  const effectiveRole: UserRole | null = options.requireRoleSelection
    ? values.selectedRole
    : (options.lockedRole ?? values.selectedRole);

  if (!effectiveRole) {
    return {
      data: null,
      error: "Please select whether your account is a Farmer or Buyer.",
    };
  }

  const fullName = values.fullName.trim();
  if (fullName.length < 2) {
    return {
      data: null,
      error: "Full name is required and must be at least 2 characters.",
    };
  }

  const phoneCheck = validateAndFormatIndianPhone(values.phoneDigits);
  if (!phoneCheck.valid) {
    return {
      data: null,
      error: phoneCheck.error ?? "Enter a valid 10-digit Indian mobile number.",
    };
  }

  const state = values.state.trim();
  if (!state) {
    return { data: null, error: "Please select your State." };
  }

  const district = values.district.trim();
  if (district.length < 2) {
    return { data: null, error: "Please enter your District." };
  }

  const cityVillage = values.cityVillage.trim();
  if (cityVillage.length < 2) {
    return { data: null, error: "Please enter your City or Village." };
  }

  const location = composeStructuredLocation(cityVillage, district, state);

  if (effectiveRole === "farmer" || effectiveRole === "admin") {
    const farmLocation = values.farmLocation.trim();
    if (effectiveRole === "farmer" && farmLocation.length < 2) {
      return {
        data: null,
        error: "Please enter your farm location (village, taluka, or landmark).",
      };
    }

    if (effectiveRole === "farmer" && values.mainCrops.length === 0) {
      return {
        data: null,
        error: "Please select or add at least one main crop grown.",
      };
    }

    const availTrim = values.typicalAvailableQty.trim();
    const parsedAvail = availTrim ? Number(availTrim) : null;
    if (
      parsedAvail !== null &&
      (Number.isNaN(parsedAvail) || parsedAvail <= 0)
    ) {
      return {
        data: null,
        error: "Typical available quantity must be greater than 0 kg.",
      };
    }

    return {
      data: {
        role: effectiveRole === "farmer" ? "farmer" : null,
        fullName,
        phone: phoneCheck.formatted,
        state,
        district,
        cityVillage,
        location,
        organizationName: values.organizationName.trim() || null,
        farmLocation: farmLocation || null,
        mainCrops: normalizeCropList(values.mainCrops),
        typicalAvailableQuantity: parsedAvail,
        buyerType: null,
        preferredCrops: [],
        typicalOrderQuantity: null,
      },
      error: null,
    };
  }

  // Buyer validation
  const businessName = values.organizationName.trim();
  if (businessName.length < 2) {
    return {
      data: null,
      error: "Business / organization name is required for Buyer accounts.",
    };
  }

  const orderTrim = values.typicalOrderQty.trim();
  const parsedOrder = orderTrim ? Number(orderTrim) : null;
  if (parsedOrder !== null && (Number.isNaN(parsedOrder) || parsedOrder <= 0)) {
    return {
      data: null,
      error: "Typical order quantity must be greater than 0 kg.",
    };
  }

  return {
    data: {
      role: "buyer",
      fullName,
      phone: phoneCheck.formatted,
      state,
      district,
      cityVillage,
      location,
      organizationName: businessName,
      farmLocation: null,
      mainCrops: [],
      typicalAvailableQuantity: null,
      buyerType: values.buyerType,
      preferredCrops: normalizeCropList(values.preferredCrops),
      typicalOrderQuantity: parsedOrder,
    },
    error: null,
  };
}

interface ProfileFieldsSectionProps {
  values: ProfileFormValues;
  onChange: (updater: (prev: ProfileFormValues) => ProfileFormValues) => void;
  roleLocked?: boolean;
  lockedRole?: UserRole | null;
  emailValue?: string | null;
  showReadOnlyEmail?: boolean;
  onClearError?: () => void;
}

export function ProfileFieldsSection({
  values,
  onChange,
  roleLocked = false,
  lockedRole = null,
  emailValue,
  showReadOnlyEmail = false,
  onClearError,
}: ProfileFieldsSectionProps) {
  const activeRole: UserRole | null = roleLocked
    ? (lockedRole ?? values.selectedRole)
    : values.selectedRole;

  const updateField = <K extends keyof ProfileFormValues>(
    key: K,
    nextValue: ProfileFormValues[K],
  ) => {
    onClearError?.();
    onChange((prev) => ({ ...prev, [key]: nextValue }));
  };

  return (
    <div className="space-y-5">
      {/* Common profile fields */}
      <div className="space-y-4">
        <div className="border-b border-slate-100 pb-2">
          <h2 className="text-xs font-bold tracking-wider text-emerald-800 uppercase">
            Personal &amp; Location Details
          </h2>
        </div>

        {showReadOnlyEmail && emailValue ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-email-readonly"
              className="text-sm font-medium text-slate-800"
            >
              Account email
            </label>
            <input
              id="profile-email-readonly"
              type="email"
              disabled
              value={emailValue}
              className="fr-input cursor-not-allowed rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-slate-600"
            />
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {/* Full name */}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label
              htmlFor="field-full-name"
              className="text-sm font-medium text-slate-800"
            >
              Full name <span aria-hidden="true">*</span>
            </label>
            <input
              id="field-full-name"
              name="full_name"
              type="text"
              required
              minLength={2}
              maxLength={120}
              autoComplete="name"
              value={values.fullName}
              onChange={(e) => updateField("fullName", e.target.value)}
              placeholder="Aarav Deshmukh"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>

          {/* Phone number (+91) */}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label
              htmlFor="field-phone"
              className="text-sm font-medium text-slate-800"
            >
              Mobile number (India +91) <span aria-hidden="true">*</span>
            </label>
            <div className="flex items-stretch overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-700/20">
              <span className="inline-flex shrink-0 items-center border-r border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700 select-none">
                +91
              </span>
              <input
                id="field-phone"
                name="phone"
                type="tel"
                inputMode="numeric"
                required
                pattern="[6-9][0-9]{9}"
                minLength={10}
                maxLength={10}
                autoComplete="tel-national"
                value={values.phoneDigits}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 10);
                  updateField("phoneDigits", digitsOnly);
                }}
                placeholder="9876543210"
                className="w-full bg-transparent px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
            </div>
            <p className="text-xs text-slate-500">
              Enter your 10-digit Indian mobile number (saved as +91XXXXXXXXXX).
            </p>
          </div>

          {/* State */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="field-state"
              className="text-sm font-medium text-slate-800"
            >
              State <span aria-hidden="true">*</span>
            </label>
            <select
              id="field-state"
              name="state"
              required
              value={values.state}
              onChange={(e) => updateField("state", e.target.value)}
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
            >
              <option value="">Select state / UT…</option>
              {values.state && !INDIAN_STATES_AND_UTS.includes(values.state) ? (
                <option value={values.state}>{values.state}</option>
              ) : null}
              {INDIAN_STATES_AND_UTS.map((stateName) => (
                <option key={stateName} value={stateName}>
                  {stateName}
                </option>
              ))}
            </select>
          </div>

          {/* District */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="field-district"
              className="text-sm font-medium text-slate-800"
            >
              District <span aria-hidden="true">*</span>
            </label>
            <input
              id="field-district"
              name="district"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={values.district}
              onChange={(e) => updateField("district", e.target.value)}
              placeholder="e.g., Nashik"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>

          {/* City / Village */}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label
              htmlFor="field-city-village"
              className="text-sm font-medium text-slate-800"
            >
              City / Village <span aria-hidden="true">*</span>
            </label>
            <input
              id="field-city-village"
              name="city_village"
              type="text"
              required
              minLength={2}
              maxLength={120}
              autoComplete="address-level2"
              value={values.cityVillage}
              onChange={(e) => updateField("cityVillage", e.target.value)}
              placeholder="e.g., Lasalgaon or Pune"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>
        </div>
      </div>

      {/* Account Type (Farmer or Buyer — locked for existing accounts) */}
      {roleLocked && activeRole ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck
              className="h-5 w-5 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
            <div>
              <p className="text-xs font-semibold text-emerald-900">
                Existing account type:{" "}
                <span className="capitalize">{activeRole}</span>
              </p>
              <p className="text-[11px] text-emerald-800">
                Your existing role and records are preserved automatically.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <fieldset className="space-y-2.5">
          <legend className="text-sm font-medium text-slate-800">
            Account type <span aria-hidden="true">*</span>
          </legend>
          <div className="grid grid-cols-2 gap-3">
            <label
              htmlFor="account-role-farmer"
              className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-4 transition-colors focus-within:ring-2 focus-within:ring-emerald-700 ${
                values.selectedRole === "farmer"
                  ? "border-emerald-700 bg-emerald-50/70 text-emerald-950"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <Tractor
                  className={`h-5 w-5 ${
                    values.selectedRole === "farmer"
                      ? "text-emerald-700"
                      : "text-slate-500"
                  }`}
                  aria-hidden="true"
                />
                <input
                  id="account-role-farmer"
                  name="account_role"
                  type="radio"
                  value="farmer"
                  checked={values.selectedRole === "farmer"}
                  onChange={() => updateField("selectedRole", "farmer")}
                  className="h-4 w-4 accent-emerald-700"
                />
              </div>
              <span className="mt-1 text-sm font-semibold">Farmer</span>
              <span className="text-xs text-slate-500">List surplus crops</span>
            </label>

            <label
              htmlFor="account-role-buyer"
              className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-4 transition-colors focus-within:ring-2 focus-within:ring-emerald-700 ${
                values.selectedRole === "buyer"
                  ? "border-emerald-700 bg-emerald-50/70 text-emerald-950"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <Building2
                  className={`h-5 w-5 ${
                    values.selectedRole === "buyer"
                      ? "text-emerald-700"
                      : "text-slate-500"
                  }`}
                  aria-hidden="true"
                />
                <input
                  id="account-role-buyer"
                  name="account_role"
                  type="radio"
                  value="buyer"
                  checked={values.selectedRole === "buyer"}
                  onChange={() => updateField("selectedRole", "buyer")}
                  className="h-4 w-4 accent-emerald-700"
                />
              </div>
              <span className="mt-1 text-sm font-semibold">Buyer</span>
              <span className="text-xs text-slate-500">
                Source local produce
              </span>
            </label>
          </div>
        </fieldset>
      )}

      {/* Dynamic Farmer-Specific Section */}
      {activeRole === "farmer" ? (
        <div className="space-y-4 rounded-2xl border border-emerald-200/80 bg-emerald-50/35 p-4 sm:p-5">
          <div className="border-b border-emerald-200/60 pb-2">
            <h2 className="text-xs font-bold tracking-wider text-emerald-800 uppercase">
              Farmer Details
            </h2>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="field-farm-name"
              className="text-sm font-medium text-slate-800"
            >
              Farm name (optional)
            </label>
            <input
              id="field-farm-name"
              name="organization_name"
              type="text"
              maxLength={160}
              autoComplete="organization"
              value={values.organizationName}
              onChange={(e) => updateField("organizationName", e.target.value)}
              placeholder="e.g., Sahyadri Organic Farms"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="field-farm-location"
                className="text-sm font-medium text-slate-800"
              >
                Farm location / pickup landmark <span aria-hidden="true">*</span>
              </label>
              {values.cityVillage.trim() ? (
                <button
                  type="button"
                  onClick={() =>
                    updateField(
                      "farmLocation",
                      composeStructuredLocation(
                        values.cityVillage,
                        values.district,
                        values.state,
                      ),
                    )
                  }
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  Copy from City/District
                </button>
              ) : null}
            </div>
            <input
              id="field-farm-location"
              name="farm_location"
              type="text"
              required
              minLength={2}
              maxLength={200}
              value={values.farmLocation}
              onChange={(e) => updateField("farmLocation", e.target.value)}
              placeholder="e.g., Pimpalgaon Road, Nashik"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>

          <CropTagPicker
            id="field-main-crops"
            label="Main crops grown"
            required
            helperText="Select one or more crops or enter custom crops below."
            selectedCrops={values.mainCrops}
            onChange={(next) => updateField("mainCrops", next)}
            placeholder="Add custom crop grown (e.g., Nashik Red Onion)"
          />

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="field-typical-avail-qty"
              className="text-sm font-medium text-slate-800"
            >
              Typical available quantity in kg (optional)
            </label>
            <input
              id="field-typical-avail-qty"
              name="typical_available_quantity"
              type="number"
              min={0.01}
              step="any"
              value={values.typicalAvailableQty}
              onChange={(e) => updateField("typicalAvailableQty", e.target.value)}
              placeholder="e.g., 250"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>
        </div>
      ) : null}

      {/* Dynamic Buyer-Specific Section */}
      {activeRole === "buyer" ? (
        <div className="space-y-4 rounded-2xl border border-amber-200/80 bg-amber-50/35 p-4 sm:p-5">
          <div className="border-b border-amber-200/60 pb-2">
            <h2 className="text-xs font-bold tracking-wider text-amber-900 uppercase">
              Buyer Business Details
            </h2>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="field-business-name"
              className="text-sm font-medium text-slate-800"
            >
              Business / organization name <span aria-hidden="true">*</span>
            </label>
            <input
              id="field-business-name"
              name="organization_name"
              type="text"
              required
              minLength={2}
              maxLength={160}
              autoComplete="organization"
              value={values.organizationName}
              onChange={(e) => updateField("organizationName", e.target.value)}
              placeholder="e.g., Deccan Fresh Kitchens"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="field-buyer-type"
              className="text-sm font-medium text-slate-800"
            >
              Buyer type <span aria-hidden="true">*</span>
            </label>
            <select
              id="field-buyer-type"
              name="buyer_type"
              required
              value={values.buyerType}
              onChange={(e) =>
                updateField("buyerType", e.target.value as BuyerType)
              }
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
            >
              {BUYER_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <CropTagPicker
            id="field-preferred-crops"
            label="Preferred crops (optional)"
            helperText="Helps our matching engine rank relevant local surplus produce."
            selectedCrops={values.preferredCrops}
            onChange={(next) => updateField("preferredCrops", next)}
            placeholder="Add preferred crop (e.g., Baby Spinach)"
          />

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="field-typical-order-qty"
              className="text-sm font-medium text-slate-800"
            >
              Typical order quantity in kg (optional)
            </label>
            <input
              id="field-typical-order-qty"
              name="typical_order_quantity"
              type="number"
              min={0.01}
              step="any"
              value={values.typicalOrderQty}
              onChange={(e) => updateField("typicalOrderQty", e.target.value)}
              placeholder="e.g., 100"
              className="fr-input w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
