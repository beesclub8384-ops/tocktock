"use client";

/**
 * 개미 동향 — 정답 달기 (비밀번호 보호: proxy.ts).
 * 태양님이 댓글마다 긍정/부정/보류를 누르면 바로 ant_gold 에 저장된다.
 * AI가 뭐라고 판단했는지는 일부러 보여 주지 않는다.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Sentiment } from "@/lib/ant-trend/types";

interface Item {
  id: string;
  text: string;
  source: string;
  label: Sentiment | null;
}

const BUTTONS: { v: Sentiment; name: string; on: string }[] = [
  { v: "positive", name: "긍정", on: "bg-red-500 text-white border-red-500" },
  { v: "negative", name: "부정", on: "bg-blue-500 text-white border-blue-500" },
  { v: "exclude", name: "보류", on: "bg-gray-500 text-white border-gray-500" },
];

export default function LabelPage() {
  const [date, setDate] = useState<string | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/ant-trend/label", { cache: "no-store" })
      .then(async (res) => {
        const j = (await res.json()) as { date: string | null; items: Item[]; error?: string };
        if (!alive) return;
        if (!res.ok) setErr(j.error ?? `HTTP ${res.status}`);
        else {
          setDate(j.date);
          setItems(j.items);
        }
      })
      .catch((e: unknown) => alive && setErr(String(e)));
    return () => {
      alive = false;
    };
  }, []);

  async function save(id: string, label: Sentiment) {
    const before = items;
    setItems((xs) => xs?.map((x) => (x.id === id ? { ...x, label } : x)) ?? null); // 먼저 화면에 표시
    const res = await fetch("/api/ant-trend/label", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commentId: id, label }),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      setErr(j.error ?? `저장 실패 HTTP ${res.status}`);
      setItems(before); // 저장 실패하면 되돌린다
    }
  }

  const done = items?.filter((i) => i.label).length ?? 0;

  return (
    <div className="max-w-3xl px-4 sm:px-8 py-20">
      <header className="mb-8">
        <Link href="/ant-trend/status" className="text-sm underline">
          ← 수집 상태
        </Link>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">정답 달기</h1>
        <p className="mt-2 text-muted-foreground">
          댓글마다 긍정 / 부정 / 보류 중 하나를 누르세요. 누르는 즉시 저장됩니다. 잘못 눌렀으면 다른 버튼을 누르면 바뀝니다.
          자동 분류 결과는 일부러 가렸습니다.
        </p>
      </header>

      {err && <div className="mb-6 rounded border border-red-300 p-3 text-sm text-red-700">{err}</div>}
      {!items && !err && <p>불러오는 중…</p>}

      {items && (
        <>
          <p className="sticky top-16 z-10 mb-4 rounded bg-background/95 py-2 text-sm">
            {date} 댓글 · <b>{done}</b> / {items.length} 완료
          </p>
          <ol className="space-y-3">
            {items.map((it, n) => (
              <li key={it.id} className="rounded-lg border p-3">
                <div className="text-sm">
                  <span className="mr-2 text-muted-foreground">{n + 1}.</span>
                  {it.text}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">{it.source}</div>
                <div className="mt-2 flex gap-2">
                  {BUTTONS.map((b) => (
                    <button
                      key={b.v}
                      className={`flex-1 rounded border px-3 py-2 text-sm ${it.label === b.v ? b.on : ""}`}
                      onClick={() => save(it.id, b.v)}
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
