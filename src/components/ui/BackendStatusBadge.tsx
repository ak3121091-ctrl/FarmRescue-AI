"use client";

import { useEffect } from "react";
import { Activity, AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { healthApi } from "@/lib/api/endpoints";
import { getApiBaseUrl } from "@/lib/env";

export function BackendStatusBadge() {
  const { data, error, isLoading, execute } = useAsyncAction(healthApi.check);

  useEffect(() => {
    const controller = new AbortController();
    void execute(controller.signal);
    return () => controller.abort();
  }, [execute]);

  const apiBase = getApiBaseUrl();

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-9 w-9 items-center justify-center rounded-xl ${
              error
                ? "bg-rose-50 text-rose-700"
                : data
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-slate-100 text-slate-600"
            }`}
          >
            {error ? (
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
            ) : data ? (
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Activity className="h-5 w-5" aria-hidden="true" />
            )}
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                FastAPI Backend Connection
              </h3>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  isLoading
                    ? "bg-slate-100 text-slate-600"
                    : error
                      ? "bg-rose-100 text-rose-800"
                      : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {isLoading ? "Checking…" : error ? "Offline" : "Connected"}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Endpoint: <code>{apiBase}/api/health</code>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void execute()}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>

      {error ? (
        <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      ) : data ? (
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <span className="rounded-md bg-slate-100 px-2.5 py-1 text-slate-700">
            Service: <strong>{data.service}</strong> v{data.version}
          </span>
          <span
            className={`rounded-md px-2.5 py-1 ${
              data.integrations.supabase_configured
                ? "bg-emerald-50 text-emerald-800"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            Backend Supabase:{" "}
            <strong>
              {data.integrations.supabase_configured
                ? "Configured"
                : "Not configured"}
            </strong>
          </span>
          <span
            className={`rounded-md px-2.5 py-1 ${
              data.integrations.gemini_configured
                ? "bg-emerald-50 text-emerald-800"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            Gemini AI:{" "}
            <strong>
              {data.integrations.gemini_configured
                ? "Live"
                : "Fallback mode"}
            </strong>
          </span>
        </div>
      ) : null}
    </div>
  );
}
