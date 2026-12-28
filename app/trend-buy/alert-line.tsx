"use client";

import { useState } from "react";

/** 텔레그램 연결 상태와 시험 알림. 연결 정보 자체는 서버에만 있다 */
export function AlertTestButton({ connected }: { connected: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/trend-buy/alert-test", { method: "POST", signal: AbortSignal.timeout(20_000) });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      setResult(res.ok && j?.ok ? "보냈습니다. 텔레그램을 확인해 주세요." : (j?.error ?? "보내지 못했습니다."));
    } catch {
      setResult("보내지 못했습니다. 잠시 후 다시 눌러 주세요.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={send}
        disabled={!connected || busy}
        className="rounded-lg border border-border px-2.5 py-1 text-[13px] text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? "보내는 중" : "시험 알림 보내기"}
      </button>
      {result && <span role="status">{result}</span>}
    </>
  );
}
