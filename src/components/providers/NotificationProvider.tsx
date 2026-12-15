"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/components/providers/AuthProvider";
import { getReadableApiError } from "@/lib/api/client";
import { notificationsApi } from "@/lib/api/endpoints";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { NotificationItem } from "@/types/api";

interface NotificationContextValue {
  notifications: NotificationItem[];
  unreadCount: number;
  isLoading: boolean;
  error: string | null;
  refreshNotifications: () => Promise<void>;
  markAsRead: (notificationId: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  deleteNotification: (notificationId: string) => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | null>(
  null,
);

const FALLBACK_POLL_INTERVAL_MS = 30_000;

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user, isLoading: authLoading, needsOnboarding } = useAuth();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const canSubscribe = Boolean(user && !authLoading && !needsOnboarding);

  const [owner, setOwner] = useState<string | null>(null);
  const activeAccount = useRef<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const accountId = canSubscribe ? user?.id : undefined;
  const fetchNotifications = useCallback(async () => {
    if (!accountId || accountId !== activeAccount.current) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    try {
      const items: NotificationItem[] = [];
      let unread = 0;
      for (let offset = 0; ; offset += 100) {
        const page = await notificationsApi.list({ limit: 100, offset }, signal);
        if (signal.aborted) return;
        items.push(...page.items);
        unread = page.unread_count;
        if (page.items.length < 100) break;
      }
      setOwner(accountId);
      setNotifications(items);
      setUnreadCount(unread);
      setError(null);
    } catch (err) {
      if (!signal.aborted) setError(getReadableApiError(err));
    } finally {
      if (!signal.aborted) setIsLoading(false);
    }
  }, [accountId]);

  const refreshNotifications = useCallback(async () => {
    if (!accountId || accountId !== activeAccount.current) return;
    setIsLoading(true);
    await fetchNotifications();
  }, [accountId, fetchNotifications]);

  useEffect(() => {
    if (!canSubscribe || !user) return;
    let active = true;
    activeAccount.current = user.id;
    queueMicrotask(() => {
      if (active) void fetchNotifications();
    });

    // Subscribe to Supabase Realtime for live notification delivery
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      ? supabase
          .channel(`notifications:${user.id}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "notifications",
              filter: `recipient_id=eq.${user.id}`,
            },
            () => {
              if (active) {
                void fetchNotifications();
              }
            },
          )
          .subscribe()
      : null;

    // Fallback poll when tab is visible in case Realtime is paused/unavailable
    const intervalId = window.setInterval(() => {
      if (active && document.visibilityState === "visible") {
        void fetchNotifications();
      }
    }, FALLBACK_POLL_INTERVAL_MS);

    return () => {
      active = false;
      activeAccount.current = null;
      pending.current?.abort();
      window.clearInterval(intervalId);
      if (supabase && channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [canSubscribe, fetchNotifications, user]);

  // Reconcile with the server so duplicate events cannot decrement twice.
  const markAsRead = useCallback(async (notificationId: string) => {
    await notificationsApi.markRead(notificationId);
    await fetchNotifications();
  }, [fetchNotifications]);

  const markAllAsRead = useCallback(async () => {
    await notificationsApi.markAllRead();
    await fetchNotifications();
  }, [fetchNotifications]);

  const deleteNotification = useCallback(async (notificationId: string) => {
    await notificationsApi.remove(notificationId);
    await fetchNotifications();
  }, [fetchNotifications]);

  const effectiveNotifications = useMemo(
    () => (owner === accountId ? notifications : []),
    [accountId, owner, notifications],
  );
  const effectiveUnreadCount = owner === accountId ? unreadCount : 0;

  const value = useMemo<NotificationContextValue>(
    () => ({
      notifications: effectiveNotifications,
      unreadCount: effectiveUnreadCount,
      isLoading,
      error: canSubscribe ? error : null,
      refreshNotifications,
      markAsRead,
      markAllAsRead,
      deleteNotification,
    }),
    [
      canSubscribe,
      deleteNotification,
      effectiveNotifications,
      effectiveUnreadCount,
      error,
      isLoading,
      markAllAsRead,
      markAsRead,
      refreshNotifications,
    ],
  );

  return <NotificationContext value={value}>{children}</NotificationContext>;
}

export function useNotifications(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error(
      "useNotifications must be used inside a NotificationProvider.",
    );
  }
  return ctx;
}
