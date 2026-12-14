import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Sprout } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { NotificationProvider } from "@/components/providers/NotificationProvider";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#047857",
};

export const metadata: Metadata = {
  title: {
    default: "FarmRescue AI — Surplus Agricultural Marketplace",
    template: "%s | FarmRescue AI",
  },
  description:
    "Connect farmers with surplus harvest directly to nearby restaurants, retailers, wholesalers, and food processors with transparent AI matching.",
  openGraph: {
    type: "website",
    title: "FarmRescue AI — Surplus Agricultural Marketplace",
    description:
      "Rescue perishable farm surplus before harvest waste through transparent 35/30/20/15 matching.",
    siteName: "FarmRescue AI",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-[#fafaf7] text-slate-900">
        <a
          href="#main-content"
          className="visually-hidden fixed top-3 left-3 z-50 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
        >
          Skip to main content
        </a>
        <AuthProvider>
          <NotificationProvider>
            <Navbar />
            <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
              {children}
            </main>
            <footer className="border-t border-emerald-950/10 bg-white pt-12 pb-[max(3rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto max-w-7xl px-4 sm:px-6">
              <div className="grid gap-8 md:grid-cols-12">
                <div className="md:col-span-5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm">
                      <Sprout className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <p className="text-base font-bold tracking-tight text-slate-900">
                      FarmRescue <span className="text-emerald-700">AI</span>
                    </p>
                  </div>
                  <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-600">
                    An AI-powered surplus agricultural produce recovery
                    marketplace connecting farmers directly with nearby
                    restaurants, retailers, wholesalers, and food processors
                    before fresh harvests go to waste.
                  </p>
                </div>

                <div className="md:col-span-3">
                  <h2 className="text-xs font-semibold tracking-wider text-slate-900 uppercase">
                    Marketplace
                  </h2>
                  <nav
                    aria-label="Marketplace footer navigation"
                    className="mt-3 flex flex-col gap-2 text-sm text-slate-600"
                  >
                    <Link
                      href="/"
                      className="hover:text-emerald-800 hover:underline"
                    >
                      Home
                    </Link>
                    <Link
                      href="/#live-marketplace"
                      className="hover:text-emerald-800 hover:underline"
                    >
                      Live Marketplace
                    </Link>
                    <Link
                      href="/#how-it-works"
                      className="hover:text-emerald-800 hover:underline"
                    >
                      How It Works
                    </Link>
                    <Link
                      href="/#ai-matching"
                      className="hover:text-emerald-800 hover:underline"
                    >
                      AI Matching Engine
                    </Link>
                  </nav>
                </div>

                <div className="md:col-span-4">
                  <h2 className="text-xs font-semibold tracking-wider text-slate-900 uppercase">
                    Get Started
                  </h2>
                  <nav
                    aria-label="Account footer navigation"
                    className="mt-3 flex flex-col gap-2 text-sm text-slate-600"
                  >
                    <Link
                      href="/signup?role=farmer"
                      className="hover:text-emerald-800 hover:underline"
                    >
                      Farmer Sign Up — List Surplus Harvest
                    </Link>
                    <Link
                      href="/signup?role=buyer"
                      className="hover:text-emerald-800 hover:underline"
                    >
                      Buyer Sign Up — Source Local Produce
                    </Link>
                    <Link
                      href="/login"
                      className="hover:text-emerald-800 hover:underline"
                    >
                      Sign In to Existing Account
                    </Link>
                  </nav>
                </div>
              </div>

              <div className="mt-10 flex flex-col gap-2 border-t border-slate-100 pt-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
                <p>
                  FarmRescue AI — Surplus Agricultural Produce Recovery Platform
                </p>
                <p>
                  Rule-based 4-factor matching: Location 35% • Quantity 30% •
                  Freshness 20% • Price 15%
                </p>
              </div>
            </div>
          </footer>
          </NotificationProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
