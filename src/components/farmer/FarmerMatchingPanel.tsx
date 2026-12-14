"use client";

import { useEffect, useState } from "react";
import { Loader2, MapPin, Package, Scale, Sparkles } from "lucide-react";
import { MatchScoreCard } from "@/components/dashboard/MatchScoreCard";
import {
  EmptyState,
  ErrorAlert,
  LoadingState,
} from "@/components/ui/FeedbackBanner";
import { ListingStatusBadge, UrgencyBadge } from "@/components/ui/StatusBadge";
import { getReadableApiError } from "@/lib/api/client";
import { matchingApi } from "@/lib/api/endpoints";
import {
  formatCurrency,
  formatNumber,
  isUnauthorizedApiError,
} from "@/lib/format";
import type { Listing, MatchingResponse } from "@/types/api";

interface FarmerMatchingPanelProps {
  listings: Listing[];
  initialListingId?: string | null;
  onSessionExpired?: () => void;
}

interface MatchFetchState {
  listingId: string | null;
  result: MatchingResponse | null;
  error: string | null;
}

export function FarmerMatchingPanel({
  listings,
  initialListingId = null,
  onSessionExpired,
}: FarmerMatchingPanelProps) {
  const fallbackId =
    listings.find((l) => l.status === "available")?.id ?? listings[0]?.id ?? "";

  const [manualListingId, setManualListingId] = useState<string | null>(null);
  const selectedListingId = manualListingId ?? initialListingId ?? fallbackId;
  const selectedListing =
    listings.find((l) => l.id === selectedListingId) ?? null;

  const [matchState, setMatchState] = useState<MatchFetchState>({
    listingId: null,
    result: null,
    error: null,
  });
  const [isManualLoading, setIsManualLoading] = useState(false);

  const isLoading =
    isManualLoading ||
    (Boolean(selectedListingId) && matchState.listingId !== selectedListingId);
  const result =
    matchState.listingId === selectedListingId ? matchState.result : null;
  const errorMsg =
    matchState.listingId === selectedListingId ? matchState.error : null;

  const runMatch = async (listingId: string) => {
    if (!listingId) return;
    setIsManualLoading(true);
    try {
      const response = await matchingApi.recommend({
        mode: "buyers_for_listing",
        listing_id: listingId,
        limit: 15,
      });
      setMatchState({ listingId, result: response, error: null });
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setMatchState({
        listingId,
        result: null,
        error: getReadableApiError(err),
      });
    } finally {
      setIsManualLoading(false);
    }
  };

  useEffect(() => {
    if (!selectedListingId) {
      return;
    }
    let cancelled = false;

    void (async () => {
      try {
        const response = await matchingApi.recommend({
          mode: "buyers_for_listing",
          listing_id: selectedListingId,
          limit: 15,
        });
        if (cancelled) return;
        setMatchState({
          listingId: selectedListingId,
          result: response,
          error: null,
        });
      } catch (err) {
        if (cancelled) return;
        if (isUnauthorizedApiError(err)) onSessionExpired?.();
        setMatchState({
          listingId: selectedListingId,
          result: null,
          error: getReadableApiError(err),
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [onSessionExpired, selectedListingId]);

  if (listings.length === 0) {
    return (
      <EmptyState
        title="No listings available to match"
        description="Create at least one crop listing first, then run buyer matching to discover nearby commercial buyers."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-emerald-950/10 bg-white p-4 shadow-sm">
        <div className="min-w-0 w-full sm:min-w-[260px] sm:flex-1">
          <label
            htmlFor="match-listing-select"
            className="block text-xs font-semibold uppercase tracking-wide text-slate-500"
          >
            Select listing to match with registered buyers
          </label>
          <select
            id="match-listing-select"
            value={selectedListingId}
            onChange={(e) => setManualListingId(e.target.value)}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900"
          >
            {listings.map((item) => (
              <option key={item.id} value={item.id}>
                {item.crop_name} — {formatNumber(item.quantity)} {item.unit} ({item.status})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          disabled={isLoading || !selectedListingId}
          onClick={() => void runMatch(selectedListingId)}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
        >
          {isLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Scoring buyers…</span>
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Recalculate matches</span>
            </>
          )}
        </button>
      </div>

      {selectedListing ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-slate-900">
              {selectedListing.crop_name}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Package className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              {formatNumber(selectedListing.quantity)} {selectedListing.unit}
            </span>
            <span className="font-semibold text-emerald-800 tabular-nums">
              {formatCurrency(selectedListing.price_per_unit)}/{selectedListing.unit}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              {selectedListing.location}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <UrgencyBadge expiryDate={selectedListing.expiry_date} />
            <ListingStatusBadge status={selectedListing.status} />
          </div>
        </div>
      ) : null}

      {errorMsg ? (
        <ErrorAlert
          message={errorMsg}
          onRetry={() => void runMatch(selectedListingId)}
        />
      ) : null}

      {isLoading ? (
        <LoadingState label="Scoring registered commercial buyers…" />
      ) : result ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Scale className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Engine: {result.engine_type.replaceAll("_", " ")} (Location 35% • Quantity 30% • Freshness 20% • Price 15%)
            </span>
            <span className="font-semibold tabular-nums">
              {result.recommendations.length} ranked of {result.total_candidates_evaluated} buyers
            </span>
          </div>

          {result.recommendations.length === 0 ? (
            <EmptyState
              title="No buyer profiles found yet"
              description="No buyer accounts are registered in Supabase profiles yet. Once buyers sign up, ranked matches appear here."
            />
          ) : (
            <div className="grid gap-4">
              {result.recommendations.map((rec, idx) => (
                <MatchScoreCard
                  key={rec.target_id}
                  recommendation={rec}
                  rank={idx + 1}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
