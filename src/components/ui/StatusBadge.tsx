import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  FileEdit,
  PackageCheck,
  Sparkles,
  Truck,
  XCircle,
} from "lucide-react";
import { getDaysUntilExpiry } from "@/lib/format";
import type { ListingStatus, OrderStatus } from "@/types/api";

const LISTING_STYLES: Record<
  ListingStatus,
  { label: string; className: string; icon: typeof CheckCircle2 }
> = {
  available: {
    label: "Available",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    icon: CheckCircle2,
  },
  reserved: {
    label: "Reserved",
    className: "border-amber-200 bg-amber-50 text-amber-800",
    icon: Clock,
  },
  sold: {
    label: "Sold",
    className: "border-slate-200 bg-slate-100 text-slate-700",
    icon: PackageCheck,
  },
  expired: {
    label: "Expired",
    className: "border-rose-200 bg-rose-50 text-rose-800",
    icon: AlertTriangle,
  },
  draft: {
    label: "Draft",
    className: "border-slate-200 bg-slate-50 text-slate-600",
    icon: FileEdit,
  },
};

const ORDER_STYLES: Record<
  OrderStatus,
  { label: string; className: string; icon: typeof Clock }
> = {
  pending: {
    label: "Pending Review",
    className: "border-amber-200 bg-amber-50 text-amber-900",
    icon: Clock,
  },
  confirmed: {
    label: "Confirmed",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    icon: CheckCircle2,
  },
  ready_for_pickup: {
    label: "Ready for Pickup",
    className: "border-teal-200 bg-teal-50 text-teal-800",
    icon: Truck,
  },
  completed: {
    label: "Completed",
    className: "border-emerald-300 bg-emerald-100 text-emerald-900",
    icon: PackageCheck,
  },
  rejected: {
    label: "Rejected",
    className: "border-rose-200 bg-rose-50 text-rose-800",
    icon: XCircle,
  },
  cancelled: {
    label: "Cancelled",
    className: "border-slate-200 bg-slate-100 text-slate-600",
    icon: Ban,
  },
};

export function ListingStatusBadge({ status }: { status: ListingStatus }) {
  const cfg = LISTING_STYLES[status] ?? LISTING_STYLES.available;
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cfg.className}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const cfg = ORDER_STYLES[status] ?? ORDER_STYLES.pending;
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cfg.className}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}

export function UrgencyBadge({ expiryDate }: { expiryDate: string }) {
  const days = getDaysUntilExpiry(expiryDate);
  if (days === null) {
    return null;
  }

  if (days < 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Expired {Math.abs(days)}d ago</span>
      </span>
    );
  }

  if (days <= 2) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
        <Sparkles className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
        <span>{days === 0 ? "Expires today" : `${days}d left • Urgent`}</span>
      </span>
    );
  }

  if (days <= 5) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{days}d freshness left</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700">
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{days}d freshness left</span>
    </span>
  );
}
