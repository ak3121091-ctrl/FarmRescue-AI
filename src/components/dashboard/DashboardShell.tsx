"use client";

import type { ComponentType, ReactNode } from "react";
import { RefreshCw } from "lucide-react";

export interface DashboardNavItem<TTab extends string = string> {
  id: TTab;
  label: string;
  description?: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  badge?: number | string | null;
}

interface DashboardShellProps<TTab extends string> {
  workspaceLabel: string;
  workspaceTitle: string;
  workspaceSubtitle: string;
  roleAccent?: "emerald" | "amber";
  navItems: Array<DashboardNavItem<TTab>>;
  activeTab: TTab;
  onSelectTab: (tab: TTab) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  headerAction?: ReactNode;
  children: ReactNode;
}

export function DashboardShell<TTab extends string>({
  workspaceLabel,
  workspaceTitle,
  workspaceSubtitle,
  roleAccent = "emerald",
  navItems,
  activeTab,
  onSelectTab,
  onRefresh,
  isRefreshing = false,
  headerAction,
  children,
}: DashboardShellProps<TTab>) {
  const activeItem = navItems.find((item) => item.id === activeTab) ?? navItems[0];
  const badgeStyle =
    roleAccent === "amber"
      ? "bg-amber-100 text-amber-900"
      : "bg-emerald-100 text-emerald-800";

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* Desktop Sidebar */}
        <aside
          aria-label="Dashboard sections"
          className="hidden w-64 shrink-0 rounded-3xl border border-emerald-950/10 bg-white p-4 shadow-sm lg:sticky lg:top-20 lg:block"
        >
          <div className="border-b border-slate-100 px-2 pb-4">
            <span
              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
            >
              {workspaceLabel}
            </span>
            <p className="mt-2 truncate text-sm font-bold text-slate-900">
              {workspaceTitle}
            </p>
            <p className="truncate text-xs text-slate-500">{workspaceSubtitle}</p>
          </div>

          <nav className="mt-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex w-full items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-emerald-700 text-white shadow-sm"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-emerald-900"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? "text-emerald-100" : "text-emerald-700"
                      }`}
                      aria-hidden={true}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined &&
                  item.badge !== null &&
                  item.badge !== 0 ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                        isActive
                          ? "bg-white/20 text-white"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Workspace Content */}
        <div className="min-w-0 flex-1 space-y-6">
          {/* Mobile / Tablet Section Navigation */}
          <div className="rounded-2xl border border-emerald-950/10 bg-white p-2 shadow-sm lg:hidden">
            <nav
              aria-label="Mobile dashboard sections"
              className="flex gap-1.5 overflow-x-auto pb-0.5"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = item.id === activeTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                      isActive
                        ? "bg-emerald-700 text-white"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden={true} />
                    <span>{item.label}</span>
                    {item.badge !== undefined &&
                    item.badge !== null &&
                    item.badge !== 0 ? (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Section Top Bar */}
          <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-emerald-950/10 bg-white px-6 py-5 shadow-sm">
            <div>
              <div className="flex items-center gap-2 lg:hidden">
                <span
                  className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
                >
                  {workspaceLabel}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  {workspaceTitle}
                </span>
              </div>
              <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl lg:mt-0">
                {activeItem.label}
              </h1>
              {activeItem.description ? (
                <p className="mt-0.5 text-sm text-slate-600">
                  {activeItem.description}
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {onRefresh ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={isRefreshing}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{isRefreshing ? "Syncing…" : "Refresh data"}</span>
                </button>
              ) : null}
              {headerAction}
            </div>
          </header>

          {children}
        </div>
      </div>
    </div>
  );
}
