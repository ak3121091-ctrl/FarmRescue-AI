"use client";

import { useState, type FormEvent } from "react";
import {
  Calendar,
  CheckCircle2,
  Loader2,
  MapPin,
  Package,
  ShoppingBag,
} from "lucide-react";
import { ErrorAlert } from "@/components/ui/FeedbackBanner";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { ListingStatusBadge, UrgencyBadge } from "@/components/ui/StatusBadge";
import { getReadableApiError } from "@/lib/api/client";
import { ordersApi } from "@/lib/api/endpoints";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  isUnauthorizedApiError,
  todayIsoDate,
} from "@/lib/format";
import type { Listing, Order } from "@/types/api";

interface ListingDetailOrderModalProps {
  listing: Listing | null;
  buyerId: string;
  onClose: () => void;
  onOrderCreated: (order: Order, listing: Listing) => Promise<void> | void;
  onSessionExpired?: () => void;
}

export function ListingDetailOrderModal({
  listing,
  buyerId,
  onClose,
  onOrderCreated,
  onSessionExpired,
}: ListingDetailOrderModalProps) {
  const [quantity, setQuantity] = useState(
    listing ? String(Math.min(listing.quantity, 25)) : "",
  );
  const [pickupDate, setPickupDate] = useState(todayIsoDate());
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!listing) {
    return null;
  }

  const parsedQty = Number(quantity);
  const estimatedTotal =
    !Number.isNaN(parsedQty) && parsedQty > 0
      ? Math.round(Math.round(parsedQty * 100) * Math.round(listing.price_per_unit * 100) / 100) / 100
      : 0;

  const isOwnListing = listing.farmer_id === buyerId;
  const isAvailable = listing.status === "available" && listing.expiry_date >= todayIsoDate() && listing.quantity > 0;

  const presetQuantities = [
    { label: "25%", value: Math.max(0.01, Number((listing.quantity * 0.25).toFixed(2))) },
    { label: "50%", value: Math.max(0.01, Number((listing.quantity * 0.5).toFixed(2))) },
    { label: "Full lot", value: listing.quantity },
  ];

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    const form = event.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    if (!isAvailable) {
      setErrorMsg("This listing is no longer available for new orders.");
      return;
    }
    if (isOwnListing) {
      setErrorMsg("You cannot place an order on your own listing.");
      return;
    }
    if (Number.isNaN(parsedQty) || parsedQty <= 0) {
      setErrorMsg("Requested quantity must be greater than 0.");
      return;
    }
    if (parsedQty > listing.quantity) {
      setErrorMsg(
        `Requested quantity (${parsedQty}) exceeds available quantity (${listing.quantity} ${listing.unit}).`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await ordersApi.create({
        listing_id: listing.id,
        buyer_id: buyerId,
        quantity: parsedQty,
        pickup_date: pickupDate || null,
        notes: notes.trim() || null,
      });
      await onOrderCreated(created, listing);
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setErrorMsg(getReadableApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={Boolean(listing)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={listing.crop_name}
      subtitle={`Listing ID: ${listing.id}`}
      size="lg"
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <ListingStatusBadge status={listing.status} />
          <UrgencyBadge expiryDate={listing.expiry_date} />
        </div>

        <dl className="grid grid-cols-2 gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-slate-500">Available</dt>
            <dd className="mt-1 flex items-center gap-1 font-bold text-slate-900 tabular-nums">
              <Package className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              {formatNumber(listing.quantity)} {listing.unit}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Unit price</dt>
            <dd className="mt-1 font-bold text-emerald-800 tabular-nums">
              {listing.price_per_unit === 0
                ? "Free Rescue"
                : `${formatCurrency(listing.price_per_unit)} / ${listing.unit}`}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Harvested</dt>
            <dd className="mt-1 flex items-center gap-1 font-semibold text-slate-800">
              <Calendar className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              {formatDate(listing.harvest_date)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Expires</dt>
            <dd className="mt-1 font-semibold text-slate-800">
              {formatDate(listing.expiry_date)} ({listing.freshness_window_days}d)
            </dd>
          </div>
        </dl>

        <div className="space-y-2">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span>Pickup Location: {listing.location}</span>
          </p>
          <p className="rounded-2xl border border-slate-200 bg-white p-3.5 text-sm leading-relaxed text-slate-700">
            {listing.description || "No additional farmer description provided."}
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h2 className="text-sm font-bold text-emerald-950">
                Submit Rescue Purchase Request
              </h2>
            </div>

            {listing.quantity > 0 ? (
              <div className="flex items-center gap-1.5">
                {presetQuantities.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setQuantity(String(preset.value))}
                    className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {errorMsg ? <ErrorAlert message={errorMsg} /> : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="order-quantity"
                className="text-xs font-semibold text-slate-800"
              >
                Order quantity ({listing.unit}) <span aria-hidden="true">*</span>
              </label>
              <input
                id="order-quantity"
                name="quantity"
                type="number"
                required
                step="0.01"
                min={0.01}
                max={listing.quantity}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-slate-900"
              />
              <p className="fr-error-msg text-xs text-rose-700">
                Enter between 0.01 and {formatNumber(listing.quantity)} {listing.unit}.
              </p>
              <span className="text-[11px] text-slate-500">
                Max available: {formatNumber(listing.quantity)} {listing.unit}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="order-pickup"
                className="text-xs font-semibold text-slate-800"
              >
                Requested pickup date
              </label>
              <input
                id="order-pickup"
                name="pickup_date"
                type="date"
                min={[todayIsoDate(), listing.harvest_date].sort()[1]}
                max={listing.expiry_date}
                value={pickupDate}
                onChange={(e) => setPickupDate(e.target.value)}
                className="fr-input rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="order-notes" className="text-xs font-semibold text-slate-800">
              Pickup / logistics notes (optional)
            </label>
            <textarea
              id="order-notes"
              name="notes"
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Refrigerated van arriving 8:00–10:00 AM"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-emerald-200/80 pt-3">
            <div>
              <p className="text-[11px] font-medium text-slate-600">
                Estimated total
              </p>
              <p className="text-lg font-extrabold text-emerald-900 tabular-nums">
                {formatCurrency(estimatedTotal)}
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting || !isAvailable || isOwnListing}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Placing order…</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Place rescue order</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </ModalDialog>
  );
}
