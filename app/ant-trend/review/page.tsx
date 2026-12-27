"use client";

/**
 * 개미 동향 — 주간 분류 검사 (비밀번호 보호: proxy.ts).
 * AI가 붙인 긍정/부정/빼기가 맞는지 사람이 50개씩 확인한다. 틀리면 맞는 쪽을 고른다.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SENTIMENTS, SENTIMENT_GUIDE, SENTIMENT_LABEL, type Sentiment } from "@/lib/ant-trend/types";

interface Item {
  comment_id: string;
  ai_category: Sentiment; // 칸 이름은 예전 그대로, 값은 긍정/부정/빼기
  human_category: Sentiment | null;
  is_correct: boolean | null;
  ant_comments: {
    text: string;
    kst_date: string;
    has_profanity: boolean | null;
    ant_sources: { name: string } | null;
  } | null;
}

interface Payload {
  weekStart: string | null;
  items: Item[];
  history: { week: string; total: number; correct: number }[];
  error?: string;
}

export default function ReviewPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/ant-trend/review", { cache: "no-store" });
    const j = (await res.json()) as Payload;
    if (!res.ok) setErr(j.error ?? `HTTP ${res.status}`);
    else setData(j);
  }, []);

  useEffect(() => {
    let alive = true;
    fetch("/api/ant-trend/review", { cache: "no-store" })
      .then(async (res) => {
        const j = (await res.json()) as Payload;
        if (!alive) return;
        if (!res.ok) setErr(j.error ?? `HTTP ${res.status}`);
        else setData(j);
      })
      .catch((e: unknown) => alive && setErr(String(e)));
    return () => {
      alive = false;
    };
  }, []);

  async function save(commentId: string, isCorrect: boolean, humanCategory?: Sentiment) {
    const res = await fetch("/api/ant-trend/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commentId, isCorrect, humanCategory }),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      setErr(j.error ?? `저장 실패 HTTP ${res.status}`);
      return;
    }
    setPicking(null);
    await load();
  }

  const done = data?.items.filter((i) => i.is_correct != null).length ?? 0;
  const correct = data?.items.filter((i) => i.is_correct === true).length ?? 0;

  return (
    <div className="max-w-3xl px-4 sm:px-8 py-20">
      <header className="mb-10">
        <Link href="/ant-trend/status" className="text-sm underline">
          ← 수집 상태
        </Link>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">주간 분류 검사</h1>
        <p className="mt-2 text-muted-foreground">
          자동으로 붙인 긍정·부정·빼기가 맞으면 &quot;맞음&quot;, 틀리면 &quot;틀림&quot;을 누르고 맞는 쪽을 고릅니다.
        </p>
      </header>

      {err && <div className="mb-6 rounded border border-red-300 p-3 text-sm text-red-700">{err}</div>}
      {!data && !err && <p>불러오는 중…</p>}
      {data && !data.weekStart && <p>아직 검사할 표본이 없습니다. 첫 분류가 끝나면 생깁니다.</p>}

      {data?.weekStart && (
        <>
          <p className="mb-6 text-sm">
            {data.weekStart} 주 · 검사 {done}/{data.items.length} · 맞은 비율{" "}
            <b>{done ? Math.round((correct / done) * 100) : 0}%</b>
          </p>
          <ul className="space-y-4">
            {data.items.map((it) => (
              <li key={it.comment_id} className="rounded-lg border p-4">
                <div className="text-sm">“{it.ant_comments?.text}”</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {it.ant_comments?.ant_sources?.name} · {it.ant_comments?.kst_date}
                  {it.ant_comments?.has_profanity ? " · 욕설 있음(자동 표시)" : ""}
                </div>
                <div className="mt-2 text-sm">
                  자동 분류: <b>{SENTIMENT_LABEL[it.ai_category] ?? it.ai_category}</b>
                  {it.is_correct === true && <span className="ml-2 text-green-700">✓ 맞음</span>}
                  {it.is_correct === false && it.human_category && (
                    <span className="ml-2 text-red-600">✗ 실제: {SENTIMENT_LABEL[it.human_category] ?? it.human_category}</span>
                  )}
                </div>
                <div className="mt-3 flex gap-2">
                  <button className="rounded border px-3 py-1 text-sm" onClick={() => save(it.comment_id, true)}>
                    맞음
                  </button>
                  <button
                    className="rounded border px-3 py-1 text-sm"
                    onClick={() => setPicking(picking === it.comment_id ? null : it.comment_id)}
                  >
                    틀림
                  </button>
                </div>
                {picking === it.comment_id && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {SENTIMENTS.filter((c) => c !== it.ai_category).map((c) => (
                      <button
                        key={c}
                        title={SENTIMENT_GUIDE[c]}
                        className="rounded border px-2 py-1 text-left text-xs"
                        onClick={() => save(it.comment_id, false, c)}
                      >
                        {SENTIMENT_LABEL[c]}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>

          {data.history.length > 0 && (
            <section className="mt-12">
              <h2 className="mb-2 font-semibold">주별 맞은 비율</h2>
              <ul className="text-sm">
                {data.history.map((h) => (
                  <li key={h.week}>
                    {h.week} 주: {h.correct}/{h.total} ({Math.round((h.correct / h.total) * 100)}%)
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
