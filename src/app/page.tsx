"use client";

import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  IndianRupee,
  Layers,
  Leaf,
  MapPin,
  PackageCheck,
  Scale,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sprout,
  Store,
  Tractor,
  Truck,
  Users,
} from "lucide-react";
import { LiveMarketplacePreview } from "@/components/landing/LiveMarketplacePreview";
import { MatchingSimulatorCard } from "@/components/landing/MatchingSimulatorCard";
import { useAuth } from "@/components/providers/AuthProvider";
import { BackendStatusBadge } from "@/components/ui/BackendStatusBadge";

const HOW_IT_WORKS_STEPS = [
  {
    step: "01",
    title: "Farmers list surplus produce",
    description:
      "Growers publish unsold or time-sensitive harvests with crop weight in kg, farm pickup city, per-kg INR pricing, and freshness expiry dates—with optional Gemini AI description drafting.",
    icon: Sprout,
    accentClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  {
    step: "02",
    title: "AI identifies suitable nearby buyers",
    description:
      "Our rule-based matching engine ranks regional buyers and crop lots across Location proximity (35%), Quantity alignment (30%), Freshness urgency (20%), and Price compatibility (15%).",
    icon: Scale,
    accentClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  {
    step: "03",
    title: "Buyers purchase fresh produce before it goes to waste",
    description:
      "Restaurants, retailers, wholesalers, and food processors inspect available lots, place direct pickup orders, and track fulfillment from confirmation to completion.",
    icon: Truck,
    accentClass: "border-teal-200 bg-teal-50 text-teal-800",
  },
];

const SCORING_FACTORS = [
  {
    title: "Location proximity",
    weight: "35%",
    description:
      "Prioritizes short farm-to-buyer transport corridors using GPS coordinates when available or regional city matching.",
    icon: MapPin,
    barWidth: "35%",
  },
  {
    title: "Quantity alignment",
    weight: "30%",
    description:
      "Matches available kg harvest volume against buyer order capacity so commercial kitchens and wholesalers get usable batch sizes.",
    icon: Layers,
    barWidth: "30%",
  },
  {
    title: "Freshness urgency",
    weight: "20%",
    description:
      "Elevates crops closer to their harvest freshness deadline so perishable produce is rescued first.",
    icon: Clock,
    barWidth: "20%",
  },
  {
    title: "Price compatibility",
    weight: "15%",
    description:
      "Compares the farmer's per-kg ₹ asking price with the buyer's target sourcing ceiling for sustainable unit economics.",
    icon: IndianRupee,
    barWidth: "15%",
  },
];

const FARMER_CAPABILITIES = [
  {
    label: "Manage produce listings",
    detail: "Create, edit, pause, or close surplus harvest lots in kg and INR.",
    icon: ClipboardList,
  },
  {
    label: "View interested buyers",
    detail: "Discover compatible restaurants, retailers, wholesalers, and processors.",
    icon: Users,
  },
  {
    label: "Track orders",
    detail: "Confirm requests and step through ready-for-pickup and completion.",
    icon: PackageCheck,
  },
  {
    label: "Monitor surplus inventory",
    detail: "Keep perishable stock visibility clear across active and reserved lots.",
    icon: BarChart3,
  },
];

const BUYER_CAPABILITIES = [
  {
    label: "Discover available crops",
    detail: "Filter real-time produce listings by city, crop type, kg volume, and ₹/kg.",
    icon: Search,
  },
  {
    label: "View AI recommendations",
    detail: "See transparent 35 / 30 / 20 / 15 fit scores with factor-by-factor reasoning.",
    icon: Sparkles,
  },
  {
    label: "Place orders",
    detail: "Submit pickup dates and order quantities directly to verified farmers.",
    icon: ShoppingBag,
  },
  {
    label: "Track purchases",
    detail: "Follow live farmer order confirmations, pickup status, and order history.",
    icon: Truck,
  },
];

const PLATFORM_BENEFITS = [
  {
    title: "Reduced agricultural food waste",
    description:
      "Urgency-weighted discovery helps route short-shelf-life harvests into active kitchens, retail shelves, and processing units before spoilage.",
    icon: Leaf,
  },
  {
    title: "Better market access for farmers",
    description:
      "Direct digital visibility connects growers with commercial buyers beyond traditional intermediaries, preserving farm-gate value in INR.",
    icon: Tractor,
  },
  {
    title: "Fresh local produce for businesses",
    description:
      "Restaurants, grocers, wholesalers, and food processors source freshly harvested regional crops with clear lot quantities and pickup schedules.",
    icon: Store,
  },
  {
    title: "Transparent AI-powered matching",
    description:
      "Every recommendation exposes its deterministic 35/30/20/15 score breakdown alongside optional Gemini AI assistance for clear decisions.",
    icon: ShieldCheck,
  },
];

export default function HomePage() {
  const { user, role, isLoading, isConfigured, configIssue } = useAuth();

  const farmerCtaHref =
    user && role === "farmer"
      ? "/dashboard/farmer?tab=create"
      : "/signup?role=farmer";
  const buyerCtaHref =
    user && role === "buyer" ? "/dashboard/buyer" : "/signup?role=buyer";

  return (
    <div>
      {/* Hero Section */}
      <section className="bg-harvest-mesh border-b border-emerald-950/10 py-12 sm:py-16 lg:py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:gap-12">
          <div className="space-y-6 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-700/20 bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 shadow-xs">
              <Leaf className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>AI-Powered Agricultural Surplus Marketplace</span>
            </div>

            <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl lg:leading-[1.12]">
              Turn Perishable Farm Surplus Into{" "}
              <span className="text-emerald-700">Fresh Local Supply.</span>
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
              Connect farmers with nearby restaurants, retailers, wholesalers
              and food processors. Rescue surplus produce through intelligent,
              transparent AI-powered matching.
            </p>

            {/* Primary CTAs */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href={farmerCtaHref}
                className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800"
              >
                <Tractor className="h-4 w-4" aria-hidden="true" />
                <span>List Surplus as Farmer</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>

              <Link
                href={buyerCtaHref}
                className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-emerald-700/25 bg-white px-5 py-3 text-sm font-semibold text-emerald-900 shadow-xs transition-colors hover:bg-emerald-50"
              >
                <Building2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>Source Produce as Buyer</span>
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 text-sm">
              <a
                href="#live-marketplace"
                className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 underline-offset-4 hover:text-emerald-950 hover:underline"
              >
                <span>Explore Live Marketplace</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>

              {!isLoading && user ? (
                <Link
                  href={role === "buyer" ? "/dashboard/buyer" : "/dashboard/farmer"}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-200"
                >
                  <span>
                    Signed in as {role ?? "member"} — Open Dashboard
                  </span>
                </Link>
              ) : null}
            </div>

            {!isConfigured && configIssue ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                Auth setup note: {configIssue} Live marketplace browsing still
                connects to the backend API.
              </p>
            ) : null}

            {/* Clean ground-truth highlights strip */}
            <div className="grid grid-cols-2 gap-3 border-t border-emerald-950/10 pt-5 sm:grid-cols-3">
              <div className="rounded-2xl border border-emerald-950/10 bg-white/80 px-3.5 py-2.5">
                <p className="text-xs font-bold text-emerald-800">35 / 30 / 20 / 15</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Explainable match weights
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-950/10 bg-white/80 px-3.5 py-2.5">
                <p className="text-xs font-bold text-emerald-800">₹ INR &amp; kg</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Indian mandi-ready units
                </p>
              </div>
              <div className="col-span-2 rounded-2xl border border-emerald-950/10 bg-white/80 px-3.5 py-2.5 sm:col-span-1">
                <p className="text-xs font-bold text-emerald-800">Gemini AI</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Listing copy &amp; buyer assistant
                </p>
              </div>
            </div>
          </div>

          {/* Agricultural Visual Showcase */}
          <div className="lg:col-span-6">
            <div className="relative overflow-hidden rounded-3xl border border-emerald-950/10 bg-white p-2.5 shadow-xl shadow-emerald-950/10">
              <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-emerald-950/5">
                <Image
                  src="/images/hero-harvest.jpg"
                  alt="Indian farmer inspecting fresh crates of harvested surplus tomatoes, capsicums, leafy greens, and red onions ready for local commercial supply"
                  width={1200}
                  height={900}
                  priority
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  className="h-full w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/75 via-slate-950/25 to-transparent p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-white">
                    <div>
                      <p className="text-xs font-semibold tracking-wide text-emerald-200 uppercase">
                        Farm-to-Market Recovery
                      </p>
                      <p className="mt-0.5 text-sm font-semibold sm:text-base">
                        Direct farm pickup for time-sensitive regional harvests
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur-sm">
                      <CheckCircle2
                        className="h-3.5 w-3.5 text-emerald-300"
                        aria-hidden="true"
                      />
                      Verified Supply Flow
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Marketplace Section */}
      <LiveMarketplacePreview />

      {/* How It Works Section */}
      <section
        id="how-it-works"
        className="scroll-mt-20 border-b border-emerald-950/10 bg-[#fafaf7] py-14 sm:py-18"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1 text-xs font-semibold text-emerald-800">
              <Sprout className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>How It Works</span>
            </span>
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              From surplus farm harvest to local commercial kitchen in three steps
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 sm:text-base">
              Built for speed when crops are perishable: clear unit quantities,
              regional discovery, and direct fulfillment tracking.
            </p>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {HOW_IT_WORKS_STEPS.map((item) => {
              const Icon = item.icon;
              return (
                <article
                  key={item.step}
                  className="group relative flex flex-col rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-xs transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`flex h-12 w-12 items-center justify-center rounded-2xl border ${item.accentClass}`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="text-xs font-extrabold tracking-widest text-slate-400">
                      STEP {item.step}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-bold text-slate-900">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {item.description}
                  </p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* AI Matching Engine Technology Highlight */}
      <section
        id="ai-matching"
        className="scroll-mt-20 border-b border-emerald-950/10 bg-white py-14 sm:py-18"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left column: Transparent 35/30/20/15 weights breakdown */}
            <div className="space-y-6 lg:col-span-5">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                  <Scale className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>AI Matching Engine</span>
                </span>
                <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                  Transparent 0–100 scoring with explainable rules
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 sm:text-base">
                  Instead of an opaque recommendation feed, FarmRescue AI
                  computes a weighted score out of 100 from four agricultural
                  logistics signals and explains every point.
                </p>
              </div>

              <div className="space-y-3.5">
                {SCORING_FACTORS.map((factor) => {
                  const Icon = factor.icon;
                  return (
                    <div
                      key={factor.title}
                      className="rounded-2xl border border-emerald-950/10 bg-[#fafaf7] p-4 transition-colors hover:bg-emerald-50/40"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <h3 className="text-sm font-bold text-slate-900">
                            {factor.title}
                          </h3>
                        </div>
                        <span className="rounded-full bg-emerald-700 px-2.5 py-0.5 text-xs font-bold text-white tabular-nums">
                          {factor.weight}
                        </span>
                      </div>

                      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-emerald-100">
                        <div
                          className="h-full rounded-full bg-emerald-700"
                          style={{ width: factor.barWidth }}
                        />
                      </div>

                      <p className="mt-2 text-xs leading-relaxed text-slate-600">
                        {factor.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right column: Live Matching API Evaluator */}
            <div className="lg:col-span-7">
              <MatchingSimulatorCard />
            </div>
          </div>
        </div>
      </section>

      {/* Dashboard Preview Section */}
      <section
        id="dashboards"
        className="scroll-mt-20 border-b border-emerald-950/10 bg-[#fafaf7] py-14 sm:py-18"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1 text-xs font-semibold text-emerald-800">
              <Layers className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>Role-Dedicated Workspaces</span>
            </span>
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Tailored dashboards for growers and commercial buyers
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 sm:text-base">
              Every account enters a purpose-built workspace protected by
              Supabase role authentication.
            </p>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-2">
            {/* Farmer Dashboard Preview */}
            <article className="flex flex-col justify-between overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-sm">
              <div>
                <div className="flex items-center justify-between border-b border-emerald-100 bg-emerald-50/70 px-6 py-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-700 text-white">
                      <Tractor className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">
                        Farmer Dashboard
                      </h3>
                      <p className="text-xs text-slate-600">
                        Harvest listing &amp; fulfillment hub
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full border border-emerald-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Seller Workspace
                  </span>
                </div>

                {/* Mini visual workspace preview grid */}
                <div className="grid gap-3 p-6 sm:grid-cols-2">
                  {FARMER_CAPABILITIES.map((cap) => {
                    const Icon = cap.icon;
                    return (
                      <div
                        key={cap.label}
                        className="rounded-2xl border border-slate-200/80 bg-[#fafaf7] p-3.5"
                      >
                        <div className="flex items-center gap-2">
                          <Icon
                            className="h-4 w-4 text-emerald-700"
                            aria-hidden="true"
                          />
                          <h4 className="text-xs font-bold text-slate-900">
                            {cap.label}
                          </h4>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                          {cap.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-4">
                <span className="text-xs text-slate-600">
                  Includes Gemini AI description helper &amp; assistant
                </span>
                <Link
                  href={
                    user && role === "farmer"
                      ? "/dashboard/farmer"
                      : "/signup?role=farmer"
                  }
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
                >
                  <span>
                    {user && role === "farmer"
                      ? "Open Farmer Dashboard"
                      : "Register as Farmer"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </article>

            {/* Buyer Dashboard Preview */}
            <article className="flex flex-col justify-between overflow-hidden rounded-3xl border border-amber-200 bg-white shadow-sm">
              <div>
                <div className="flex items-center justify-between border-b border-amber-100 bg-amber-50/70 px-6 py-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-600 text-white">
                      <Building2 className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">
                        Buyer Dashboard
                      </h3>
                      <p className="text-xs text-slate-600">
                        Sourcing, AI matching &amp; purchase orders
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                    Buyer Workspace
                  </span>
                </div>

                {/* Mini visual workspace preview grid */}
                <div className="grid gap-3 p-6 sm:grid-cols-2">
                  {BUYER_CAPABILITIES.map((cap) => {
                    const Icon = cap.icon;
                    return (
                      <div
                        key={cap.label}
                        className="rounded-2xl border border-slate-200/80 bg-[#fafaf7] p-3.5"
                      >
                        <div className="flex items-center gap-2">
                          <Icon
                            className="h-4 w-4 text-amber-700"
                            aria-hidden="true"
                          />
                          <h4 className="text-xs font-bold text-slate-900">
                            {cap.label}
                          </h4>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                          {cap.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-4">
                <span className="text-xs text-slate-600">
                  Built for restaurants, retailers, wholesalers &amp; processors
                </span>
                <Link
                  href={
                    user && role === "buyer"
                      ? "/dashboard/buyer"
                      : "/signup?role=buyer"
                  }
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-700"
                >
                  <span>
                    {user && role === "buyer"
                      ? "Open Buyer Dashboard"
                      : "Register as Buyer"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Trust and Platform Benefits Section */}
      <section id="benefits" className="bg-white py-14 sm:py-18">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                <ShieldCheck
                  className="h-3.5 w-3.5 text-emerald-700"
                  aria-hidden="true"
                />
                <span>Why FarmRescue AI</span>
              </span>
              <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                Designed around real agricultural logistics and trust
              </h2>
            </div>
          </div>

          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {PLATFORM_BENEFITS.map((benefit) => {
              const Icon = benefit.icon;
              return (
                <article
                  key={benefit.title}
                  className="rounded-3xl border border-emerald-950/10 bg-[#fafaf7] p-6 transition-all duration-300 hover:border-emerald-300 hover:bg-white hover:shadow-md"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-base font-bold text-slate-900">
                    {benefit.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-sm">
                    {benefit.description}
                  </p>
                </article>
              );
            })}
          </div>

          {/* Live Platform Connectivity */}
          <div className="mt-10">
            <BackendStatusBadge />
          </div>
        </div>
      </section>
    </div>
  );
}
