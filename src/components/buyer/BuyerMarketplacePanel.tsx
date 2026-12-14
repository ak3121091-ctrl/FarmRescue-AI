"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  MapPin,
  Package,
  Search,
  ShoppingBasket,
  SlidersHorizontal,
} from "lucide-react";
import { EmptyState, ErrorAlert, LoadingState } from "@/components/ui/FeedbackBanner";
import { UrgencyBadge } from "@/components/ui/StatusBadge";
import { getReadableApiError } from "@/lib/api/client";
import { listingsApi } from "@/lib/api/endpoints";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  getDaysUntilExpiry,
  isUnauthorizedApiError,
} from "@/lib/format";
import type { Listing } from "@/types/api";

interface BuyerMarketplacePanelProps {
  initialListings: Listing[];
  onSelectListing: (listing: Listing) => void;
  onSessionExpired?: () => void;
}

type SortOption = "newest" | "expiring_soon" | "price_low" | "quantity_high";

export function BuyerMarketplacePanel({
  initialListings,
  onSelectListing,
  onSessionExpired,
}: BuyerMarketplacePanelProps) {
  const [serverFiltered, setServerFiltered] = useState<Listing[] | null>(null);
  const [cropSearch, setCropSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [minQty, setMinQty] = useState("");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>("expiring_soon");

  const [isSearching, setIsSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const displayedSource = serverFiltered ?? initialListings;

  const fetchFiltered = async (reset = false) => {
    setErrorMsg(null);
    setIsSearching(true);
    try {
      const res = await listingsApi.list({
        status: "available",
        crop_name: reset ? undefined : cropSearch.trim() || undefined,
        location: reset ? undefined : locationFilter.trim() || undefined,
        max_price:
          !reset && maxPrice.trim() && !Number.isNaN(Number(maxPrice))
            ? Number(maxPrice)
            : undefined,
        min_quantity:
          !reset &&
          minQty.trim() &&
          !Number.isNaN(Number(minQty)) &&
          Number(minQty) > 0
            ? Number(minQty)
            : undefined,
        limit: 100,
      });
      setServerFiltered(reset ? null : res.items);
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setErrorMsg(getReadableApiError(err));
    } finally {
      setIsSearching(false);
    }
  };

  const handleFilterSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void fetchFiltered(false);
  };

  const handleReset = () => {
    setCropSearch("");
    setLocationFilter("");
    setMaxPrice("");
    setMinQty("");
    setUrgentOnly(false);
    setServerFiltered(null);
    setErrorMsg(null);
  };

  const sortedListings = useMemo(() => {
    const filtered = urgentOnly
      ? displayedSource.filter((item) => {
          const days = getDaysUntilExpiry(item.expiry_date);
          return days !== null && days >= 0 && days <= 3;
        })
      : displayedSource;

    const copy = [...filtered];
    copy.sort((a, b) => {
      if (sortBy === "expiring_soon") {
        const da = getDaysUntilExpiry(a.expiry_date) ?? 9999;
        const db = getDaysUntilExpiry(b.expiry_date) ?? 9999;
        return da - db;
      }
      if (sortBy === "price_low") {
        return a.price_per_unit - b.price_per_unit;
      }
      if (sortBy === "quantity_high") {
        return b.quantity - a.quantity;
      }
      return (b.created_at ?? "").localeCompare(a.created_at ?? "");
    });
    return copy;
  }, [displayedSource, sortBy, urgentOnly]);

  const hasAnyFilter =
    serverFiltered !== null ||
    Boolean(cropSearch.trim()) ||
    Boolean(locationFilter.trim()) ||
    Boolean(maxPrice.trim()) ||
    Boolean(minQty.trim()) ||
    urgentOnly;

  return (
    <div className="space-y-5">
      <search className="rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm">
        <form onSubmit={handleFilterSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={cropSearch}
                onChange={(e) => setCropSearch(e.target.value)}
                placeholder="Search crop (e.g., Tomatoes, Apples)…"
                aria-label="Search crop name"
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white py-2 pr-3.5 pl-10 text-sm text-slate-900"
              />
            </div>

            <input
              type="text"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              placeholder="Location (e.g., Nashik, Pune)"
              aria-label="Filter by location"
              className="min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
            />

            <input
              type="number"
              step="0.01"
              min={0}
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              placeholder="Max ₹/unit"
              aria-label="Maximum price per unit"
              className="min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
            />

            <input
              type="number"
              step="any"
              min={0.01}
              value={minQty}
              onChange={(e) => setMinQty(e.target.value)}
              placeholder="Min quantity"
              aria-label="Minimum quantity"
              className="min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal
                  className="h-4 w-4 text-emerald-700"
                  aria-hidden="true"
                />
                <label
                  htmlFor="marketplace-sort"
                  className="text-xs font-semibold text-slate-600"
                >
                  Sort:
                </label>
                <select
                  id="marketplace-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="expiring_soon">Urgency (soonest expiry)</option>
                  <option value="newest">Newest listings</option>
                  <option value="price_low">Lowest price / unit</option>
                  <option value="quantity_high">Largest quantity</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setUrgentOnly((prev) => !prev)}
                aria-pressed={urgentOnly}
                className={`min-h-9 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  urgentOnly
                    ? "border-amber-600 bg-amber-600 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                Urgent only (&lt;=3d)
              </button>

              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {sortedListings.length}{" "}
                {sortedListings.length === 1 ? "lot" : "lots"} shown
              </span>
            </div>

            <div className="flex items-center gap-2">
              {hasAnyFilter ? (
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={isSearching}
                  className="min-h-10 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Reset
                </button>
              ) : null}
              <button
                type="submit"
                disabled={isSearching}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Apply filters</span>
              </button>
            </div>
          </div>
        </form>
      </search>

      {errorMsg ? (
        <ErrorAlert message={errorMsg} onRetry={() => void fetchFiltered(false)} />
      ) : null}

      {isSearching ? (
        <LoadingState label="Searching live surplus listings…" />
      ) : sortedListings.length === 0 ? (
        <EmptyState
          title="No available surplus listings found"
          description="No active crop listings match your current filters right now. Reset filters or check Smart Matching."
          icon={<ShoppingBasket className="h-6 w-6" aria-hidden="true" />}
          action={
            hasAnyFilter ? (
              <button
                type="button"
                onClick={handleReset}
                className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Reset all filters
              </button>
            ) : null
          }
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {sortedListings.map((item) => (
            <article
              key={item.id}
              className="flex flex-col justify-between rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <UrgencyBadge expiryDate={item.expiry_date} />
                  <span className="text-base font-extrabold text-emerald-800 tabular-nums">
                    {item.price_per_unit === 0
                      ? "Free Rescue"
                      : formatCurrency(item.price_per_unit)}
                    {item.price_per_unit > 0 ? (
                      <span className="text-xs font-medium text-slate-500">
                        /{item.unit}
                      </span>
                    ) : null}
                  </span>
                </div>

                <h3 className="mt-3 text-lg font-bold text-slate-900">
                  {item.crop_name}
                </h3>

                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    {item.location}
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-800 tabular-nums">
                    <Package className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    {formatNumber(item.quantity)} {item.unit}
                  </span>
                </div>

                <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-slate-600">
                  {item.description ||
                    "Fresh farm-direct surplus lot available for pickup."}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
                <span className="text-[11px] text-slate-500">
                  Harvested {formatDate(item.harvest_date)}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectListing(item)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <ShoppingBasket className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Inspect &amp; Order</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
