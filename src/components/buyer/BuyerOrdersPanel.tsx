"use client";

import { useMemo, useState } from "react";
import {
  Ban,
  CheckCircle2,
  ClipboardList,
  Eye,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  EmptyState,
  ErrorAlert,
  SuccessAlert,
} from "@/components/ui/FeedbackBanner";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { OrderStatusBadge } from "@/components/ui/StatusBadge";
import { useDebounce } from "@/hooks/useDebounce";
import { getReadableApiError } from "@/lib/api/client";
import { ordersApi } from "@/lib/api/endpoints";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  isUnauthorizedApiError,
} from "@/lib/format";
import type { Listing, Order, OrderStatus } from "@/types/api";

interface BuyerOrdersPanelProps {
  orders: Order[];
  listingsById: Record<string, Listing>;
  onOrdersChanged: () => Promise<void>;
  onSessionExpired?: () => void;
}

const PROGRESS_STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: "pending", label: "Pending" },
  { status: "confirmed", label: "Confirmed" },
  { status: "ready_for_pickup", label: "Ready for Pickup" },
  { status: "completed", label: "Completed" },
];

const ORDER_STATUS_FILTERS: Array<{ value: "all" | OrderStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "confirmed", label: "Confirmed" },
  { value: "ready_for_pickup", label: "Ready for Pickup" },
  { value: "completed", label: "Completed" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
];

const CANCELLABLE_STATUSES = new Set<OrderStatus>([
  "pending",
  "confirmed",
  "ready_for_pickup",
]);

