import Link from "next/link";
import { ArrowLeft, SearchX, Sprout } from "lucide-react";

export default function NotFoundPage() {
  return (
    <div className="mx-auto flex min-h-[65vh] max-w-lg flex-col items-center justify-center px-4 py-16 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800">
        <SearchX className="h-7 w-7" aria-hidden="true" />
      </span>
      <p className="mt-4 text-xs font-bold tracking-widest text-emerald-700 uppercase">
        404 — Page Not Found
      </p>
      <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
        We couldn&apos;t find that page
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">
        The link may have moved or expired. Return to the live marketplace or
        sign in to your workspace.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Home</span>
        </Link>
        <Link
          href="/#live-marketplace"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        >
          <Sprout className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <span>Live Marketplace</span>
        </Link>
      </div>
    </div>
  );
}
