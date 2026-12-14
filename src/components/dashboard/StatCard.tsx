import type { ReactNode } from "react";

interface StatCardProps {
  label: string;
  value: string | number;
  hint?: string;
  icon: ReactNode;
  accent?: "emerald" | "amber" | "slate";
}

const ACCENT_MAP: Record<NonNullable<StatCardProps["accent"]>, string> = {
  emerald: "bg-emerald-50 text-emerald-700",
  amber: "bg-amber-50 text-amber-700",
  slate: "bg-slate-100 text-slate-700",
};

export function StatCard({
  label,
  value,
  hint,
  icon,
  accent = "emerald",
}: StatCardProps) {
  return (
    <div className="rounded-2xl border border-emerald-950/10 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {label}
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {value}
          </p>
          {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
        </div>
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ACCENT_MAP[accent]}`}
        >
          {icon}
        </span>
      </div>
    </div>
  );
}
