"use client";

import { useState, type FormEvent } from "react";
import { Compass, Loader2, Sparkles } from "lucide-react";
import { ErrorAlert } from "@/components/ui/FeedbackBanner";
import { aiApi, listingsApi } from "@/lib/api/endpoints";
import { getReadableApiError } from "@/lib/api/client";
import {
  addDaysIsoDate,
  diffDaysIso,
  formatCurrency,
  isUnauthorizedApiError,
  todayIsoDate,
} from "@/lib/format";
import type {
  DescriptionTone,
  Listing,
  ListingStatus,
} from "@/types/api";

interface ListingFormProps {
  farmerId: string;
  defaultLocation?: string;
  defaultLatitude?: number | null;
  defaultLongitude?: number | null;
  initialListing?: Listing | null;
  onSuccess: (listing: Listing) => void;
  onSessionExpired?: () => void;
  onCancel?: () => void;
}

const COMMON_UNITS = ["kg", "lb", "ton", "crate", "box", "bag", "liter", "unit"];

export function ListingForm({
  farmerId,
  defaultLocation = "",
  defaultLatitude = null,
  defaultLongitude = null,
  initialListing = null,
  onSuccess,
  onSessionExpired,
  onCancel,
}: ListingFormProps) {
  const isEdit = Boolean(initialListing);
  const initialHarvest = initialListing?.harvest_date ?? todayIsoDate();
  const initialExpiry =
    initialListing?.expiry_date ?? addDaysIsoDate(initialHarvest, 4);

  const [cropName, setCropName] = useState(initialListing?.crop_name ?? "");
  const [quantity, setQuantity] = useState(
    initialListing ? String(initialListing.quantity) : "",
  );
  const [unit, setUnit] = useState(initialListing?.unit ?? "kg");
  const [pricePerUnit, setPricePerUnit] = useState(
    initialListing ? String(initialListing.price_per_unit) : "",
  );
  const [location, setLocation] = useState(
    initialListing?.location ?? defaultLocation,
  );
  const [latitude, setLatitude] = useState(
    initialListing?.latitude !== null && initialListing?.latitude !== undefined
      ? String(initialListing.latitude)
      : defaultLatitude !== null && defaultLatitude !== undefined
        ? String(defaultLatitude)
        : "",
  );
  const [longitude, setLongitude] = useState(
    initialListing?.longitude !== null && initialListing?.longitude !== undefined
      ? String(initialListing.longitude)
      : defaultLongitude !== null && defaultLongitude !== undefined
        ? String(defaultLongitude)
        : "",
  );
  const [harvestDate, setHarvestDate] = useState(initialHarvest);
  const [freshnessMode, setFreshnessMode] = useState<"expiry" | "window">("expiry");
  const [expiryDate, setExpiryDate] = useState(initialExpiry);
  const [freshnessWindowDays, setFreshnessWindowDays] = useState(
    String(
      initialListing?.freshness_window_days ??
        Math.max(0, diffDaysIso(initialHarvest, initialExpiry) ?? 4),
    ),
  );
  const [status, setStatus] = useState<ListingStatus>(
    initialListing?.status ?? "available",
  );
  const [description, setDescription] = useState(
    initialListing?.description ?? "",
  );

  // AI description helper state
  const [tone, setTone] = useState<DescriptionTone>("professional");
  const [qualityNotes, setQualityNotes] = useState("");
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parsedQtyPreview = Number(quantity);
  const parsedPricePreview = Number(pricePerUnit);
  const hasValidPreview =
    quantity.trim() !== "" &&
    pricePerUnit.trim() !== "" &&
    !Number.isNaN(parsedQtyPreview) &&
    parsedQtyPreview > 0 &&
    !Number.isNaN(parsedPricePreview) &&
    parsedPricePreview >= 0;
  const estimatedLotValue = hasValidPreview
    ? parsedQtyPreview * parsedPricePreview
    : null;

  const handleToggleFreshnessMode = () => {
    if (freshnessMode === "expiry") {
      const days = diffDaysIso(harvestDate, expiryDate);
      if (days !== null && days >= 0) {
        setFreshnessWindowDays(String(days));
      }
      setFreshnessMode("window");
    } else {
      const parsedDays = Number(freshnessWindowDays);
      if (!Number.isNaN(parsedDays) && parsedDays >= 0) {
        setExpiryDate(addDaysIsoDate(harvestDate, Math.floor(parsedDays)));
      }
      setFreshnessMode("expiry");
    }
  };

  const handleUseBrowserGps = () => {
    setGpsNotice(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsNotice("Browser geolocation is unavailable in this environment.");
      return;
    }

    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(5));
        setLongitude(pos.coords.longitude.toFixed(5));
        setGpsNotice("Coordinates populated from device location.");
        setLocatingGps(false);
      },
      (err) => {
        setGpsNotice(
          err.message || "Could not read location permission from browser.",
        );
        setLocatingGps(false);
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  };

  const handleGenerateDescription = async () => {
    setErrorMsg(null);
    setAiNotice(null);

    const parsedQty = Number(quantity);
    const parsedPrice = Number(pricePerUnit);
    if (
      !cropName.trim() ||
      !location.trim() ||
      !parsedQty ||
      parsedQty <= 0 ||
      Number.isNaN(parsedPrice) ||
      parsedPrice < 0
    ) {
      setErrorMsg(
        "Fill in crop name, positive quantity, price per unit, and location before generating an AI description.",
      );
      return;
    }

    setGeneratingAi(true);
    try {
      const res = await aiApi.generateDescription({
        crop_name: cropName.trim(),
        quantity: parsedQty,
        unit: unit.trim() || "kg",
        price_per_unit: parsedPrice,
        location: location.trim(),
        harvest_date: harvestDate,
        ...(freshnessMode === "expiry"
          ? { expiry_date: expiryDate }
          : { freshness_window_days: Number(freshnessWindowDays) || 0 }),
        quality_notes: qualityNotes.trim() || null,
        tone,
      });

      setDescription(res.description);
      setAiNotice(
        res.used_ai
          ? `Drafted with ${res.model ?? "Gemini"} (${res.provider}).`
          : res.note ?? "Drafted using structured fallback template.",
      );
    } catch (err) {
      setErrorMsg(getReadableApiError(err));
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    const form = event.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const parsedQty = Number(quantity);
    if (!cropName.trim()) {
      setErrorMsg("Crop name is required.");
      return;
    }
    if (Number.isNaN(parsedQty) || parsedQty <= 0) {
      setErrorMsg("Quantity must be greater than 0.");
      return;
    }
    const parsedPrice = Number(pricePerUnit);
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      setErrorMsg("Price per unit must be 0 or greater.");
      return;
    }
    if (!unit.trim() || !location.trim()) {
      setErrorMsg("Unit and location are required.");
      return;
    }

    const latTrim = latitude.trim();
    const lonTrim = longitude.trim();
    if ((latTrim && !lonTrim) || (!latTrim && lonTrim)) {
      setErrorMsg("Provide both latitude and longitude together, or leave both empty.");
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

    const parsedWindow = Number(freshnessWindowDays);
    if (freshnessMode === "expiry") {
      const delta = diffDaysIso(harvestDate, expiryDate);
      if (delta === null || delta < 0) {
        setErrorMsg("Expiry date cannot be earlier than harvest date.");
        return;
      }
    } else if (Number.isNaN(parsedWindow) || parsedWindow < 0 || parsedWindow > 365) {
      setErrorMsg("Freshness window must be between 0 and 365 days.");
      return;
    }

    setSubmitting(true);
    try {
      const saved =
        isEdit && initialListing
          ? await listingsApi.update(initialListing.id, {
              expected_updated_at: initialListing.updated_at,
              crop_name: cropName.trim(),
              ...(parsedQty !== initialListing.quantity ? { quantity: parsedQty } : {}),
              unit: unit.trim().toLowerCase(),
              price_per_unit: parsedPrice,
              location: location.trim(),
              latitude: parsedLat,
              longitude: parsedLon,
              harvest_date: harvestDate,
              ...(freshnessMode === "expiry"
                ? { expiry_date: expiryDate }
                : { freshness_window_days: parsedWindow }),
              description: description.trim(),
              status,
            })
          : await listingsApi.create({
              farmer_id: farmerId,
              crop_name: cropName.trim(),
              quantity: parsedQty,
              unit: unit.trim().toLowerCase(),
              price_per_unit: parsedPrice,
              location: location.trim(),
              latitude: parsedLat,
              longitude: parsedLon,
              harvest_date: harvestDate,
              ...(freshnessMode === "expiry"
                ? { expiry_date: expiryDate }
                : { freshness_window_days: parsedWindow }),
              description: description.trim(),
              status,
            });

      onSuccess(saved);
    } catch (err) {
      if (isUnauthorizedApiError(err)) {
        onSessionExpired?.();
      }
      setErrorMsg(getReadableApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {errorMsg ? <ErrorAlert message={errorMsg} /> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor="listing-crop" className="text-sm font-medium text-slate-800">
            Crop name <span aria-hidden="true">*</span>
          </label>
          <input
            id="listing-crop"
            name="crop_name"
            type="text"
            required
            minLength={2}
            maxLength={120}
            value={cropName}
            onChange={(e) => setCropName(e.target.value)}
            placeholder="Heirloom Tomatoes"
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
          <p className="fr-error-msg text-xs text-rose-700">
            Enter the crop or produce name (at least 2 characters).
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="listing-qty" className="text-sm font-medium text-slate-800">
            Quantity <span aria-hidden="true">*</span>
          </label>
          <input
            id="listing-qty"
            name="quantity"
            type="number"
            required
            step="any"
            min={0.01}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            placeholder="150"
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
          <p className="fr-error-msg text-xs text-rose-700">
            Enter a positive surplus quantity.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="listing-unit" className="text-sm font-medium text-slate-800">
            Unit <span aria-hidden="true">*</span>
          </label>
          <input
            id="listing-unit"
            name="unit"
            type="text"
            list="common-crop-units"
            required
            maxLength={30}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder="kg"
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
          <p className="fr-error-msg text-xs text-rose-700">
            Enter a measurement unit (e.g., kg, lb, crate).
          </p>
          <datalist id="common-crop-units">
            {COMMON_UNITS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="listing-price" className="text-sm font-medium text-slate-800">
            Price per unit (INR ₹) <span aria-hidden="true">*</span>
          </label>
          <input
            id="listing-price"
            name="price_per_unit"
            type="number"
            required
            step="0.01"
            min={0}
            value={pricePerUnit}
            onChange={(e) => setPricePerUnit(e.target.value)}
            placeholder="1.75"
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
          <p className="fr-error-msg text-xs text-rose-700">
            Enter 0 or a positive unit price.
          </p>
          <span className="text-xs text-slate-500">
            Enter 0 for free rescue donation.
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="listing-status" className="text-sm font-medium text-slate-800">
            Listing status <span aria-hidden="true">*</span>
          </label>
          <select
            id="listing-status"
            name="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as ListingStatus)}
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          >
            <option value="available">Available (public marketplace)</option>
            <option value="draft">Draft (private)</option>
            {isEdit ? (
              <>
                <option value="reserved">Reserved</option>
                <option value="sold">Sold</option>
                <option value="expired">Expired</option>
              </>
            ) : null}
          </select>
        </div>

        {estimatedLotValue !== null ? (
          <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs sm:col-span-2">
            <span className="font-semibold text-emerald-950">
              Estimated Total Lot Value ({parsedQtyPreview} {unit || "units"})
            </span>
            <span className="text-base font-extrabold text-emerald-800 tabular-nums">
              {estimatedLotValue === 0
                ? "Free Rescue Donation"
                : formatCurrency(estimatedLotValue)}
            </span>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor="listing-location" className="text-sm font-medium text-slate-800">
            Pickup location <span aria-hidden="true">*</span>
          </label>
          <input
            id="listing-location"
            name="location"
            type="text"
            required
            maxLength={200}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Nashik, Maharashtra"
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
          <p className="fr-error-msg text-xs text-rose-700">
            Enter the farm or pickup city/address.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="listing-lat" className="text-sm font-medium text-slate-800">
            Latitude (optional)
          </label>
          <input
            id="listing-lat"
            name="latitude"
            type="number"
            step="any"
            min={-90}
            max={90}
            value={latitude}
            onChange={(e) => setLatitude(e.target.value)}
            placeholder="36.7378"
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="listing-lon" className="text-sm font-medium text-slate-800">
              Longitude (optional)
            </label>
            <button
              type="button"
              onClick={handleUseBrowserGps}
              disabled={locatingGps}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline disabled:opacity-50"
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{locatingGps ? "Locating…" : "Use current GPS"}</span>
            </button>
          </div>
          <input
            id="listing-lon"
            name="longitude"
            type="number"
            step="any"
            min={-180}
            max={180}
            value={longitude}
            onChange={(e) => setLongitude(e.target.value)}
            placeholder="-119.7871"
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
          {gpsNotice ? (
            <span className="text-[11px] text-slate-600">{gpsNotice}</span>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="listing-harvest" className="text-sm font-medium text-slate-800">
            Harvest date <span aria-hidden="true">*</span>
          </label>
          <input
            id="listing-harvest"
            name="harvest_date"
            type="date"
            required
            value={harvestDate}
            onChange={(e) => setHarvestDate(e.target.value)}
            className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={freshnessMode === "expiry" ? "listing-expiry" : "listing-window"}
              className="text-sm font-medium text-slate-800"
            >
              {freshnessMode === "expiry"
                ? "Expiry date *"
                : "Freshness window (days) *"}
            </label>
            <button
              type="button"
              onClick={handleToggleFreshnessMode}
              className="text-xs font-semibold text-emerald-700 hover:underline"
            >
              {freshnessMode === "expiry"
                ? "Enter days instead"
                : "Pick expiry date"}
            </button>
          </div>

          {freshnessMode === "expiry" ? (
            <input
              id="listing-expiry"
              name="expiry_date"
              type="date"
              required
              min={harvestDate}
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
            />
          ) : (
            <input
              id="listing-window"
              name="freshness_window_days"
              type="number"
              required
              min={0}
              max={365}
              value={freshnessWindowDays}
              onChange={(e) => setFreshnessWindowDays(e.target.value)}
              className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900"
            />
          )}
        </div>
      </div>

      {/* AI Copy Assistant Box */}
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span className="text-xs font-bold text-emerald-950">
              AI Listing Description Helper
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Description tone"
              value={tone}
              onChange={(e) => setTone(e.target.value as DescriptionTone)}
              className="min-h-9 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="professional">Professional</option>
              <option value="urgent">Urgent rescue</option>
              <option value="friendly">Friendly</option>
            </select>
            <button
              type="button"
              onClick={() => void handleGenerateDescription()}
              disabled={generatingAi}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {generatingAi ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Generating…</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Generate with AI</span>
                </>
              )}
            </button>
          </div>
        </div>

        <input
          type="text"
          maxLength={500}
          value={qualityNotes}
          onChange={(e) => setQualityNotes(e.target.value)}
          placeholder="Optional quality notes for AI (e.g., Grade A, packed in 10kg vented crates)"
          aria-label="Optional quality notes for AI description"
          className="mt-3 w-full rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400"
        />

        {aiNotice ? (
          <p className="mt-2 text-[11px] font-medium text-emerald-900">
            {aiNotice}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="listing-description" className="text-sm font-medium text-slate-800">
          Listing description
        </label>
        <textarea
          id="listing-description"
          name="description"
          rows={3}
          maxLength={4000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe freshness, packaging, and pickup window for nearby buyers…"
          className="w-full resize-y rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
        />
      </div>

      <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4">
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
        ) : null}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>{isEdit ? "Saving changes…" : "Publishing listing…"}</span>
            </>
          ) : (
            <span>{isEdit ? "Save listing changes" : "Publish crop listing"}</span>
          )}
        </button>
      </div>
    </form>
  );
}
