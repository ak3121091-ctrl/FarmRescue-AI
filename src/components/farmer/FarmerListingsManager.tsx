"use client";

import { useMemo, useState } from "react";
import { useDebounce } from "@/hooks/useDebounce";
import {
  Calendar,
  Edit3,
  Loader2,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ListingForm } from "@/components/farmer/ListingForm";
import {
  EmptyState,
  ErrorAlert,
  SuccessAlert,
} from "@/components/ui/FeedbackBanner";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { ListingStatusBadge, UrgencyBadge } from "@/components/ui/StatusBadge";
import { getReadableApiError } from "@/lib/api/client";
import { listingsApi } from "@/lib/api/endpoints";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  getDaysUntilExpiry,
  isUnauthorizedApiError,
} from "@/lib/format";
import type { Listing, ListingStatus } from "@/types/api";

interface FarmerListingsManagerProps {
  farmerId: string;
  listings: Listing[];
  ordersCountByListing?: Record<string, number>;
  defaultLocation?: string;
  defaultLatitude?: number | null;
  defaultLongitude?: number | null;
  onListingsChanged: () => Promise<void>;
  onCreateClick: () => void;
  onMatchBuyers: (listingId: string) => void;
  onSessionExpired?: () => void;
}

const STATUS_FILTERS: Array<{ value: "all" | ListingStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "available", label: "Available" },
  { value: "reserved", label: "Reserved" },
  { value: "sold", label: "Sold" },
  { value: "draft", label: "Draft" },
  { value: "expired", label: "Expired" },
];

type SortOption = "expiring_soon" | "newest" | "value_high" | "crop_az";

