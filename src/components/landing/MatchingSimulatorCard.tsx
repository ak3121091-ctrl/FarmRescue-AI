"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  Info,
  MapPin,
  Package,
  RefreshCw,
  Scale,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { getReadableApiError } from "@/lib/api/client";
import { matchingApi } from "@/lib/api/endpoints";
import { formatCurrency, formatNumber } from "@/lib/format";
import type { BuyerType, MatchRecommendation } from "@/types/api";

interface BuyerPreset {
  id: string;
  label: string;
  buyerTypeLabel: string;
  buyerType: BuyerType;
  location: string;
  desiredQuantity: number;
  maxPrice: number;
  preferredCrops: string[];
}

const BUYER_PRESETS: BuyerPreset[] = [
  {
    id: "pune-restaurant",
    label: "Pune Restaurant",
    buyerTypeLabel: "Restaurant",
    buyerType: "restaurant",
    location: "Pune, Maharashtra",
    desiredQuantity: 120,
    maxPrice: 60,
    preferredCrops: ["Tomatoes", "Onions", "Bell Peppers"],
  },
  {
    id: "bengaluru-wholesaler",
    label: "Bengaluru Wholesaler",
    buyerTypeLabel: "Wholesaler",
    buyerType: "wholesaler",
    location: "Bengaluru, Karnataka",
    desiredQuantity: 500,
    maxPrice: 45,
    preferredCrops: ["Tomatoes", "Potatoes", "Oranges"],
  },
  {
    id: "nashik-processor",
    label: "Nashik Food Processor",
    buyerTypeLabel: "Processor",
    buyerType: "food_processor",
    location: "Nashik, Maharashtra",
    desiredQuantity: 800,
    maxPrice: 35,
    preferredCrops: ["Tomatoes", "Onions", "Mangoes"],
  },
];

interface IllustrativeExample {
  title: string;
  locationLabel: string;
  pricePerKg: number;
  quantityKg: number;
  totalScore: number;
  explanation: string;
  factors: Array<{
    key: string;
    label: string;
    weightPct: number;
    score: number;
    reason: string;
  }>;
}

const ILLUSTRATIVE_EXAMPLE: IllustrativeExample = {
  title: "Surplus Heirloom Tomatoes",
  locationLabel: "Nashik, Maharashtra → Pune, Maharashtra",
  pricePerKg: 32,
  quantityKg: 150,
  totalScore: 89.5,
  explanation:
    "Illustrative walkthrough showing how a local harvest within regional transport range, balanced lot volume, urgent freshness window, and competitive INR pricing add up to 89.5/100.",
  factors: [
    {
      key: "location",
      label: "Location proximity",
      weightPct: 35,
      score: 90,
      reason: "Illustrative: Regional Maharashtra supply corridor (Nashik → Pune)",
    },
    {
      key: "quantity",
      label: "Quantity alignment",
      weightPct: 30,
      score: 92,
      reason: "Illustrative: 150 kg lot aligns closely with 120 kg kitchen demand",
    },
    {
      key: "freshness",
      label: "Freshness urgency",
      weightPct: 20,
      score: 88,
      reason: "Illustrative: Priority rescue window before quality drop",
    },
    {
      key: "price",
      label: "Price compatibility",
      weightPct: 15,
      score: 85,
      reason: "Illustrative: ₹32.00/kg sits comfortably under ₹60.00/kg ceiling",
    },
  ],
};

function ScoreRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, score));
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
      <svg
        className="h-20 w-20 -rotate-90"
        viewBox="0 0 80 80"
        aria-hidden="true"
      >
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="7"
          className="text-emerald-100"
        />
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="text-emerald-700 transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-lg font-extrabold leading-none text-emerald-900 tabular-nums">
          {clamped.toFixed(1)}
        </span>
        <span className="mt-0.5 text-[10px] font-semibold text-slate-500">
          / 100
        </span>
      </div>
    </div>
  );
}

