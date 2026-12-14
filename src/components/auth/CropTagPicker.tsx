"use client";

import { useState, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";
import { COMMON_PRODUCE_CROPS } from "@/lib/validation/profile";

interface CropTagPickerProps {
  id: string;
  label: string;
  required?: boolean;
  helperText?: string;
  selectedCrops: string[];
  onChange: (nextCrops: string[]) => void;
  placeholder?: string;
}

export function CropTagPicker({
  id,
  label,
  required = false,
  helperText,
  selectedCrops,
  onChange,
  placeholder = "Add custom crop (e.g., Alphonso Mango)",
}: CropTagPickerProps) {
  const [customInput, setCustomInput] = useState("");

  const hasCrop = (name: string) =>
    selectedCrops.some((item) => item.toLowerCase() === name.toLowerCase());

  const togglePresetCrop = (crop: string) => {
    if (hasCrop(crop)) {
      onChange(
        selectedCrops.filter((item) => item.toLowerCase() !== crop.toLowerCase()),
      );
    } else {
      onChange([...selectedCrops, crop]);
    }
  };

  const addCustomCrops = () => {
    const parts = customInput
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    if (parts.length === 0) return;

    const next = [...selectedCrops];
    for (const part of parts) {
      if (!next.some((item) => item.toLowerCase() === part.toLowerCase())) {
        next.push(part);
      }
    }
    onChange(next);
    setCustomInput("");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addCustomCrops();
    }
  };

  const removeCrop = (crop: string) => {
    onChange(
      selectedCrops.filter((item) => item.toLowerCase() !== crop.toLowerCase()),
    );
  };

  const customOnly = selectedCrops.filter(
    (crop) =>
      !COMMON_PRODUCE_CROPS.some(
        (preset) => preset.toLowerCase() === crop.toLowerCase(),
      ),
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-slate-800">
          {label} {required ? <span aria-hidden="true">*</span> : null}
        </label>
        <span className="text-xs text-slate-500">
          {selectedCrops.length} selected
        </span>
      </div>

      {helperText ? (
        <p className="text-xs text-slate-500">{helperText}</p>
      ) : null}

      {/* Preset Indian crops */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {COMMON_PRODUCE_CROPS.map((crop) => {
          const active = hasCrop(crop);
          return (
            <button
              key={crop}
              type="button"
              onClick={() => togglePresetCrop(crop)}
              aria-pressed={active}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/60"
              }`}
            >
              {crop}
            </button>
          );
        })}
      </div>

      {/* Custom added crops */}
      {customOnly.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {customOnly.map((crop) => (
            <span
              key={crop}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-700 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-900"
            >
              <span>{crop}</span>
              <button
                type="button"
                onClick={() => removeCrop(crop)}
                aria-label={`Remove ${crop}`}
                className="rounded-full p-0.5 text-emerald-700 hover:bg-emerald-200/70"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {/* Custom crop entry */}
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={customInput}
          onChange={(e) => setCustomInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="fr-input min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
        />
        <button
          type="button"
          onClick={addCustomCrops}
          disabled={!customInput.trim()}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-emerald-700/25 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add</span>
        </button>
      </div>
    </div>
  );
}
