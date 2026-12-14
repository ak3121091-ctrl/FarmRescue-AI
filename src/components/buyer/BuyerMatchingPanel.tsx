"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Loader2, Scale, ShoppingBasket, Sparkles } from "lucide-react";
import { MatchScoreCard } from "@/components/dashboard/MatchScoreCard";
import {
  EmptyState,
  ErrorAlert,
  LoadingState,
} from "@/components/ui/FeedbackBanner";
import { getReadableApiError } from "@/lib/api/client";
import { listingsApi, matchingApi } from "@/lib/api/endpoints";
import { isUnauthorizedApiError } from "@/lib/format";
import type { Listing, MatchingResponse, Profile } from "@/types/api";

interface BuyerMatchingPanelProps {
  buyerId: string;
  profile: Profile | null;
  listingsById: Record<string, Listing>;
  onSelectListing: (listing: Listing) => void;
  onSessionExpired?: () => void;
}

export function BuyerMatchingPanel({
  buyerId,
  profile,
  listingsById,
  onSelectListing,
  onSessionExpired,
}: BuyerMatchingPanelProps) {
  const [matchMode, setMatchMode] = useState<"profile" | "custom">(
    profile ? "profile" : "custom",
  );
  const [location, setLocation] = useState(profile?.location ?? "");
  const [desiredQty, setDesiredQty] = useState(
    profile?.typical_order_quantity ? String(profile.typical_order_quantity) : "",
  );
  const [desiredUnit, setDesiredUnit] = useState(profile?.preferred_unit ?? "kg");
  const [maxPrice, setMaxPrice] = useState(
    profile?.max_price_per_unit !== null &&
      profile?.max_price_per_unit !== undefined
      ? String(profile.max_price_per_unit)
      : "",
  );
  const [minFreshness, setMinFreshness] = useState("");
  const [cropFilter, setCropFilter] = useState("");
  const [preferredCrops, setPreferredCrops] = useState(
    (profile?.preferred_crops ?? []).join(", "),
  );

  const [result, setResult] = useState<MatchingResponse | null>(null);
  const [isMatching, setIsMatching] = useState(true);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Auto-run initial recommendations when opening Smart Matching
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const response = profile
          ? await matchingApi.recommend({
              mode: "listings_for_buyer",
              buyer_id: buyerId,
              limit: 15,
            })
          : await matchingApi.recommend({
              mode: "listings_for_buyer",
              buyer_preferences: {
                desired_unit: "kg",
              },
              limit: 15,
            });
        if (cancelled) return;
        setResult(response);
        setErrorMsg(null);
      } catch (err) {
        if (cancelled) return;
        if (isUnauthorizedApiError(err)) onSessionExpired?.();
        setErrorMsg(getReadableApiError(err));
      } finally {
        if (!cancelled) {
          setIsMatching(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [buyerId, onSessionExpired, profile]);

  const executeMatch = async () => {
    if (isMatching) return;
    setErrorMsg(null);
    setIsMatching(true);

    try {
      if (matchMode === "profile") {
        const response = await matchingApi.recommend({
          mode: "listings_for_buyer",
          buyer_id: buyerId,
          crop_filter: cropFilter.trim() || null,
          limit: 15,
        });
        setResult(response);
      } else {
        const parsedQty = desiredQty.trim() ? Number(desiredQty) : null;
        const parsedMaxPrice = maxPrice.trim() ? Number(maxPrice) : null;
        const parsedFreshness = minFreshness.trim() ? Number(minFreshness) : null;
        const cropsList = preferredCrops
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);

        const response = await matchingApi.recommend({
          mode: "listings_for_buyer",
          crop_filter: cropFilter.trim() || null,
          buyer_preferences: {
            location: location.trim() || null,
            desired_quantity:
              parsedQty !== null && !Number.isNaN(parsedQty) && parsedQty > 0
                ? parsedQty
                : null,
            desired_unit: desiredUnit.trim() || null,
            max_price_per_unit:
              parsedMaxPrice !== null &&
              !Number.isNaN(parsedMaxPrice) &&
              parsedMaxPrice >= 0
                ? parsedMaxPrice
                : null,
            min_freshness_days:
              parsedFreshness !== null &&
              !Number.isNaN(parsedFreshness) &&
              parsedFreshness >= 0
                ? Math.floor(parsedFreshness)
                : null,
            preferred_crops: cropsList,
          },
          limit: 15,
        });
        setResult(response);
      }
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setErrorMsg(getReadableApiError(err));
    } finally {
      setIsMatching(false);
    }
  };

  const handleRunMatching = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void executeMatch();
  };

  const handleInspectMatch = async (listingId: string) => {
    const cached = listingsById[listingId];
    if (cached) {
      onSelectListing(cached);
      return;
    }
    setOpeningId(listingId);
    setErrorMsg(null);
    try {
      const fetched = await listingsApi.get(listingId);
      onSelectListing(fetched);
    } catch (err) {
      setErrorMsg(getReadableApiError(err));
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleRunMatching}
        className="space-y-4 rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Transparent Produce Rescue Matcher
            </h2>
            <p className="text-xs text-slate-500">
              Scores available lots on Location (35%), Quantity (30%), Freshness (20%), Price (15%).
            </p>
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMatchMode("profile")}
              className={`rounded-lg px-3 py-1.5 transition-colors ${
                matchMode === "profile"
                  ? "bg-emerald-700 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Use my profile
            </button>
            <button
              type="button"
              onClick={() => setMatchMode("custom")}
              className={`rounded-lg px-3 py-1.5 transition-colors ${
                matchMode === "custom"
                  ? "bg-emerald-700 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Custom criteria
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="match-crop-filter" className="text-xs font-semibold text-slate-700">
              Optional crop filter
            </label>
            <input
              id="match-crop-filter"
              type="text"
              value={cropFilter}
              onChange={(e) => setCropFilter(e.target.value)}
              placeholder="e.g., Tomatoes"
              className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>

          {matchMode === "custom" ? (
            <>
              <div className="flex flex-col gap-1">
                <label htmlFor="match-location" className="text-xs font-semibold text-slate-700">
                  Target location
                </label>
                <input
                  id="match-location"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Pune, Maharashtra"
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor="match-qty" className="text-xs font-semibold text-slate-700">
                    Desired qty
                  </label>
                  <input
                    id="match-qty"
                    type="number"
                    step="any"
                    min={0.01}
                    value={desiredQty}
                    onChange={(e) => setDesiredQty(e.target.value)}
                    placeholder="50"
                    className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="match-unit" className="text-xs font-semibold text-slate-700">
                    Unit
                  </label>
                  <input
                    id="match-unit"
                    type="text"
                    value={desiredUnit}
                    onChange={(e) => setDesiredUnit(e.target.value)}
                    placeholder="kg"
                    className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="match-max-price" className="text-xs font-semibold text-slate-700">
                  Max price / unit (₹)
                </label>
                <input
                  id="match-max-price"
                  type="number"
                  step="0.01"
                  min={0}
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  placeholder="45.00"
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="match-freshness" className="text-xs font-semibold text-slate-700">
                  Min freshness days
                </label>
                <input
                  id="match-freshness"
                  type="number"
                  min={0}
                  value={minFreshness}
                  onChange={(e) => setMinFreshness(e.target.value)}
                  placeholder="2"
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="match-crops" className="text-xs font-semibold text-slate-700">
                  Preferred crops
                </label>
                <input
                  id="match-crops"
                  type="text"
                  value={preferredCrops}
                  onChange={(e) => setPreferredCrops(e.target.value)}
                  placeholder="Tomatoes, Strawberries"
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 sm:col-span-2">
              <strong className="text-slate-800">Saved profile criteria:</strong>{" "}
              Location: {profile?.location || "Not set"} &bull; Typical qty:{" "}
              {profile?.typical_order_quantity ?? "Any"} {profile?.preferred_unit ?? ""}{" "}
              &bull; Max price:{" "}
              {profile?.max_price_per_unit !== null &&
              profile?.max_price_per_unit !== undefined
                ? `$${profile.max_price_per_unit}`
                : "No ceiling"}
              {profile?.preferred_crops?.length
                ? ` • Crops: ${profile.preferred_crops.join(", ")}`
                : ""}
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isMatching}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {isMatching ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Calculating matches…</span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Find best matches</span>
              </>
            )}
          </button>
        </div>
      </form>

      {errorMsg ? (
        <ErrorAlert message={errorMsg} onRetry={() => void executeMatch()} />
      ) : null}

      {isMatching ? (
        <LoadingState label="Ranking available surplus lots…" />
      ) : result ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Scale className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Engine: {result.engine_type.replaceAll("_", " ")}
            </span>
            <span className="font-semibold tabular-nums">
              {result.recommendations.length} ranked from{" "}
              {result.total_candidates_evaluated} available lots
            </span>
          </div>

          {result.recommendations.length === 0 ? (
            <EmptyState
              title="No matching surplus listings right now"
              description="No non-expired available listings matched your crop filter. Try broadening your filter or switching to Custom criteria."
            />
          ) : (
            <div className="grid gap-4">
              {result.recommendations.map((rec, idx) => (
                <MatchScoreCard
                  key={rec.target_id}
                  recommendation={rec}
                  rank={idx + 1}
                  action={
                    <button
                      type="button"
                      disabled={openingId === rec.target_id}
                      onClick={() => void handleInspectMatch(rec.target_id)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                    >
                      {openingId === rec.target_id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShoppingBasket className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Inspect &amp; Order</span>
                    </button>
                  }
                />
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
