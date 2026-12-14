"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { useNotifications } from "@/components/providers/NotificationProvider";
import {
  EmptyState,
  ErrorAlert,
  LoadingState,
  SuccessAlert,
} from "@/components/ui/FeedbackBanner";

function formatFullTimestamp(iso: string | null): string {
  if (!iso) return "Just now";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Recently";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function NotificationsContent() {
  const {
    notifications,
    unreadCount,
    isLoading,
    error,
    refreshNotifications,
    markAsRead,
    markAllAsRead,
    deleteNotification,
  } = useNotifications();

  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const visibleNotifications = useMemo(
    () =>
      filter === "unread"
        ? notifications.filter((item) => !item.is_read)
        : notifications,
    [filter, notifications],
  );

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    try {
      await markAsRead(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not mark notification read.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAll = async () => {
    setMarkingAll(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await markAllAsRead();
      setActionSuccess("All unread notifications marked as read.");
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not mark notifications read.",
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    try {
      await deleteNotification(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not delete notification.",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800">
            <Bell className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Notifications
            </h1>
            <p className="text-xs text-slate-600 sm:text-sm">
              Live order, inventory, and marketplace match updates for your
              account.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 ? (
            <button
              type="button"
              disabled={markingAll}
              onClick={() => void handleMarkAll()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              <span>{markingAll ? "Marking all…" : "Mark all read"}</span>
            </button>
          ) : null}
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void refreshNotifications()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {/* Filter pills */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilter("all")}
          aria-pressed={filter === "all"}
          className={`min-h-10 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
            filter === "all"
              ? "border-emerald-700 bg-emerald-700 text-white"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          All ({notifications.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter("unread")}
          aria-pressed={filter === "unread"}
          className={`min-h-10 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
            filter === "unread"
              ? "border-emerald-700 bg-emerald-700 text-white"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {error || actionError ? (
        <ErrorAlert
          message={actionError ?? error ?? "Failed to load notifications."}
          onRetry={() => void refreshNotifications()}
        />
      ) : null}

      {actionSuccess ? (
        <SuccessAlert
          message={actionSuccess}
          onDismiss={() => setActionSuccess(null)}
        />
      ) : null}

      {isLoading && notifications.length === 0 ? (
        <LoadingState label="Loading your notifications…" />
      ) : visibleNotifications.length === 0 ? (
        <EmptyState
          title={
            filter === "unread"
              ? "No unread notifications"
              : "No notifications yet"
          }
          description={
            filter === "unread"
              ? "You have read every alert in your inbox."
              : "Notifications appear automatically when orders are placed, confirmed, fulfilled, or matching crops go live."
          }
          action={
            filter === "unread" ? (
              <button
                type="button"
                onClick={() => setFilter("all")}
                className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                View all notifications
              </button>
            ) : undefined
          }
        />
      ) : (
        <ul className="space-y-3" aria-label="Notifications feed">
          {visibleNotifications.map((item) => {
            const isBusy = busyId === item.id;
            return (
              <li
                key={item.id}
                className={`rounded-2xl border p-4 shadow-xs transition-colors sm:p-5 ${
                  item.is_read
                    ? "border-emerald-950/10 bg-white"
                    : "border-emerald-300 bg-emerald-50/45"
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {!item.is_read ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2 py-0.5 text-[10px] font-bold text-white uppercase">
                          New
                        </span>
                      ) : null}
                      <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                        {item.title}
                      </h2>
                    </div>

                    <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                      {item.message}
                    </p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span>{formatFullTimestamp(item.created_at)}</span>
                      {item.action_url ? (
                        <Link
                          href={item.action_url}
                          onClick={() => {
                            if (!item.is_read) void handleMarkRead(item.id);
                          }}
                          className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                        >
                          <span>Open related section</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!item.is_read ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleMarkRead(item.id)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Mark read</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(item.id)}
                      aria-label={`Delete notification ${item.title}`}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sm:hidden lg:inline">Dismiss</span>
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <AuthGuard>
      <NotificationsContent />
    </AuthGuard>
  );
}