export function MatchingSimulatorCard() {
  const { user, role } = useAuth();
  const [activePresetId, setActivePresetId] = useState<string>(BUYER_PRESETS[0].id);
  const [recommendations, setRecommendations] = useState<MatchRecommendation[]>([]);
  const [candidatesEvaluated, setCandidatesEvaluated] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const activePreset =
    BUYER_PRESETS.find((item) => item.id === activePresetId) ?? BUYER_PRESETS[0];

  const runLiveMatch = useCallback(async (preset: BuyerPreset) => {
    setIsLoading(true);
    setApiError(null);
    try {
      const res = await matchingApi.recommend({
        mode: "listings_for_buyer",
        buyer_preferences: {
          buyer_name: preset.label,
          buyer_type: preset.buyerType,
          location: preset.location,
          desired_quantity: preset.desiredQuantity,
          desired_unit: "kg",
          max_price_per_unit: preset.maxPrice,
          preferred_crops: preset.preferredCrops,
        },
        limit: 3,
      });
      setRecommendations(res.recommendations);
      setCandidatesEvaluated(res.total_candidates_evaluated);
    } catch (err) {
      setRecommendations([]);
      setCandidatesEvaluated(0);
      setApiError(getReadableApiError(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const res = await matchingApi.recommend({
          mode: "listings_for_buyer",
          buyer_preferences: {
            buyer_name: activePreset.label,
            buyer_type: activePreset.buyerType,
            location: activePreset.location,
            desired_quantity: activePreset.desiredQuantity,
            desired_unit: "kg",
            max_price_per_unit: activePreset.maxPrice,
            preferred_crops: activePreset.preferredCrops,
          },
          limit: 3,
        });
        if (cancelled) return;
        setRecommendations(res.recommendations);
        setCandidatesEvaluated(res.total_candidates_evaluated);
        setApiError(null);
      } catch (err) {
        if (cancelled) {
          return;
        }
        setRecommendations([]);
        setCandidatesEvaluated(0);
        setApiError(getReadableApiError(err));
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePreset]);

  const topMatch = recommendations[0] ?? null;
  const isLiveApiScore = topMatch !== null && !apiError;

  const displayFactors = topMatch
    ? [
        {
          key: "location",
          label: "Location proximity",
          weightPct: Math.round(topMatch.breakdown.location.weight * 100),
          score: topMatch.breakdown.location.score,
          reason: topMatch.breakdown.location.reason,
        },
        {
          key: "quantity",
          label: "Quantity alignment",
          weightPct: Math.round(topMatch.breakdown.quantity.weight * 100),
          score: topMatch.breakdown.quantity.score,
          reason: topMatch.breakdown.quantity.reason,
        },
        {
          key: "freshness",
          label: "Freshness urgency",
          weightPct: Math.round(topMatch.breakdown.freshness.weight * 100),
          score: topMatch.breakdown.freshness.score,
          reason: topMatch.breakdown.freshness.reason,
        },
        {
          key: "price",
          label: "Price compatibility",
          weightPct: Math.round(topMatch.breakdown.price.weight * 100),
          score: topMatch.breakdown.price.score,
          reason: topMatch.breakdown.price.reason,
        },
      ]
    : ILLUSTRATIVE_EXAMPLE.factors;

  const displayScore = topMatch
    ? topMatch.total_score
    : ILLUSTRATIVE_EXAMPLE.totalScore;
  const displayTitle = topMatch
    ? topMatch.crop_name ?? topMatch.title
    : ILLUSTRATIVE_EXAMPLE.title;
  const displayLocation = topMatch
    ? `${topMatch.location ?? "Location listed"} → ${activePreset.location}`
    : ILLUSTRATIVE_EXAMPLE.locationLabel;
  const displayPrice = topMatch
    ? topMatch.price_per_unit
    : ILLUSTRATIVE_EXAMPLE.pricePerKg;
  const displayQty = topMatch
    ? topMatch.quantity
    : ILLUSTRATIVE_EXAMPLE.quantityKg;
  const displayUnit = topMatch?.unit ?? "kg";
  const displayExplanation = topMatch
    ? topMatch.explanation
    : ILLUSTRATIVE_EXAMPLE.explanation;

  const handlePresetClick = (preset: BuyerPreset) => {
    setActivePresetId(preset.id);
    setIsLoading(true);
  };

  return (
    <div className="rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-lg shadow-emerald-950/5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-emerald-700 uppercase">
          <Scale className="h-4 w-4" aria-hidden="true" />
          <span>Live Scoring Evaluation</span>
        </span>
        {isLiveApiScore ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-800">
            <span
              className="h-1.5 w-1.5 rounded-full bg-emerald-600"
              aria-hidden="true"
            />
            Live API Match ({candidatesEvaluated} lots evaluated)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[11px] font-semibold text-amber-800">
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            Illustrative Example
          </span>
        )}
      </div>

      <h3 className="mt-3 text-lg font-bold tracking-tight text-slate-900">
        Test buyer criteria against real inventory
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-slate-600">
        Select an Indian buyer profile below to query{" "}
        <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">
          POST /api/matching/recommend
        </code>{" "}
        and inspect the weighted score out of 100.
      </p>

      {/* Buyer Profile Switcher */}
      <div
        role="group"
        aria-label="Indian buyer criteria presets"
        className="mt-4 flex flex-wrap gap-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-1"
      >
        {BUYER_PRESETS.map((preset) => {
          const active = preset.id === activePreset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => handlePresetClick(preset)}
              aria-pressed={active}
              className={`min-h-9 flex-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "bg-emerald-700 text-white shadow-xs"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Selected criteria strip */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2 text-[11px] text-slate-600">
        <span>
          Demand:{" "}
          <strong className="text-slate-800">
            {activePreset.desiredQuantity} kg
          </strong>{" "}
          • Max{" "}
          <strong className="text-slate-800">
            {formatCurrency(activePreset.maxPrice)}/kg
          </strong>
        </span>
        <button
          type="button"
          onClick={() => void runLiveMatch(activePreset)}
          disabled={isLoading}
          className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-900 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3 w-3 ${isLoading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{isLoading ? "Scoring…" : "Re-score live"}</span>
        </button>
      </div>

      {/* Match Result Summary with Circular Score Indicator */}
      <div className="mt-4 flex flex-col gap-4 rounded-2xl border border-emerald-900/10 bg-[#f8faf6] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-amber-800">
            <span className="inline-flex items-center gap-1">
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              {activePreset.buyerTypeLabel} ({activePreset.location})
            </span>
          </div>
          <p className="mt-1.5 truncate text-base font-bold text-slate-900">
            <Package
              className="mr-1.5 inline h-4 w-4 text-emerald-700"
              aria-hidden="true"
            />
            {displayTitle}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              {displayLocation}
            </span>
            {displayQty !== null ? (
              <span className="font-semibold text-slate-800 tabular-nums">
                {formatNumber(displayQty)} {displayUnit}
              </span>
            ) : null}
            {displayPrice !== null ? (
              <span className="font-bold text-emerald-800 tabular-nums">
                {displayPrice === 0
                  ? "Free Rescue"
                  : `${formatCurrency(displayPrice)}/${displayUnit}`}
              </span>
            ) : null}
          </p>
        </div>

        <ScoreRing score={displayScore} />
      </div>

      {/* Why this match is recommended */}
      <div className="mt-4 rounded-2xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-3 text-xs leading-relaxed text-emerald-950">
        <span className="font-bold">Why recommended: </span>
        {displayExplanation}
      </div>

      {/* Factor Breakdown Progress Bars */}
      <dl className="mt-4 space-y-3">
        {displayFactors.map((factor) => (
          <div key={factor.key} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <dt className="font-semibold text-slate-700">
                {factor.label}{" "}
                <span className="font-normal text-slate-500">
                  ({factor.weightPct}%)
                </span>
              </dt>
              <dd className="font-bold text-emerald-800 tabular-nums">
                {factor.score.toFixed(0)}/100
              </dd>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-500"
                style={{ width: `${Math.max(0, Math.min(100, factor.score))}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500">{factor.reason}</p>
          </div>
        ))}
      </dl>

      {/* Honest API status / CTA */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <Sparkles
            className="h-3.5 w-3.5 shrink-0 text-amber-600"
            aria-hidden="true"
          />
          {isLiveApiScore
            ? "Score returned live from the FastAPI rule-based matching engine."
            : apiError
              ? `Illustrative example shown (API unreachable: ${apiError}).`
              : "Illustrative example shown because no active marketplace lots are available yet."}
        </span>
        <Link
          href={
            user
              ? role === "farmer"
                ? "/dashboard/farmer?tab=matching"
                : "/dashboard/buyer?tab=matching"
              : "/signup?role=buyer"
          }
          className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline"
        >
          <span>{user ? "Open Full Matcher" : "Run Custom Match"}</span>
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
