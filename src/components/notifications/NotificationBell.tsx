"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Bell,
  Check,
  CheckCheck,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useNotifications } from "@/components/providers/NotificationProvider";

function formatShortTimestamp(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function NotificationBell() {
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

  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const badgeLabel = unreadCount > 99 ? "99+" : String(unreadCount);
  const previewItems = notifications.slice(0, 6);

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    try {
      await markAsRead(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to update notification.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    try {
      await deleteNotification(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to delete notification.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAll = async () => {
    setMarkingAll(true);
    setActionError(null);
    try {
      await markAllAsRead();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to mark all as read.",
      );
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            void refreshNotifications();
          }
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : "Notifications"
        }
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            aria-live="polite"
            className="absolute -top-1 -right-1 flex min-w-5 items-center justify-center rounded-full bg-emerald-700 px-1 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums shadow-xs"
          >
            {badgeLabel}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Recent notifications"
          className="fixed inset-x-3 top-18 z-50 rounded-2xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Notifications</h2>
              <p className="text-[11px] text-slate-500">
                {unreadCount > 0
                  ? `${unreadCount} unread alert${unreadCount === 1 ? "" : "s"}`
                  : "All caught up"}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {unreadCount > 0 ? (
                <button
                  type="button"
                  disabled={markingAll}
                  onClick={() => void handleMarkAll()}
                  className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{markingAll ? "Marking…" : "Mark all read"}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void refreshNotifications()}
                disabled={isLoading}
                aria-label="Refresh notifications"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {actionError || error ? (
            <div
              role="alert"
              className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700"
                aria-hidden="true"
              />
              <span>{actionError ?? error}</span>
            </div>
          ) : null}

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {isLoading && previewItems.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
                <span>Loading notifications…</span>
              </div>
            ) : previewItems.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-xs font-semibold text-slate-700">
                  No notifications yet
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Order alerts, stock updates, and listing matches appear here.
                </p>
              </div>
            ) : (
              previewItems.map((item) => {
                const isBusy = busyId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`flex items-start justify-between gap-2 px-4 py-3 ${
                      item.is_read ? "bg-white" : "bg-emerald-50/45"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {!item.is_read ? (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-emerald-600"
                            aria-hidden="true"
                          />
                        ) : null}
                        <p className="truncate text-xs font-bold text-slate-900">
                          {item.title}
                        </p>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">
                        {item.message}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                        <span>{formatShortTimestamp(item.created_at)}</span>
                        {item.action_url ? (
                          <Link
                            href={item.action_url}
                            onClick={() => {
                              setOpen(false);
                              if (!item.is_read) {
                                void handleMarkRead(item.id);
                              }
                            }}
                            className="font-semibold text-emerald-700 hover:underline"
                          >
                            View details
                          </Link>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {!item.is_read ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkRead(item.id)}
                          aria-label={`Mark "${item.title}" as read`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(item.id)}
                        aria-label={`Dismiss "${item.title}"`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="border-t border-slate-100 px-4 py-2.5 text-center">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="block w-full rounded-xl py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
            >
              Open Notifications Center
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