export function FarmerListingsManager({
  farmerId,
  listings,
  ordersCountByListing = {},
  defaultLocation,
  defaultLatitude,
  defaultLongitude,
  onListingsChanged,
  onCreateClick,
  onMatchBuyers,
  onSessionExpired,
}: FarmerListingsManagerProps) {
  const [searchText, setSearchText] = useState("");
  const debouncedSearch = useDebounce(searchText, 200);
  const [statusFilter, setStatusFilter] = useState<"all" | ListingStatus>("all");
  const [sortBy, setSortBy] = useState<SortOption>("expiring_soon");

  const [editingListing, setEditingListing] = useState<Listing | null>(null);
  const [deletingListing, setDeletingListing] = useState<Listing | null>(null);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const countsByStatus = useMemo(() => {
    const counts: Record<"all" | ListingStatus, number> = {
      all: listings.length,
      available: 0,
      reserved: 0,
      sold: 0,
      draft: 0,
      expired: 0,
    };
    for (const item of listings) {
      counts[item.status] = (counts[item.status] ?? 0) + 1;
    }
    return counts;
  }, [listings]);

  const filtered = useMemo(() => {
    const query = debouncedSearch.trim().toLowerCase();
    const list = listings.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        item.crop_name.toLowerCase().includes(query) ||
        item.location.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query)
      );
    });

    list.sort((a, b) => {
      if (sortBy === "expiring_soon") {
        const da = getDaysUntilExpiry(a.expiry_date) ?? 9999;
        const db = getDaysUntilExpiry(b.expiry_date) ?? 9999;
        return da - db;
      }
      if (sortBy === "value_high") {
        return b.quantity * b.price_per_unit - a.quantity * a.price_per_unit;
      }
      if (sortBy === "crop_az") {
        return a.crop_name.localeCompare(b.crop_name);
      }
      return (b.created_at ?? "").localeCompare(a.created_at ?? "");
    });

    return list;
  }, [listings, debouncedSearch, sortBy, statusFilter]);

  const handleQuickStatusChange = async (
    listing: Listing,
    nextStatus: ListingStatus,
  ) => {
    if (listing.status === nextStatus || updatingStatusId) return;
    setActionError(null);
    setActionSuccess(null);
    setUpdatingStatusId(listing.id);

    try {
      await listingsApi.update(listing.id, { status: nextStatus, expected_updated_at: listing.updated_at });
      await onListingsChanged();
      setActionSuccess(
        `Updated "${listing.crop_name}" status to ${nextStatus}.`,
      );
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setActionError(getReadableApiError(err));
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingListing || isDeleting) return;
    setActionError(null);
    setActionSuccess(null);
    setIsDeleting(true);

    try {
      await listingsApi.remove(deletingListing.id);
      const removedName = deletingListing.crop_name;
      setDeletingListing(null);
      await onListingsChanged();
      setActionSuccess(`Deleted listing "${removedName}".`);
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setActionError(getReadableApiError(err));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {actionError ? <ErrorAlert message={actionError} /> : null}
      {actionSuccess ? (
        <SuccessAlert
          message={actionSuccess}
          onDismiss={() => setActionSuccess(null)}
        />
      ) : null}

      {/* Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {STATUS_FILTERS.map((opt) => {
          const active = statusFilter === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStatusFilter(opt.value)}
              aria-pressed={active}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span>{opt.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                  active
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {countsByStatus[opt.value]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filter, Sort & Search Bar */}
      <search className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-950/10 bg-white p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-0 w-full sm:min-w-[220px] sm:flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search crop name, location, or description…"
              aria-label="Search my listings"
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white py-2 pr-3.5 pl-10 text-sm text-slate-900"
            />
          </div>

          <select
            aria-label="Sort my listings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800"
          >
            <option value="expiring_soon">Sort: Soonest expiry</option>
            <option value="newest">Sort: Newest created</option>
            <option value="value_high">Sort: Highest lot value</option>
            <option value="crop_az">Sort: Crop A–Z</option>
          </select>
        </div>

        <button
          type="button"
          onClick={onCreateClick}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New listing</span>
        </button>
      </search>

      {filtered.length === 0 ? (
        <EmptyState
          title={
            listings.length === 0
              ? "No crop listings yet"
              : "No listings match your filter"
          }
          description={
            listings.length === 0
              ? "Publish your first surplus harvest lot to start receiving matched buyers and rescue orders."
              : "Try clearing the search query or switching the status filter."
          }
          action={
            listings.length === 0 ? (
              <button
                type="button"
                onClick={onCreateClick}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create first listing</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearchText("");
                  setStatusFilter("all");
                }}
                className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Reset filters
              </button>
            )
          }
        />
      ) : (
        <>
          {/* Desktop Responsive Table */}
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="farmer-listings-table-caption"
            className="hidden overflow-x-auto rounded-3xl border border-emerald-950/10 bg-white shadow-sm md:block"
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption id="farmer-listings-table-caption" className="sr-only">
                Your surplus crop listings
              </caption>
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th scope="col" className="px-5 py-3.5">
                    Crop &amp; Pickup
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Volume &amp; Price
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Freshness
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const orderCount = ordersCountByListing[item.id] ?? 0;
                  return (
                    <tr key={item.id} className="hover:bg-emerald-50/30">
                      <th scope="row" className="px-5 py-4 font-normal">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold text-slate-900">
                            {item.crop_name}
                          </p>
                          {orderCount > 0 ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 tabular-nums">
                              {orderCount} {orderCount === 1 ? "order" : "orders"}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500">
                          <MapPin
                            className="h-3.5 w-3.5 text-emerald-700"
                            aria-hidden="true"
                          />
                          {item.location}
                        </p>
                        {item.description ? (
                          <p className="mt-1 line-clamp-1 max-w-xs text-xs text-slate-500">
                            {item.description}
                          </p>
                        ) : null}
                      </th>
                      <td className="px-4 py-4 tabular-nums">
                        <p className="font-semibold text-slate-900">
                          {formatNumber(item.quantity)} {item.unit}
                        </p>
                        <p className="text-xs text-slate-600">
                          {item.price_per_unit === 0
                            ? "Free Rescue"
                            : `${formatCurrency(item.price_per_unit)} / ${item.unit}`}
                        </p>
                        <p className="text-[11px] font-medium text-emerald-800">
                          Lot value:{" "}
                          {formatCurrency(item.quantity * item.price_per_unit)}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <UrgencyBadge expiryDate={item.expiry_date} />
                        <p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500">
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {formatDate(item.harvest_date)} &rarr;{" "}
                            {formatDate(item.expiry_date)}
                          </span>
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-col gap-1.5">
                          <ListingStatusBadge status={item.status} />
                          <select
                            aria-label={`Change status for ${item.crop_name}`}
                            value={item.status}
                            disabled={updatingStatusId === item.id}
                            onChange={(e) =>
                              void handleQuickStatusChange(
                                item,
                                e.target.value as ListingStatus,
                              )
                            }
                            className="w-32 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                          >
                            <option value="available">available</option>
                            <option value="draft">draft</option>
                            <option value="reserved">reserved</option>
                            <option value="sold">sold</option>
                            <option value="expired">expired</option>
                          </select>
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onMatchBuyers(item.id)}
                            title="Find matching buyers"
                            className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Match</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingListing(item)}
                            aria-label={`Edit ${item.crop_name}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingListing(item)}
                            aria-label={`Delete ${item.crop_name}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="grid gap-4 md:hidden">
            {filtered.map((item) => {
              const orderCount = ordersCountByListing[item.id] ?? 0;
              return (
                <article
                  key={item.id}
                  className="rounded-2xl border border-emerald-950/10 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-bold text-slate-900">
                          {item.crop_name}
                        </h3>
                        {orderCount > 0 ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            {orderCount} {orderCount === 1 ? "order" : "orders"}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500">
                        <MapPin
                          className="h-3.5 w-3.5 text-emerald-700"
                          aria-hidden="true"
                        />
                        {item.location}
                      </p>
                    </div>
                    <ListingStatusBadge status={item.status} />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-700 tabular-nums">
                    <span className="font-semibold">
                      {formatNumber(item.quantity)} {item.unit}
                    </span>
                    <span>&bull;</span>
                    <span>
                      {item.price_per_unit === 0
                        ? "Free Rescue"
                        : `${formatCurrency(item.price_per_unit)} / ${item.unit}`}
                    </span>
                    <UrgencyBadge expiryDate={item.expiry_date} />
                  </div>

                  {item.description ? (
                    <p className="mt-2 line-clamp-2 text-xs text-slate-600">
                      {item.description}
                    </p>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <select
                      aria-label={`Change status for ${item.crop_name}`}
                      value={item.status}
                      disabled={updatingStatusId === item.id}
                      onChange={(e) =>
                        void handleQuickStatusChange(
                          item,
                          e.target.value as ListingStatus,
                        )
                      }
                      className="min-h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
                    >
                      <option value="available">available</option>
                      <option value="draft">draft</option>
                      <option value="reserved">reserved</option>
                      <option value="sold">sold</option>
                      <option value="expired">expired</option>
                    </select>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onMatchBuyers(item.id)}
                        className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-emerald-50 px-3 text-xs font-semibold text-emerald-800"
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Match</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingListing(item)}
                        className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingListing(item)}
                        aria-label={`Delete ${item.crop_name}`}
                        className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-rose-200 px-3 text-xs font-semibold text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Edit Listing Modal */}
      <ModalDialog
        open={Boolean(editingListing)}
        onClose={() => setEditingListing(null)}
        title={
          editingListing
            ? `Edit ${editingListing.crop_name}`
            : "Edit crop listing"
        }
        subtitle="Update quantity, price, freshness window, or status."
        size="lg"
      >
        {editingListing ? (
          <ListingForm
            key={editingListing.id}
            farmerId={farmerId}
            defaultLocation={defaultLocation}
            defaultLatitude={defaultLatitude}
            defaultLongitude={defaultLongitude}
            initialListing={editingListing}
            onSessionExpired={onSessionExpired}
            onCancel={() => setEditingListing(null)}
            onSuccess={async (updated) => {
              setEditingListing(null);
              await onListingsChanged();
              setActionSuccess(`Saved updates to "${updated.crop_name}".`);
            }}
          />
        ) : null}
      </ModalDialog>

      {/* Delete Confirmation Modal */}
      <ModalDialog
        open={Boolean(deletingListing)}
        onClose={() => {
          if (!isDeleting) setDeletingListing(null);
        }}
        title="Delete crop listing?"
        subtitle="This permanently removes the listing from Supabase."
        size="md"
      >
        {deletingListing ? (
          <div className="space-y-5">
            <p className="text-sm text-slate-700">
              Are you sure you want to delete{" "}
              <strong className="text-slate-900">
                {deletingListing.crop_name}
              </strong>{" "}
              ({formatNumber(deletingListing.quantity)} {deletingListing.unit})?
              Listings with order history cannot be deleted.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                autoFocus
                disabled={isDeleting}
                onClick={() => setDeletingListing(null)}
                className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Keep listing
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Deleting…</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Delete listing</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
