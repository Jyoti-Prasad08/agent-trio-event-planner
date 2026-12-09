"use client";

import { AlertCircle } from "lucide-react";

export interface FormFieldProps {
  id: string;
  name: string;
  label: string;
  type: "text" | "date" | "number";
  value: string;
  onChange: (value: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  error?: string | undefined;
  hint?: string | undefined;
  placeholder?: string | undefined;
  min?: number | undefined;
  max?: number | undefined;
  step?: number | undefined;
}

const INPUT_BASE = "min-h-[44px] w-full rounded-md border px-3 py-2 text-[0.95rem] text-slate-900";

function getDescribedBy(
  id: string,
  error: string | undefined,
  hint: string | undefined
): string | undefined {
  if (error) {
    return `${id}-error`;
  }
  return hint ? `${id}-hint` : undefined;
}

/**
 * Accessible labeled form field with inline hint and role="alert" error binding.
 */
export function FormField({
  id,
  name,
  label,
  type,
  value,
  onChange,
  inputRef,
  error,
  hint,
  placeholder,
  min,
  max,
  step,
}: Readonly<FormFieldProps>): React.JSX.Element {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-slate-900">
        {label} <span className="text-red-800">*</span>
      </label>
      <input
        ref={inputRef}
        id={id}
        name={name}
        type={type}
        min={min}
        max={max}
        step={step}
        required
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        aria-invalid={Boolean(error)}
        aria-describedby={getDescribedBy(id, error, hint)}
        placeholder={placeholder}
        className={`${INPUT_BASE} ${
          error ? "border-red-800 bg-red-50/40" : "border-slate-500 bg-white"
        }`}
      />
      {hint ? (
        <p id={hintId} className="m-0 text-[0.8125rem] text-slate-600">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="m-0 inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold text-red-800"
        >
          <AlertCircle size={14} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
