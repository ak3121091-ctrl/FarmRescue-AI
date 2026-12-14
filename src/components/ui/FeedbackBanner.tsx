"use client";

import type { ReactNode } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Inbox,
  Loader2,
  LogIn,
  RefreshCw,
} from "lucide-react";

export function LoadingState({
  label = "Loading live marketplace data…",
}: {
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-3xl border border-emerald-950/10 bg-white p-8 text-center shadow-sm"
    >
      <Loader2 className="h-7 w-7 animate-spin text-emerald-700" aria-hidden="true" />
      <p className="text-sm font-medium text-slate-600">{label}</p>
    </div>
  );
}

export function ErrorAlert({
  message,
  onRetry,
  isSessionExpired = false,
  onReauthenticate,
}: {
  message: string;
  onRetry?: () => void;
  isSessionExpired?: boolean;
  onReauthenticate?: () => void;
}) {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-950 shadow-sm"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
        <div>
          <p className="font-semibold">
            {isSessionExpired ? "Session Expired" : "Request Error"}
          </p>
          <p className="mt-0.5 text-rose-900">{message}</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {isSessionExpired && onReauthenticate ? (
          <button
            type="button"
            onClick={onReauthenticate}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-800"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign in again</span>
          </button>
        ) : null}
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100/60"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function SuccessAlert({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
    >
      <div className="flex items-center gap-2.5">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
        <span className="font-medium">{message}</span>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-semibold text-emerald-800 hover:underline"
        >
          Dismiss
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-emerald-900/20 bg-white/80 px-6 py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
        {icon ?? <Inbox className="h-6 w-6" aria-hidden="true" />}
      </div>
      <h3 className="mt-4 text-base font-bold text-slate-900">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-slate-600">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
