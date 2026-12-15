"use client";

import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardList,
  Eye,
  Loader2,
  PackageCheck,
  Search,
  Truck,
  XCircle,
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

interface FarmerOrdersPanelProps {
  orders: Order[];
  listingsById: Record<string, Listing>;
  onOrdersChanged: () => Promise<void>;
  onSessionExpired?: () => void;
}

const ORDER_STATUS_FILTERS: Array<{ value: "all" | OrderStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "confirmed", label: "Confirmed" },
  { value: "ready_for_pickup", label: "Ready for Pickup" },
  { value: "completed", label: "Completed" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
];

const FARMER_TRANSITIONS: Record<
  OrderStatus,
  Array<{ next: OrderStatus; label: string; style: string }>
> = {
  pending: [
    {
      next: "confirmed",
      label: "Confirm order",
      style: "bg-emerald-700 text-white hover:bg-emerald-800",
    },
    {
      next: "rejected",
      label: "Reject",
      style: "border border-rose-300 bg-white text-rose-700 hover:bg-rose-50",
    },
    {
      next: "cancelled",
      label: "Cancel",
      style: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
    },
  ],
  confirmed: [
    {
      next: "ready_for_pickup",
      label: "Mark ready for pickup",
      style: "bg-teal-700 text-white hover:bg-teal-800",
    },
    {
      next: "completed",
      label: "Mark completed",
      style: "bg-emerald-700 text-white hover:bg-emerald-800",
    },
    {
      next: "cancelled",
      label: "Cancel",
      style: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
    },
  ],
  ready_for_pickup: [
    {
      next: "completed",
      label: "Mark completed",
      style: "bg-emerald-700 text-white hover:bg-emerald-800",
    },
    {
      next: "cancelled",
      label: "Cancel",
      style: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
    },
  ],
  rejected: [],
  completed: [],
  cancelled: [],
};

