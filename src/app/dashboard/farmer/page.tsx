"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  ClipboardList,
  LayoutDashboard,
  Loader2,
  MessageSquareText,
  Package,
  PackagePlus,
  Plus,
  Sparkles,
  Sprout,
  UserCheck,
} from "lucide-react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { AiAssistantWidget } from "@/components/dashboard/AiAssistantWidget";
import {
  DashboardShell,
  type DashboardNavItem,
} from "@/components/dashboard/DashboardShell";
import { ProfileEditor } from "@/components/dashboard/ProfileEditor";
import { StatCard } from "@/components/dashboard/StatCard";
import { FarmerListingsManager } from "@/components/farmer/FarmerListingsManager";
import { FarmerMatchingPanel } from "@/components/farmer/FarmerMatchingPanel";
import { FarmerOrdersPanel } from "@/components/farmer/FarmerOrdersPanel";
import { ListingForm } from "@/components/farmer/ListingForm";
import { useAuth } from "@/components/providers/AuthProvider";
import { useNotifications } from "@/components/providers/NotificationProvider";
import { BackendStatusBadge } from "@/components/ui/BackendStatusBadge";
import {
  EmptyState,
  ErrorAlert,
  LoadingState,
  SuccessAlert,
} from "@/components/ui/FeedbackBanner";
import {
  ListingStatusBadge,
  OrderStatusBadge,
  UrgencyBadge,
} from "@/components/ui/StatusBadge";
import { getReadableApiError } from "@/lib/api/client";
import { listingsApi, ordersApi } from "@/lib/api/endpoints";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  getDaysUntilExpiry,
  isUnauthorizedApiError,
} from "@/lib/format";
import type { Listing, Order } from "@/types/api";

type FarmerTab =
  | "overview"
  | "create"
  | "listings"
  | "matching"
  | "orders"
  | "assistant"
  | "profile";

const VALID_TABS = new Set<FarmerTab>([
  "overview",
  "create",
  "listings",
  "matching",
  "orders",
  "assistant",
  "profile",
]);

function FarmerDashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, profile, signOut } = useAuth();
  const { refreshNotifications } = useNotifications();

  const tabParam = searchParams.get("tab") as FarmerTab | null;
  const activeTab: FarmerTab =
    tabParam && VALID_TABS.has(tabParam) ? tabParam : "overview";

  const [listings, setListings] = useState<Listing[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [matchListingId, setMatchListingId] = useState<string | null>(null);

  const selectTab = useCallback(
    (nextTab: FarmerTab) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("tab", nextTab);
      router.replace(`/dashboard/farmer?${params.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const handleSessionExpired = useCallback(() => {
    setSessionExpired(true);
  }, []);

  const handleReauthenticate = useCallback(async () => {
    await signOut();
    router.replace("/login?next=%2Fdashboard%2Ffarmer");
  }, [router, signOut]);

  const refreshFarmerData = useCallback(async () => {
    if (!user) return;
    setIsRefreshing(true);
    setDataError(null);

    try {
      const [listingsRes, ordersRes] = await Promise.all([
        listingsApi.all({ farmer_id: user.id }),
        ordersApi.all({ farmer_id: user.id }),
      ]);
      setListings(listingsRes.items);
      setOrders(ordersRes.items);
      setSessionExpired(false);
      void refreshNotifications();
    } catch (err) {
      if (isUnauthorizedApiError(err)) {
        setSessionExpired(true);
      }
      setDataError(getReadableApiError(err));
    } finally {
      setIsLoadingData(false);
      setIsRefreshing(false);
    }
  }, [refreshNotifications, user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    void (async () => {
      try {
        const [listingsRes, ordersRes] = await Promise.all([
          listingsApi.all({ farmer_id: user.id }),
          ordersApi.all({ farmer_id: user.id }),
        ]);
        if (cancelled) return;
        setListings(listingsRes.items);
        setOrders(ordersRes.items);
        setDataError(null);
        setSessionExpired(false);
      } catch (err) {
        if (cancelled) return;
        if (isUnauthorizedApiError(err)) {
          setSessionExpired(true);
        }
        setDataError(getReadableApiError(err));
      } finally {
        if (!cancelled) {
          setIsLoadingData(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  const listingsById = useMemo(() => {
    const map: Record<string, Listing> = {};
    for (const item of listings) {
      map[item.id] = item;
    }
    return map;
  }, [listings]);

  const ordersCountByListing = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const order of orders) {
      counts[order.listing_id] = (counts[order.listing_id] ?? 0) + 1;
    }
    return counts;
  }, [orders]);

  const availableListings = useMemo(
    () => listings.filter((l) => l.status === "available" && l.quantity > 0 && (getDaysUntilExpiry(l.expiry_date) ?? -1) >= 0),
    [listings],
  );

  const urgentListings = useMemo(
    () =>
      availableListings.filter((l) => {
        const days = getDaysUntilExpiry(l.expiry_date);
        return days !== null && days >= 0 && days <= 3;
      }),
    [availableListings],
  );

  const activeInventoryValue = useMemo(
    () =>
      availableListings.reduce(
        (sum, item) => sum + item.quantity * item.price_per_unit,
        0,
      ),
    [availableListings],
  );

  const pendingOrders = useMemo(
    () => orders.filter((o) => o.status === "pending"),
    [orders],
  );

  const completedRevenue = useMemo(
    () =>
      orders
        .filter((o) => o.status === "completed")
        .reduce((sum, o) => sum + o.total_price, 0),
    [orders],
  );

  const fullName =
    profile?.full_name ||
    (typeof user?.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name
      : "Farmer Account");
  const orgName =
    profile?.organization_name ||
    (typeof user?.user_metadata?.organization_name === "string"
      ? user.user_metadata.organization_name
      : null);
  const location =
    profile?.location ||
    (typeof user?.user_metadata?.location === "string"
      ? user.user_metadata.location
      : "");

  const navItems: Array<DashboardNavItem<FarmerTab>> = [
    {
      id: "overview",
      label: "Overview",
      description: "Live harvest supply, rescue urgency, and incoming orders.",
      icon: LayoutDashboard,
    },
    {
      id: "create",
      label: "Create Listing",
      description: "Publish a surplus produce lot with AI description support.",
      icon: PackagePlus,
    },
    {
      id: "listings",
      label: "My Listings",
      description: "Manage prices, quantities, freshness windows, and statuses.",
      icon: Package,
      badge: listings.length,
    },
    {
      id: "matching",
      label: "Buyer Matching",
      description: "Transparent rule-based buyer recommendations for your lots.",
      icon: Sparkles,
    },
    {
      id: "orders",
      label: "Incoming Orders",
      description: "Confirm purchase requests and track fulfillment status.",
      icon: ClipboardList,
      badge: pendingOrders.length,
    },
    {
      id: "assistant",
      label: "AI Assistant",
      description: "Ask FarmRescue AI about market supply, pricing, or matching.",
      icon: MessageSquareText,
    },
    {
      id: "profile",
      label: "Farmer Profile",
      description: "Update your farm location, coordinates, and contact details.",
      icon: UserCheck,
    },
  ];

  return (
    <DashboardShell
      workspaceLabel="Farmer Workspace"
      workspaceTitle={orgName || fullName}
      workspaceSubtitle={location || user?.email || "Agricultural Producer"}
      roleAccent="emerald"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={selectTab}
      onRefresh={() => void refreshFarmerData()}
      isRefreshing={isRefreshing}
      headerAction={
        activeTab !== "create" ? (
          <button
            type="button"
            onClick={() => selectTab("create")}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-800"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Listing</span>
          </button>
        ) : null
      }
    >
      {bannerSuccess ? (
        <SuccessAlert
          message={bannerSuccess}
          onDismiss={() => setBannerSuccess(null)}
        />
      ) : null}

      {dataError ? (
        <ErrorAlert
          message={dataError}
          isSessionExpired={sessionExpired}
          onReauthenticate={() => void handleReauthenticate()}
          onRetry={() => void refreshFarmerData()}
        />
      ) : null}

      {isLoadingData ? (
        <LoadingState label="Loading your listings and orders…" />
      ) : (
        <>
          {activeTab === "overview" ? (
            <div className="space-y-6">
              {/* Action Priority Callout */}
              {pendingOrders.length > 0 || urgentListings.length > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-amber-300 bg-amber-50/80 px-5 py-4 text-sm text-amber-950">
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-bold">Action Needed Today</p>
                      <p className="text-xs text-amber-900">
                        {pendingOrders.length > 0
                          ? `${pendingOrders.length} incoming ${pendingOrders.length === 1 ? "order awaits" : "orders await"} confirmation. `
                          : ""}
                        {urgentListings.length > 0
                          ? `${urgentListings.length} available ${urgentListings.length === 1 ? "lot expires" : "lots expire"} within 3 days.`
                          : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {pendingOrders.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => selectTab("orders")}
                        className="inline-flex min-h-9 items-center gap-1 rounded-xl bg-amber-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                      >
                        <span>Review orders</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                    {urgentListings.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMatchListingId(urgentListings[0].id);
                          selectTab("matching");
                        }}
                        className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Match urgent lot</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  label="Available Lots"
                  value={availableListings.length}
                  hint={`${formatCurrency(activeInventoryValue)} active value`}
                  icon={<Sprout className="h-5 w-5" aria-hidden="true" />}
                  accent="emerald"
                />
                <StatCard
                  label="Expiring Soon (<=3d)"
                  value={urgentListings.length}
                  hint="High rescue urgency"
                  icon={<AlertTriangle className="h-5 w-5" aria-hidden="true" />}
                  accent="amber"
                />
                <StatCard
                  label="Pending Orders"
                  value={pendingOrders.length}
                  hint={`${orders.length} total orders`}
                  icon={<ClipboardList className="h-5 w-5" aria-hidden="true" />}
                  accent="emerald"
                />
                <StatCard
                  label="Completed Value"
                  value={formatCurrency(completedRevenue)}
                  hint={`${orders.filter((o) => o.status === "completed").length} completed orders`}
                  icon={<Package className="h-5 w-5" aria-hidden="true" />}
                  accent="slate"
                />
              </div>

              <div className="grid gap-6 xl:grid-cols-2">
                {/* Urgent Lots */}
                <section className="rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">
                      Recent &amp; Urgent Crop Lots
                    </h2>
                    <button
                      type="button"
                      onClick={() => selectTab("listings")}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      View all ({listings.length})
                    </button>
                  </div>

                  {listings.length === 0 ? (
                    <div className="py-6">
                      <EmptyState
                        title="No surplus lots listed"
                        description="Publish a surplus crop lot so nearby buyers can discover and request pickup."
                        action={
                          <button
                            type="button"
                            onClick={() => selectTab("create")}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Create listing</span>
                          </button>
                        }
                      />
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {listings.slice(0, 5).map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                        >
                          <div>
                            <p className="text-sm font-bold text-slate-900">
                              {item.crop_name}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {formatNumber(item.quantity)} {item.unit} &bull;{" "}
                              {formatCurrency(item.price_per_unit)}/{item.unit} &bull; Exp{" "}
                              {formatDate(item.expiry_date)}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <UrgencyBadge expiryDate={item.expiry_date} />
                            <ListingStatusBadge status={item.status} />
                            <button
                              type="button"
                              onClick={() => {
                                setMatchListingId(item.id);
                                selectTab("matching");
                              }}
                              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                            >
                              Match
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Recent Incoming Orders */}
                <section className="rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">
                      Recent Incoming Orders
                    </h2>
                    <button
                      type="button"
                      onClick={() => selectTab("orders")}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      Manage orders ({orders.length})
                    </button>
                  </div>

                  {orders.length === 0 ? (
                    <div className="py-6">
                      <EmptyState
                        title="No orders received yet"
                        description="Incoming buyer purchase requests will appear here as soon as buyers place orders."
                      />
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {orders.slice(0, 5).map((order) => (
                        <li
                          key={order.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                        >
                          <div>
                            <p className="text-sm font-bold text-slate-900">
                              {(order.listing_snapshot ?? listingsById[order.listing_id])?.crop_name ??
                                `Order #${order.id.slice(0, 8)}`}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {formatNumber(order.quantity)}{" "}
                              {(order.listing_snapshot ?? listingsById[order.listing_id])?.unit ?? "units"} &bull;{" "}
                              {formatCurrency(order.total_price)} &bull; Pickup{" "}
                              {formatDate(order.pickup_date)}
                            </p>
                          </div>
                          <OrderStatusBadge status={order.status} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              <BackendStatusBadge />
            </div>
          ) : null}

          {activeTab === "create" && user ? (
            <div className="rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-sm sm:p-7">
              <ListingForm
                farmerId={user.id}
                defaultLocation={location}
                defaultLatitude={profile?.latitude ?? null}
                defaultLongitude={profile?.longitude ?? null}
                onSessionExpired={handleSessionExpired}
                onSuccess={async (created) => {
                  await refreshFarmerData();
                  setBannerSuccess(
                    `Published "${created.crop_name}" (${formatNumber(created.quantity)} ${created.unit}).`,
                  );
                  selectTab("listings");
                }}
              />
            </div>
          ) : null}

          {activeTab === "listings" && user ? (
            <FarmerListingsManager
              farmerId={user.id}
              listings={listings}
              ordersCountByListing={ordersCountByListing}
              defaultLocation={location}
              defaultLatitude={profile?.latitude ?? null}
              defaultLongitude={profile?.longitude ?? null}
              onListingsChanged={() => refreshFarmerData()}
              onCreateClick={() => selectTab("create")}
              onMatchBuyers={(listingId) => {
                setMatchListingId(listingId);
                selectTab("matching");
              }}
              onSessionExpired={handleSessionExpired}
            />
          ) : null}

          {activeTab === "matching" ? (
            <FarmerMatchingPanel
              listings={listings}
              initialListingId={matchListingId}
              onSessionExpired={handleSessionExpired}
            />
          ) : null}

          {activeTab === "orders" ? (
            <FarmerOrdersPanel
              orders={orders}
              listingsById={listingsById}
              onOrdersChanged={() => refreshFarmerData()}
              onSessionExpired={handleSessionExpired}
            />
          ) : null}

          {activeTab === "assistant" ? (
            <AiAssistantWidget roleContext="farmer" />
          ) : null}

          {activeTab === "profile" ? <ProfileEditor expectedRole="farmer" /> : null}
        </>
      )}
    </DashboardShell>
  );
}

export default function FarmerDashboardPage() {
  return (
    <AuthGuard allowedRoles={["farmer", "admin"]}>
      <Suspense
        fallback={
          <div className="flex min-h-[55vh] items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
          </div>
        }
      >
        <FarmerDashboardContent />
      </Suspense>
    </AuthGuard>
  );
}