export function BuyerOrdersPanel({
  orders,
  listingsById,
  onOrdersChanged,
  onSessionExpired,
}: BuyerOrdersPanelProps) {
  const [statusFilter, setStatusFilter] = useState<"all" | OrderStatus>("all");
  const [searchText, setSearchText] = useState("");
  const debouncedSearchText = useDebounce(searchText, 200);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [isCancelling, setIsCancelling] = useState(false);
  const [isRefreshingOne, setIsRefreshingOne] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const countsByStatus = useMemo(() => {
    const counts: Record<"all" | OrderStatus, number> = {
      all: orders.length,
      pending: 0,
      confirmed: 0,
      ready_for_pickup: 0,
      completed: 0,
      rejected: 0,
      cancelled: 0,
    };
    for (const order of orders) {
      counts[order.status] = (counts[order.status] ?? 0) + 1;
    }
    return counts;
  }, [orders]);

  const filtered = useMemo(() => {
    const query = debouncedSearchText.trim().toLowerCase();
    return orders.filter((order) => {
      if (statusFilter !== "all" && order.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      const listing = order.listing_snapshot ?? listingsById[order.listing_id];
      return (
        (listing?.crop_name.toLowerCase().includes(query) ?? false) ||
        (listing?.location.toLowerCase().includes(query) ?? false) ||
        order.id.toLowerCase().includes(query)
      );
    });
  }, [debouncedSearchText, listingsById, orders, statusFilter]);

  const handleRefreshSingle = async (orderId: string) => {
    setIsRefreshingOne(true);
    setModalError(null);
    try {
      const latest = await ordersApi.get(orderId);
      setSelectedOrder(latest);
      await onOrdersChanged();
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setModalError(getReadableApiError(err));
    } finally {
      setIsRefreshingOne(false);
    }
  };

  const handleCancelOrder = async (order: Order) => {
    if (isCancelling) return;
    setIsCancelling(true);
    setModalError(null);
    setSuccessMsg(null);

    try {
      const updated = await ordersApi.updateStatus(order.id, {
        status: "cancelled",
        notes: cancelReason.trim() || order.notes || "Cancelled by buyer",
      });
      setSelectedOrder(updated);
      await onOrdersChanged();
      setSuccessMsg(`Order #${order.id.slice(0, 8)} has been cancelled.`);
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setModalError(getReadableApiError(err));
    } finally {
      setIsCancelling(false);
    }
  };

  const activeStepIndex = selectedOrder
    ? PROGRESS_STEPS.findIndex((s) => s.status === selectedOrder.status)
    : -1;

  return (
    <div className="space-y-5">
      {successMsg ? (
        <SuccessAlert
          message={successMsg}
          onDismiss={() => setSuccessMsg(null)}
        />
      ) : null}

      {/* Status Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {ORDER_STATUS_FILTERS.map((opt) => {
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

      {/* Search Bar */}
      <search className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-950/10 bg-white p-4 shadow-sm">
        <div className="relative min-w-0 w-full sm:min-w-[220px] sm:flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search by crop name, pickup city, or order ID…"
            aria-label="Search my orders"
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white py-2 pr-3.5 pl-10 text-sm text-slate-900"
          />
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
          <ClipboardList className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <span className="tabular-nums">{filtered.length} shown</span>
        </div>
      </search>

      {filtered.length === 0 ? (
        <EmptyState
          title={
            orders.length === 0
              ? "No rescue orders yet"
              : "No orders match this filter"
          }
          description={
            orders.length === 0
              ? "Browse the marketplace or Smart Matching to submit your first surplus produce order."
              : "Clear the search query or pick another status filter."
          }
          action={
            orders.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("all");
                  setSearchText("");
                }}
                className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Show all orders
              </button>
            ) : null
          }
        />
      ) : (
        <>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="buyer-orders-table-caption"
            className="hidden overflow-x-auto rounded-3xl border border-emerald-950/10 bg-white shadow-sm md:block"
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption id="buyer-orders-table-caption" className="sr-only">
                Your rescue purchase orders
              </caption>
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th scope="col" className="px-5 py-3.5">
                    Order / Produce
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Quantity &amp; Total
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Pickup Date
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-right">
                    Track
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((order) => {
                  const listing = order.listing_snapshot ?? listingsById[order.listing_id];
                  return (
                    <tr key={order.id} className="hover:bg-emerald-50/30">
                      <th scope="row" className="px-5 py-4 font-normal">
                        <p className="font-bold text-slate-900">
                          {listing ? listing.crop_name : `Order #${order.id.slice(0, 8)}`}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          {listing?.location ? (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                              {listing.location}
                            </span>
                          ) : null}
                          <span className="font-mono">
                            #{order.id.slice(0, 8)}
                          </span>
                        </div>
                      </th>
                      <td className="px-4 py-4 tabular-nums">
                        <p className="font-semibold text-slate-900">
                          {formatNumber(order.quantity)} {listing?.unit ?? "units"}
                        </p>
                        <p className="text-xs text-slate-600">
                          {formatCurrency(order.total_price)}
                        </p>
                      </td>
                      <td className="px-4 py-4 text-xs text-slate-700">
                        {formatDate(order.pickup_date)}
                      </td>
                      <td className="px-4 py-4">
                        <OrderStatusBadge status={order.status} />
                      </td>
                      <td className="px-5 py-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOrder(order);
                            setCancelReason("");
                            setModalError(null);
                          }}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Track</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid gap-4 md:hidden">
            {filtered.map((order) => {
              const listing = order.listing_snapshot ?? listingsById[order.listing_id];
              return (
                <article
                  key={order.id}
                  className="rounded-2xl border border-emerald-950/10 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900">
                        {listing ? listing.crop_name : `Order #${order.id.slice(0, 8)}`}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {listing?.location ? `${listing.location} • ` : ""}
                        <span className="font-mono">#{order.id.slice(0, 8)}</span>
                      </p>
                    </div>
                    <OrderStatusBadge status={order.status} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-3 text-xs text-slate-700 tabular-nums">
                    <span>
                      {formatNumber(order.quantity)} {listing?.unit ?? "units"}
                    </span>
                    <span>&bull;</span>
                    <span className="font-semibold text-emerald-800">
                      {formatCurrency(order.total_price)}
                    </span>
                    <span>&bull;</span>
                    <span>Pickup: {formatDate(order.pickup_date)}</span>
                  </div>
                  <div className="mt-4 flex justify-end border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOrder(order);
                        setCancelReason("");
                        setModalError(null);
                      }}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-semibold text-white"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Track order</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Order Tracking Modal */}
      <ModalDialog
        open={Boolean(selectedOrder)}
        onClose={() => {
          if (!isCancelling) setSelectedOrder(null);
        }}
        title="Order Tracking"
        subtitle={selectedOrder ? `Order ID: ${selectedOrder.id}` : undefined}
        size="lg"
      >
        {selectedOrder ? (
          <div className="space-y-5">
            {modalError ? <ErrorAlert message={modalError} /> : null}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-900">
                  {(selectedOrder.listing_snapshot ?? listingsById[selectedOrder.listing_id])?.crop_name ??
                    `Order #${selectedOrder.id.slice(0, 8)}`}
                </p>
                {(selectedOrder.listing_snapshot ?? listingsById[selectedOrder.listing_id])?.location ? (
                  <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500">
                    <MapPin className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    {(selectedOrder.listing_snapshot ?? listingsById[selectedOrder.listing_id]).location}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <OrderStatusBadge status={selectedOrder.status} />
                <button
                  type="button"
                  disabled={isRefreshingOne}
                  onClick={() => void handleRefreshSingle(selectedOrder.id)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isRefreshingOne ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* Fulfillment Progress Stepper */}
            {selectedOrder.status === "rejected" ||
            selectedOrder.status === "cancelled" ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                This order was{" "}
                <strong className="capitalize">{selectedOrder.status}</strong>.
              </div>
            ) : (
              <ol
                aria-label="Order fulfillment progress"
                className="grid grid-cols-2 gap-2 sm:grid-cols-4"
              >
                {PROGRESS_STEPS.map((step, index) => {
                  const reached = activeStepIndex >= index;
                  return (
                    <li
                      key={step.status}
                      aria-current={
                        selectedOrder.status === step.status ? "step" : undefined
                      }
                      className={`rounded-2xl border px-3 py-2.5 text-xs font-semibold ${
                        reached
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                          : "border-slate-200 bg-white text-slate-400"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <CheckCircle2
                          className={`h-3.5 w-3.5 ${
                            reached ? "text-emerald-700" : "text-slate-300"
                          }`}
                          aria-hidden="true"
                        />
                        <span>{step.label}</span>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            <dl className="grid grid-cols-2 gap-4 rounded-2xl border border-slate-200 p-4 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-slate-500">Quantity</dt>
                <dd className="mt-1 font-bold text-slate-900 tabular-nums">
                  {formatNumber(selectedOrder.quantity)}{" "}
                  {(selectedOrder.listing_snapshot ?? listingsById[selectedOrder.listing_id])?.unit ?? "units"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Unit price</dt>
                <dd className="mt-1 font-bold text-slate-900 tabular-nums">
                  {formatCurrency(selectedOrder.unit_price)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Total price</dt>
                <dd className="mt-1 font-bold text-emerald-800 tabular-nums">
                  {formatCurrency(selectedOrder.total_price)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Pickup date</dt>
                <dd className="mt-1 font-semibold text-slate-900">
                  {formatDate(selectedOrder.pickup_date)}
                </dd>
              </div>
            </dl>

            {selectedOrder.notes ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                <strong className="text-slate-900">Notes:</strong>{" "}
                {selectedOrder.notes}
              </div>
            ) : null}

            {CANCELLABLE_STATUSES.has(selectedOrder.status) ? (
              <div className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50/50 p-4">
                <label
                  htmlFor="buyer-cancel-reason"
                  className="block text-xs font-semibold text-rose-950"
                >
                  Cancel order (optional reason)
                </label>
                <input
                  id="buyer-cancel-reason"
                  type="text"
                  maxLength={1000}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Optional cancellation note…"
                  className="w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-sm text-slate-900"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={isCancelling}
                    onClick={() => void handleCancelOrder(selectedOrder)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                  >
                    {isCancelling ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Cancelling…</span>
                      </>
                    ) : (
                      <>
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Cancel order</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