export function FarmerOrdersPanel({
  orders,
  listingsById,
  onOrdersChanged,
  onSessionExpired,
}: FarmerOrdersPanelProps) {
  const [statusFilter, setStatusFilter] = useState<"all" | OrderStatus>("all");
  const [searchText, setSearchText] = useState("");
  const debouncedSearchText = useDebounce(searchText, 200);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [statusNote, setStatusNote] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState<OrderStatus | null>(null);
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
      const crop = (order.listing_snapshot ?? listingsById[order.listing_id])?.crop_name?.toLowerCase() ?? "";
      return (
        crop.includes(query) ||
        order.id.toLowerCase().includes(query) ||
        (order.notes?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [debouncedSearchText, listingsById, orders, statusFilter]);

  const openOrderModal = (order: Order) => {
    setSelectedOrder(order);
    setStatusNote(order.notes ?? "");
    setModalError(null);
  };

  const handleTransition = async (order: Order, nextStatus: OrderStatus) => {
    if (updatingStatus) return;
    setModalError(null);
    setSuccessMsg(null);
    setUpdatingStatus(nextStatus);

    try {
      const updated = await ordersApi.updateStatus(order.id, {
        status: nextStatus,
        notes: statusNote.trim() || null,
      });
      setSelectedOrder(updated);
      await onOrdersChanged();
      setSuccessMsg(`Order status updated to "${nextStatus.replaceAll("_", " ")}".`);
    } catch (err) {
      if (isUnauthorizedApiError(err)) onSessionExpired?.();
      setModalError(getReadableApiError(err));
    } finally {
      setUpdatingStatus(null);
    }
  };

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
            placeholder="Search by crop name, order ID, or pickup notes…"
            aria-label="Search incoming orders"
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
              ? "No incoming orders yet"
              : "No orders match this filter"
          }
          description={
            orders.length === 0
              ? "When buyers submit purchase requests for your available listings, they will appear here for confirmation and fulfillment."
              : "Clear the search query or pick another status pill."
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
            aria-labelledby="farmer-orders-table-caption"
            className="hidden overflow-x-auto rounded-3xl border border-emerald-950/10 bg-white shadow-sm md:block"
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption id="farmer-orders-table-caption" className="sr-only">
                Incoming buyer purchase orders
              </caption>
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th scope="col" className="px-5 py-3.5">
                    Crop Listing
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Qty &amp; Total
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Pickup Date
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-right">
                    Manage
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
                          {listing ? listing.crop_name : "Crop Listing"}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Order #{order.id.slice(0, 8)}
                          {order.created_at
                            ? ` • ${formatDate(order.created_at)}`
                            : ""}
                        </p>
                        {order.notes ? (
                          <p className="mt-1 line-clamp-1 max-w-xs text-xs text-slate-500">
                            Note: {order.notes}
                          </p>
                        ) : null}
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
                          onClick={() => openOrderModal(order)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Review</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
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
                        {listing ? listing.crop_name : "Crop Listing"}
                      </h3>
                      <p className="font-mono text-[11px] text-slate-500">
                        #{order.id.slice(0, 8)}
                      </p>
                    </div>
                    <OrderStatusBadge status={order.status} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-3 text-xs text-slate-700 tabular-nums">
                    <span className="font-semibold">
                      {formatNumber(order.quantity)} {listing?.unit ?? "units"}
                    </span>
                    <span>&bull;</span>
                    <span className="font-semibold text-emerald-800">
                      {formatCurrency(order.total_price)}
                    </span>
                    <span>&bull;</span>
                    <span>Pickup: {formatDate(order.pickup_date)}</span>
                  </div>
                  {order.notes ? (
                    <p className="mt-2 line-clamp-2 text-xs text-slate-600">
                      Note: {order.notes}
                    </p>
                  ) : null}
                  <div className="mt-4 flex justify-end border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => openOrderModal(order)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-semibold text-white"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Review &amp; update</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Order Detail & Permitted Transitions Modal */}
      <ModalDialog
        open={Boolean(selectedOrder)}
        onClose={() => {
          if (!updatingStatus) setSelectedOrder(null);
        }}
        title="Order Details & Fulfillment"
        subtitle={selectedOrder ? `Order ID: ${selectedOrder.id}` : undefined}
        size="lg"
      >
        {selectedOrder ? (
          <div className="space-y-5">
            {modalError ? <ErrorAlert message={modalError} /> : null}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Crop Listing
                </p>
                <p className="mt-0.5 text-base font-bold text-slate-900">
                  {(selectedOrder.listing_snapshot ?? listingsById[selectedOrder.listing_id])?.crop_name ??
                    selectedOrder.listing_id}
                </p>
              </div>
              <OrderStatusBadge status={selectedOrder.status} />
            </div>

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
                <dt className="text-xs text-slate-500">Total value</dt>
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

            <div className="space-y-1.5">
              <label
                htmlFor="farmer-order-note"
                className="text-sm font-medium text-slate-800"
              >
                Order / pickup notes
              </label>
              <textarea
                id="farmer-order-note"
                rows={2}
                maxLength={1000}
                value={statusNote}
                onChange={(e) => setStatusNote(e.target.value)}
                placeholder="Add pickup dock instructions or confirmation notes…"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
              />
            </div>

            {FARMER_TRANSITIONS[selectedOrder.status].length > 0 ? (
              <div className="flex flex-wrap justify-end gap-2.5 border-t border-slate-100 pt-4">
                {FARMER_TRANSITIONS[selectedOrder.status].map((action) => (
                  <button
                    key={action.next}
                    type="button"
                    disabled={updatingStatus !== null}
                    onClick={() => void handleTransition(selectedOrder, action.next)}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-60 ${action.style}`}
                  >
                    {updatingStatus === action.next ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : action.next === "confirmed" ? (
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    ) : action.next === "ready_for_pickup" ? (
                      <Truck className="h-4 w-4" aria-hidden="true" />
                    ) : action.next === "completed" ? (
                      <PackageCheck className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{action.label}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
                This order is in a terminal state (
                <strong>{selectedOrder.status}</strong>) and cannot transition further.
              </p>
            )}
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
