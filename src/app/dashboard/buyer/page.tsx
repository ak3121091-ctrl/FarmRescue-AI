"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  ClipboardList,
  LayoutDashboard,
  Loader2,
  MapPin,
  MessageSquareText,
  PackageCheck,
  ShoppingBasket,
  Sparkles,
  Truck,
  UserCheck,
} from "lucide-react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { BuyerMarketplacePanel } from "@/components/buyer/BuyerMarketplacePanel";
import { BuyerMatchingPanel } from "@/components/buyer/BuyerMatchingPanel";
import { BuyerOrdersPanel } from "@/components/buyer/BuyerOrdersPanel";
import { ListingDetailOrderModal } from "@/components/buyer/ListingDetailOrderModal";
import { AiAssistantWidget } from "@/components/dashboard/AiAssistantWidget";
import {
  DashboardShell,
  type DashboardNavItem,
} from "@/components/dashboard/DashboardShell";
import { ProfileEditor } from "@/components/dashboard/ProfileEditor";
import { StatCard } from "@/components/dashboard/StatCard";
import { useAuth } from "@/components/providers/AuthProvider";
import { useNotifications } from "@/components/providers/NotificationProvider";
import { BackendStatusBadge } from "@/components/ui/BackendStatusBadge";
import {
  EmptyState,
  ErrorAlert,
  LoadingState,
  SuccessAlert,
} from "@/components/ui/FeedbackBanner";
import { OrderStatusBadge, UrgencyBadge } from "@/components/ui/StatusBadge";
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

type BuyerTab =
  | "overview"
  | "marketplace"
  | "matching"
  | "orders"
  | "assistant"
  | "profile";

const VALID_TABS = new Set<BuyerTab>([
  "overview",
  "marketplace",
  "matching",
  "orders",
  "assistant",
  "profile",
]);

function BuyerDashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, profile, signOut } = useAuth();
  const { refreshNotifications } = useNotifications();

  const tabParam = searchParams.get("tab") as BuyerTab | null;
  const deepLinkedListingId = searchParams.get("listingId");
  const activeTab: BuyerTab =
    tabParam && VALID_TABS.has(tabParam) ? tabParam : "overview";

  const [availableListings, setAvailableListings] = useState<Listing[]>([]);
  const [orderedListingsMap, setOrderedListingsMap] = useState<Record<string, Listing>>({});
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedListing, setSelectedListing] = useState<Listing | null>(null);
  const [fetchedDeepLinkedListing, setFetchedDeepLinkedListing] =
    useState<Listing | null>(null);

  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const selectTab = useCallback(
    (nextTab: BuyerTab) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("tab", nextTab);
      params.delete("listingId");
      router.replace(`/dashboard/buyer?${params.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const clearDeepLinkedListingParam = useCallback(() => {
    if (!searchParams.has("listingId")) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("listingId");
    router.replace(`/dashboard/buyer?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);

  const handleSessionExpired = useCallback(() => {
    setSessionExpired(true);
  }, []);

  const handleReauthenticate = useCallback(async () => {
    await signOut();
    router.replace("/login?next=%2Fdashboard%2Fbuyer");
  }, [router, signOut]);

  const hydrateMissingOrderListings = useCallback(
    async (avail: Listing[], fetchedOrders: Order[]): Promise<Record<string, Listing>> => {
      const availIds = new Set(avail.map((l) => l.id));
      const missingIds = Array.from(
        new Set(
          fetchedOrders
            .map((o) => o.listing_id)
            .filter((id) => Boolean(id) && !availIds.has(id)),
        ),
      );
      if (missingIds.length === 0) return {};

      const settled = await Promise.allSettled(
        missingIds.slice(0, 25).map((id) => listingsApi.get(id)),
      );
      const extraMap: Record<string, Listing> = {};
      for (const res of settled) {
        if (res.status === "fulfilled" && res.value) {
          extraMap[res.value.id] = res.value;
        }
      }
      return extraMap;
    },
    [],
  );

  const refreshBuyerData = useCallback(async () => {
    if (!user) return;
    setIsRefreshing(true);
    setDataError(null);

    try {
      const [listingsRes, ordersRes] = await Promise.all([
        listingsApi.list({ status: "available", limit: 100 }),
        ordersApi.list({ buyer_id: user.id, limit: 100 }),
      ]);
      const extraMap = await hydrateMissingOrderListings(
        listingsRes.items,
        ordersRes.items,
      );
      setAvailableListings(listingsRes.items);
      setOrders(ordersRes.items);
      setOrderedListingsMap(extraMap);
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
  }, [hydrateMissingOrderListings, refreshNotifications, user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    void (async () => {
      try {
        const [listingsRes, ordersRes] = await Promise.all([
          listingsApi.list({ status: "available", limit: 100 }),
          ordersApi.list({ buyer_id: user.id, limit: 100 }),
        ]);
        const extraMap = await hydrateMissingOrderListings(
          listingsRes.items,
          ordersRes.items,
        );
        if (cancelled) return;
        setAvailableListings(listingsRes.items);
        setOrders(ordersRes.items);
        setOrderedListingsMap(extraMap);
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
  }, [hydrateMissingOrderListings, user]);

  // Fetch deep-linked listing from landing page only if not already in availableListings
  useEffect(() => {
    if (!deepLinkedListingId || isLoadingData) return;
    if (availableListings.some((l) => l.id === deepLinkedListingId)) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const fetched = await listingsApi.get(deepLinkedListingId);
        if (!cancelled) {
          setFetchedDeepLinkedListing(fetched);
        }
      } catch {
        // Ignore invalid/deleted listingId deep link
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [availableListings, deepLinkedListingId, isLoadingData]);

  const activeModalListing = useMemo(() => {
    if (selectedListing) return selectedListing;
    if (!deepLinkedListingId || isLoadingData) return null;
    return (
      availableListings.find((l) => l.id === deepLinkedListingId) ??
      (fetchedDeepLinkedListing?.id === deepLinkedListingId
        ? fetchedDeepLinkedListing
        : null)
    );
  }, [
    availableListings,
    deepLinkedListingId,
    fetchedDeepLinkedListing,
    isLoadingData,
    selectedListing,
  ]);

  const listingsById = useMemo(() => {
    const map: Record<string, Listing> = { ...orderedListingsMap };
    for (const item of availableListings) {
      map[item.id] = item;
    }
    return map;
  }, [availableListings, orderedListingsMap]);

  const urgentListings = useMemo(
    () =>
      availableListings.filter((l) => {
        const days = getDaysUntilExpiry(l.expiry_date);
        return days !== null && days >= 0 && days <= 3;
      }),
    [availableListings],
  );

  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === "pending" ||
          o.status === "confirmed" ||
          o.status === "ready_for_pickup",
      ),
    [orders],
  );

  const readyForPickupOrders = useMemo(
    () => orders.filter((o) => o.status === "ready_for_pickup"),
    [orders],
  );

  const completedOrders = useMemo(
    () => orders.filter((o) => o.status === "completed"),
    [orders],
  );

  const fullName =
    profile?.full_name ||
    (typeof user?.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name
      : "Buyer Account");
  const orgName =
    profile?.organization_name ||
    (typeof user?.user_metadata?.organization_name === "string"
      ? user.user_metadata.organization_name
      : null);
  const buyerType =
    profile?.buyer_type ||
    (typeof user?.user_metadata?.buyer_type === "string"
      ? user.user_metadata.buyer_type
      : null);
  const location =
    profile?.location ||
    (typeof user?.user_metadata?.location === "string"
      ? user.user_metadata.location
      : "");

  const navItems: Array<DashboardNavItem<BuyerTab>> = [
    {
      id: "overview",
      label: "Overview",
      description:
        "Live available supply, urgent rescue opportunities, and order activity.",
      icon: LayoutDashboard,
    },
    {
      id: "marketplace",
      label: "Marketplace",
      description:
        "Search and filter available surplus crop lots from nearby farms.",
      icon: ShoppingBasket,
      badge: availableListings.length,
    },
    {
      id: "matching",
      label: "Smart Matching",
      description:
        "Ranked surplus produce matches scored by location, quantity, urgency & price.",
      icon: Sparkles,
    },
    {
      id: "orders",
      label: "My Orders",
      description:
        "Track purchase requests from pending through pickup completion.",
      icon: ClipboardList,
      badge: activeOrders.length,
    },
    {
      id: "assistant",
      label: "AI Assistant",
      description:
        "Ask questions grounded in live available FarmRescue AI listings.",
      icon: MessageSquareText,
    },
    {
      id: "profile",
      label: "Buyer Profile",
      description:
        "Manage organization details, buyer type, and matching preferences.",
      icon: UserCheck,
    },
  ];

  return (
    <DashboardShell
      workspaceLabel={
        buyerType ? `Buyer • ${buyerType.replace("_", " ")}` : "Buyer Workspace"
      }
      workspaceTitle={orgName || fullName}
      workspaceSubtitle={location || user?.email || "Commercial Buyer"}
      roleAccent="amber"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={selectTab}
      onRefresh={() => void refreshBuyerData()}
      isRefreshing={isRefreshing}
      headerAction={
        activeTab !== "marketplace" ? (
          <button
            type="button"
            onClick={() => selectTab("marketplace")}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-800"
          >
            <ShoppingBasket className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Browse Marketplace</span>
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
          onRetry={() => void refreshBuyerData()}
        />
      ) : null}

      {isLoadingData ? (
        <LoadingState label="Loading live marketplace listings and orders…" />
      ) : (
        <>
          {activeTab === "overview" ? (
            <div className="space-y-6">
              {/* Ready for pickup / Urgent callout */}
              {readyForPickupOrders.length > 0 || urgentListings.length > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-emerald-200 bg-emerald-50/70 px-5 py-4 text-sm text-emerald-950">
                  <div className="flex items-start gap-3">
                    <Truck
                      className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-bold">Live Rescue Updates</p>
                      <p className="text-xs text-emerald-900">
                        {readyForPickupOrders.length > 0
                          ? `${readyForPickupOrders.length} ${readyForPickupOrders.length === 1 ? "order is" : "orders are"} ready for pickup. `
                          : ""}
                        {urgentListings.length > 0
                          ? `${urgentListings.length} urgent surplus ${urgentListings.length === 1 ? "lot expires" : "lots expire"} within 3 days.`
                          : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {readyForPickupOrders.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => selectTab("orders")}
                        className="inline-flex min-h-9 items-center gap-1 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <span>Track pickups</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => selectTab("matching")}
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Smart Matching</span>
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  label="Available Listings"
                  value={availableListings.length}
                  hint="Live surplus crops"
                  icon={<ShoppingBasket className="h-5 w-5" aria-hidden="true" />}
                  accent="emerald"
                />
                <StatCard
                  label="Urgent Rescues (<=3d)"
                  value={urgentListings.length}
                  hint="Priority freshness window"
                  icon={<AlertTriangle className="h-5 w-5" aria-hidden="true" />}
                  accent="amber"
                />
                <StatCard
                  label="Active Orders"
                  value={activeOrders.length}
                  hint="Pending, confirmed, or ready"
                  icon={<ClipboardList className="h-5 w-5" aria-hidden="true" />}
                  accent="emerald"
                />
                <StatCard
                  label="Completed Rescues"
                  value={completedOrders.length}
                  hint={`${orders.length} total orders`}
                  icon={<PackageCheck className="h-5 w-5" aria-hidden="true" />}
                  accent="slate"
                />
              </div>

              <div className="grid gap-6 xl:grid-cols-2">
                {/* Marketplace Spotlight */}
                <section className="rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">
                      Available Surplus Spotlight
                    </h2>
                    <button
                      type="button"
                      onClick={() => selectTab("marketplace")}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      Open marketplace ({availableListings.length})
                    </button>
                  </div>

                  {availableListings.length === 0 ? (
                    <div className="py-6">
                      <EmptyState
                        title="No available listings right now"
                        description="Check back soon or refresh as farmers publish new surplus harvest lots."
                      />
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {availableListings.slice(0, 5).map((item) => (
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
                              {formatCurrency(item.price_per_unit)}/{item.unit} &bull;{" "}
                              {item.location}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <UrgencyBadge expiryDate={item.expiry_date} />
                            <button
                              type="button"
                              onClick={() => setSelectedListing(item)}
                              className="min-h-8 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                            >
                              Order
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Recent Buyer Orders */}
                <section className="rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">
                      Recent Orders
                    </h2>
                    <button
                      type="button"
                      onClick={() => selectTab("orders")}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      Track all ({orders.length})
                    </button>
                  </div>

                  {orders.length === 0 ? (
                    <div className="py-6">
                      <EmptyState
                        title="No orders placed yet"
                        description="Inspect an available crop lot and submit your first rescue purchase request."
                      />
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {orders.slice(0, 5).map((order) => {
                        const linkedListing = listingsById[order.listing_id];
                        return (
                          <li
                            key={order.id}
                            className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                          >
                            <div>
                              <p className="text-sm font-bold text-slate-900">
                                {linkedListing?.crop_name ??
                                  `Order #${order.id.slice(0, 8)}`}
                              </p>
                              <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
                                <span>
                                  {formatNumber(order.quantity)}{" "}
                                  {linkedListing?.unit ?? "units"} &bull;{" "}
                                  {formatCurrency(order.total_price)}
                                </span>
                                {linkedListing?.location ? (
                                  <span className="inline-flex items-center gap-0.5">
                                    <MapPin className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                                    {linkedListing.location}
                                  </span>
                                ) : null}
                                <span>&bull; Pickup {formatDate(order.pickup_date)}</span>
                              </p>
                            </div>
                            <OrderStatusBadge status={order.status} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>

              <BackendStatusBadge />
            </div>
          ) : null}

          {activeTab === "marketplace" ? (
            <BuyerMarketplacePanel
              initialListings={availableListings}
              onSelectListing={(listing) => setSelectedListing(listing)}
              onSessionExpired={handleSessionExpired}
            />
          ) : null}

          {activeTab === "matching" && user ? (
            <BuyerMatchingPanel
              buyerId={user.id}
              profile={profile}
              listingsById={listingsById}
              onSelectListing={(listing) => setSelectedListing(listing)}
              onSessionExpired={handleSessionExpired}
            />
          ) : null}

          {activeTab === "orders" ? (
            <BuyerOrdersPanel
              orders={orders}
              listingsById={listingsById}
              onOrdersChanged={() => refreshBuyerData()}
              onSessionExpired={handleSessionExpired}
            />
          ) : null}

          {activeTab === "assistant" ? (
            <AiAssistantWidget roleContext="buyer" />
          ) : null}

          {activeTab === "profile" ? <ProfileEditor expectedRole="buyer" /> : null}
        </>
      )}

      {/* Listing Detail + Order Modal */}
      {user ? (
        <ListingDetailOrderModal
          key={activeModalListing?.id ?? "closed"}
          listing={activeModalListing}
          buyerId={user.id}
          onClose={() => {
            setSelectedListing(null);
            setFetchedDeepLinkedListing(null);
            clearDeepLinkedListingParam();
          }}
          onSessionExpired={handleSessionExpired}
          onOrderCreated={async (createdOrder, orderedListing) => {
            setSelectedListing(null);
            setFetchedDeepLinkedListing(null);
            await refreshBuyerData();
            setBannerSuccess(
              `Order #${createdOrder.id.slice(0, 8)} submitted for ${formatNumber(createdOrder.quantity)} ${orderedListing.unit} of ${orderedListing.crop_name}.`,
            );
            selectTab("orders");
          }}
        />
      ) : null}
    </DashboardShell>
  );
}

export default function BuyerDashboardPage() {
  return (
    <AuthGuard allowedRoles={["buyer", "admin"]}>
      <Suspense
        fallback={
          <div className="flex min-h-[55vh] items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
          </div>
        }
      >
        <BuyerDashboardContent />
      </Suspense>
    </AuthGuard>
  );
}
