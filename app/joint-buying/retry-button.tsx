"use client";

export function RetryButton() {
  return (
    <button
      type="button"
      onClick={() => location.reload()}
      className="mt-3 h-11 rounded-lg border border-border bg-background px-4 font-semibold focus-visible:ring-2 focus-visible:ring-ring"
    >
      다시 시도
    </button>
  );
}
