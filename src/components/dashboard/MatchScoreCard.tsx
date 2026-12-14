import type { ReactNode } from "react";
import { Building2, CheckCircle2, MapPin, Package, Scale } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/format";
import type { MatchRecommendation } from "@/types/api";

interface MatchScoreCardProps {
  recommendation: MatchRecommendation;
  rank: number;
  action?: ReactNode;
}

const FACTOR_META = [
  { key: "location" as const, label: "Location", pct: "35%" },
  { key: "quantity" as const, label: "Quantity", pct: "30%" },
  { key: "freshness" as const, label: "Freshness", pct: "20%" },
  { key: "price" as const, label: "Price", pct: "15%" },
];

export function MatchScoreCard({
  recommendation,
  rank,
  action,
}: MatchScoreCardProps) {
  const score = Math.round(recommendation.total_score);
  const scoreTone =
    score >= 80
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : score >= 60
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : "border-slate-200 bg-slate-100 text-slate-700";

  return (
    <article className="rounded-3xl border border-emerald-950/10 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-6 items-center rounded-full bg-slate-900 px-2.5 text-xs font-bold text-white tabular-nums">
              #{rank}
            </span>
            {recommendation.buyer_type ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold capitalize text-amber-900">
                <Building2 className="h-3 w-3" aria-hidden="true" />
                {recommendation.buyer_type.replace("_", " ")}
              </span>
            ) : null}
            {recommendation.crop_preference_match === true ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Crop match
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              <Scale className="h-3 w-3" aria-hidden="true" />
              Rule-based
            </span>
          </div>

          <h3 className="mt-2 text-base font-bold text-slate-900">
            {recommendation.title}
          </h3>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
            {recommendation.location ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                {recommendation.location}
              </span>
            ) : null}
            {recommendation.quantity !== null && recommendation.unit ? (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Package className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                {formatNumber(recommendation.quantity)} {recommendation.unit}
              </span>
            ) : null}
            {recommendation.price_per_unit !== null && recommendation.unit ? (
              <span className="font-semibold text-slate-800 tabular-nums">
                {formatCurrency(recommendation.price_per_unit)} / {recommendation.unit}
              </span>
            ) : null}
          </div>
        </div>

        <div
          className={`flex shrink-0 flex-col items-center rounded-2xl border px-4 py-2.5 text-center ${scoreTone}`}
        >
          <span className="text-2xl font-extrabold leading-none tabular-nums">
            {recommendation.total_score.toFixed(1)}
          </span>
          <span className="mt-1 text-[11px] font-semibold uppercase tracking-wide">
            / 100 Fit
          </span>
        </div>
      </div>

      {/* 4-Factor Transparent Breakdown */}
      <div className="mt-4 grid gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 p-3.5 sm:grid-cols-2">
        {FACTOR_META.map(({ key, label, pct }) => {
          const factor = recommendation.breakdown[key];
          return (
            <div key={key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">
                  {label} <span className="font-normal text-slate-500">({pct})</span>
                </span>
                <span className="font-bold text-emerald-800 tabular-nums">
                  {factor.score.toFixed(0)}/100
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, factor.score))}%` }}
                />
              </div>
              <p className="text-[11px] leading-snug text-slate-600">
                {factor.reason}
              </p>
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-xs leading-relaxed text-slate-600">
        {recommendation.explanation}
      </p>

      {action ? <div className="mt-4 flex justify-end">{action}</div> : null}
    </article>
  );
}
