"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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

  const fetchNotifications = useCallback(
    async (signal?: AbortSignal) => {
      if (!user) {
        setNotifications([]);
        setUnreadCount(0);
        setError(null);
        return;
      }

      try {
        const res = await notificationsApi.list({ limit: 30, offset: 0 }, signal);
        setNotifications(res.items);
        setUnreadCount(res.unread_count);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(getReadableApiError(err));
      } finally {
        setIsLoading(false);
      }
    },
    [user],
  );

  const refreshNotifications = useCallback(async () => {
    if (!canSubscribe) return;
    setIsLoading(true);
    await fetchNotifications();
  }, [canSubscribe, fetchNotifications]);

  useEffect(() => {
    if (!canSubscribe || !user) {
      return;
    }

    const controller = new AbortController();
    let active = true;

    void (async () => {
      try {
        const res = await notificationsApi.list(
          { limit: 30, offset: 0 },
          controller.signal,
        );
        if (!active) return;
        setNotifications(res.items);
        setUnreadCount(res.unread_count);
        setError(null);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setError(getReadableApiError(err));
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    })();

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
      controller.abort();
      window.clearInterval(intervalId);
      if (supabase && channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [canSubscribe, fetchNotifications, user]);

  const markAsRead = useCallback(async (notificationId: string) => {
    const updated = await notificationsApi.markRead(notificationId);
    setNotifications((prev) =>
      prev.map((item) => (item.id === notificationId ? updated : item)),
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
  }, []);

  const markAllAsRead = useCallback(async () => {
    await notificationsApi.markAllRead();
    const nowIso = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((item) =>
        item.is_read ? item : { ...item, is_read: true, read_at: nowIso },
      ),
    );
    setUnreadCount(0);
  }, []);

  const deleteNotification = useCallback(
    async (notificationId: string) => {
      const target = notifications.find((item) => item.id === notificationId);
      await notificationsApi.remove(notificationId);
      setNotifications((prev) =>
        prev.filter((item) => item.id !== notificationId),
      );
      if (target && !target.is_read) {
        setUnreadCount((prev) => Math.max(0, prev - 1));
      }
    },
    [notifications],
  );

  const effectiveNotifications = useMemo(
    () => (canSubscribe ? notifications : []),
    [canSubscribe, notifications],
  );
  const effectiveUnreadCount = canSubscribe ? unreadCount : 0;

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
