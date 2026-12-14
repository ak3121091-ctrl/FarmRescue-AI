"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  MapPin,
  Package,
  RefreshCw,
  Search,
  ShoppingBasket,
  Sprout,
} from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { ListingStatusBadge, UrgencyBadge } from "@/components/ui/StatusBadge";
import { getReadableApiError } from "@/lib/api/client";
import { listingsApi } from "@/lib/api/endpoints";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  getDaysUntilExpiry,
} from "@/lib/format";
import type { Listing } from "@/types/api";

export function LiveMarketplacePreview() {
  const { user, role } = useAuth();
  const [listings, setListings] = useState<Listing[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearchQuery = useDebounce(searchQuery, 200);
  const [urgencyOnly, setUrgencyOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const loadListings = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const response = await listingsApi.list(
        { status: "available", limit: 24 },
        signal,
      );
      setListings(response.items);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setErrorMsg(getReadableApiError(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    void (async () => {
      try {
        const response = await listingsApi.list(
          { status: "available", limit: 24 },
          controller.signal,
        );
        if (cancelled) return;
        setListings(response.items);
        setErrorMsg(null);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setErrorMsg(getReadableApiError(err));
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const urgentCount = useMemo(
    () =>
      listings.filter((item) => {
        const days = getDaysUntilExpiry(item.expiry_date);
        return days !== null && days >= 0 && days <= 3;
      }).length,
    [listings],
  );

  const filteredAll = useMemo(() => {
    const q = debouncedSearchQuery.trim().toLowerCase();
    return listings.filter((item) => {
      if (urgencyOnly) {
        const days = getDaysUntilExpiry(item.expiry_date);
        if (days === null || days < 0 || days > 3) return false;
      }
      if (!q) return true;
      return (
        item.crop_name.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [debouncedSearchQuery, listings, urgencyOnly]);

  const filtered = useMemo(
    () => (showAll ? filteredAll : filteredAll.slice(0, 6)),
    [filteredAll, showAll],
  );

  const getCardAction = (listing: Listing) => {
    if (user && (role === "buyer" || role === "admin")) {
      return {
        href: `/dashboard/buyer?tab=marketplace&listingId=${encodeURIComponent(listing.id)}`,
        label: "Inspect & Order",
      };
    }
    if (user && role === "farmer") {
      return {
        href: "/dashboard/farmer?tab=listings",
        label: "Open Farmer Hub",
      };
    }
    return {
      href: "/signup?role=buyer",
      label: "Order as Buyer",
    };
  };

  return (
    <section
      id="live-marketplace"
      className="scroll-mt-20 border-y border-emerald-950/10 bg-white py-14 sm:py-16"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              <span
                className="h-2 w-2 rounded-full bg-emerald-600"
                aria-hidden="true"
              />
              <span>Live Surplus Marketplace</span>
            </div>
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Fresh harvest lots ready for rescue
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              Real-time surplus produce published directly by participating
              growers, ranked by freshness urgency.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isLoading && !errorMsg ? (
              <span className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 tabular-nums">
                {listings.length} active {listings.length === 1 ? "lot" : "lots"}
                {urgentCount > 0 ? ` • ${urgentCount} urgent (<=3d)` : ""}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => void loadListings()}
              disabled={isLoading}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{isLoading ? "Loading…" : "Refresh"}</span>
            </button>
          </div>
        </div>

        {/* Filter bar */}
        <search className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-950/10 bg-[#fafaf7] p-3.5">
          <div className="relative min-w-0 w-full sm:min-w-[230px] sm:flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter live lots by crop or city (e.g., Tomatoes, Nashik, Pune)…"
              aria-label="Filter live surplus crop listings"
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white py-2 pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setUrgencyOnly(false)}
              aria-pressed={!urgencyOnly}
              className={`min-h-10 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                !urgencyOnly
                  ? "bg-emerald-700 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              All available
            </button>
            <button
              type="button"
              onClick={() => setUrgencyOnly(true)}
              aria-pressed={urgencyOnly}
              className={`min-h-10 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                urgencyOnly
                  ? "bg-amber-600 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              Urgent (&lt;=3d)
            </button>
          </div>
        </search>

        {/* Content states */}
        <div className="mt-6">
          {isLoading ? (
            <div
              role="status"
              aria-live="polite"
              aria-label="Loading live surplus crop listings"
              className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
            >
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-64 animate-pulse rounded-3xl border border-slate-200 bg-slate-50 p-5"
                >
                  <div className="flex justify-between">
                    <div className="h-5 w-24 rounded-full bg-slate-200" />
                    <div className="h-6 w-16 rounded-lg bg-slate-200" />
                  </div>
                  <div className="mt-4 h-6 w-2/3 rounded-lg bg-slate-200" />
                  <div className="mt-3 h-4 w-1/2 rounded bg-slate-200" />
                  <div className="mt-5 space-y-2">
                    <div className="h-3 w-full rounded bg-slate-200" />
                    <div className="h-3 w-4/5 rounded bg-slate-200" />
                  </div>
                </div>
              ))}
            </div>
          ) : errorMsg ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-amber-200 bg-amber-50/70 p-6 text-sm text-amber-950"
            >
              <div className="flex items-start gap-3">
                <AlertCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-bold">Live marketplace feed is currently unreachable</p>
                  <p className="mt-1 text-xs leading-relaxed text-amber-900">
                    {errorMsg} You can still create a Farmer or Buyer account now
                    and explore your workspace once the FastAPI server is running.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadListings()}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-900 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry live feed</span>
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-emerald-900/20 bg-[#fafaf7] px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800">
                <Sprout className="h-6 w-6" aria-hidden="true" />
              </span>
              <h3 className="mt-4 text-base font-bold text-slate-900">
                {listings.length === 0
                  ? "No active surplus lots published yet"
                  : "No live lots match your current filter"}
              </h3>
              <p className="mt-1 max-w-md text-sm text-slate-600">
                {listings.length === 0
                  ? "Farmers can publish surplus produce in under a minute using AI-assisted descriptions."
                  : "Clear the search query or turn off the urgency filter to view all available crops."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                {listings.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setUrgencyOnly(false);
                    }}
                    className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Clear filters
                  </button>
                ) : (
                  <Link
                    href={user && role === "farmer" ? "/dashboard/farmer?tab=create" : "/signup?role=farmer"}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    <span>Publish first crop lot</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((item) => {
                const action = getCardAction(item);
                return (
                  <article
                    key={item.id}
                    className="flex flex-col justify-between rounded-3xl border border-emerald-950/10 bg-[#fafaf7] p-5 shadow-xs transition-shadow hover:bg-white hover:shadow-md"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ListingStatusBadge status={item.status} />
                          <UrgencyBadge expiryDate={item.expiry_date} />
                        </div>
                        <span className="shrink-0 text-base font-extrabold text-emerald-800 tabular-nums">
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

                      <div className="mt-2 grid grid-cols-2 gap-2 rounded-2xl border border-slate-200/80 bg-white/80 px-3 py-2 text-xs">
                        <div>
                          <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                            Quantity
                          </p>
                          <p className="mt-0.5 inline-flex items-center gap-1 font-semibold text-slate-800 tabular-nums">
                            <Package
                              className="h-3.5 w-3.5 text-emerald-700"
                              aria-hidden="true"
                            />
                            {formatNumber(item.quantity)} {item.unit}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                            Location
                          </p>
                          <p className="mt-0.5 flex items-center gap-1 truncate font-medium text-slate-700">
                            <MapPin
                              className="h-3.5 w-3.5 shrink-0 text-emerald-700"
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.location}</span>
                          </p>
                        </div>
                      </div>

                      <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-slate-600">
                        {item.description ||
                          "Farm-direct surplus harvest available for commercial pickup."}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3.5">
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                        <Calendar className="h-3 w-3" aria-hidden="true" />
                        Exp {formatDate(item.expiry_date)}
                      </span>
                      <Link
                        href={action.href}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
                      >
                        <ShoppingBasket className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{action.label}</span>
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer CTA under live marketplace */}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 px-5 py-4">
          <p className="text-sm font-medium text-emerald-950">
            Ready to inspect full lot specifications, harvest timelines, and
            order directly from local farms?
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            {filteredAll.length > 6 ? (
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-700/25 bg-white px-4 py-2 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-50"
              >
                {showAll
                  ? "Show fewer lots"
                  : `Expand all (${filteredAll.length})`}
              </button>
            ) : null}
            <Link
              href={
                user
                  ? role === "farmer"
                    ? "/dashboard/farmer?tab=listings"
                    : "/dashboard/buyer?tab=marketplace"
                  : "/signup?role=buyer"
              }
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
            >
              <span>View All Listings</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
