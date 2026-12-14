import type { BuyerType } from "@/types/api";

export const INDIAN_STATES_AND_UTS: string[] = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
];

export const COMMON_PRODUCE_CROPS: string[] = [
  "Tomatoes",
  "Onions",
  "Potatoes",
  "Capsicum",
  "Green Chillies",
  "Okra (Bhindi)",
  "Cauliflower",
  "Cabbage",
  "Brinjal",
  "Leafy Greens",
  "Mangoes",
  "Bananas",
  "Grapes",
  "Oranges",
  "Pomegranates",
];

export const BUYER_TYPE_OPTIONS: Array<{ value: BuyerType; label: string }> = [
  { value: "restaurant", label: "Restaurant" },
  { value: "retailer", label: "Retailer" },
  { value: "wholesaler", label: "Wholesaler" },
  { value: "food_processor", label: "Food Processor" },
  { value: "other", label: "Other" },
];

/**
 * Normalizes a stored phone string (e.g. "+919876543210", "+91 98765 43210", "09876543210")
 * into a 10-digit string for the +91 mobile input when possible.
 */
export function extractIndianMobileDigits(raw: string | null | undefined): string {
  if (!raw) return "";
  const digitsOnly = raw.replace(/\D/g, "");
  if (digitsOnly.length === 12 && digitsOnly.startsWith("91")) {
    return digitsOnly.slice(2);
  }
  if (digitsOnly.length === 11 && digitsOnly.startsWith("0")) {
    return digitsOnly.slice(1);
  }
  return digitsOnly.slice(0, 10);
}

/**
 * Validates a 10-digit Indian mobile number (must start with 6, 7, 8, or 9).
 */
export function isValidIndianMobileDigits(digits: string): boolean {
  return /^[6-9]\d{9}$/.test(digits);
}

export function validateAndFormatIndianPhone(rawInput: string): {
  valid: boolean;
  formatted: string;
  digits: string;
  error: string | null;
} {
  const digits = extractIndianMobileDigits(rawInput);
  if (digits.length === 0) {
    return {
      valid: false,
      formatted: "",
      digits: "",
      error: "Mobile number is required.",
    };
  }
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return {
      valid: false,
      formatted: "",
      digits,
      error:
        "Enter a valid 10-digit Indian mobile number starting with 6–9 (e.g., 9876543210).",
    };
  }
  return {
    valid: true,
    formatted: `+91${digits}`,
    digits,
    error: null,
  };
}

/**
 * Builds the canonical `location` string used by backend search and matching
 * from structured Indian administrative fields.
 */
export function composeStructuredLocation(
  cityVillage: string,
  district: string,
  state: string,
): string {
  return [cityVillage.trim(), district.trim(), state.trim()]
    .filter((part) => part.length > 0)
    .join(", ");
}

export function normalizeCropList(crops: unknown): string[] {
  if (!Array.isArray(crops)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of crops) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}
