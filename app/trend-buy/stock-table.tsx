"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  formatPrice,
  HOLD_LABEL,
  STATE_LABEL,
  type TrendBuyRow,
  type TrendBuyState,
} from "@/lib/trend-buy-format";

type Filter = "all" | TrendBuyState | "hold";
type Market = "KR" | "US";
type Sort = "gap" | "cap" | "name";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "전체" },
  { id: "near", label: "10% 이내" },
  { id: "below1", label: "1차와 2차 사이" },
  { id: "below2", label: "2차 아래" },
  { id: "wait", label: "아직 멂" },
  { id: "hold", label: "매수선 없음" },
];
const PAGE = 50;

/** 종가가 1차 매수선보다 몇 % 위(+)·아래(-)인지 */
function gapOf(r: TrendBuyRow): number | null {
  return r[7] === null ? null : (r[3] / r[7] - 1) * 100;
}

export function StockTable({ rows }: { rows: TrendBuyRow[] }) {
  const [market, setMarket] = useState<Market>("KR");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("gap");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const hasCap = useMemo(() => rows.some((r) => r[5] !== null && r[5] > 0), [rows]);

  const q = query.trim().toLowerCase();
  // 검색하면 시장·상태와 상관없이 전체에서 찾는다 (찾는 종목이 다른 탭에 있어 안 보이는 일이 없게)
  const inMarket = useMemo(() => rows.filter((r) => (market === "US") === (r[2] === "US")), [rows, market]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: inMarket.length };
    for (const r of inMarket) c[r[6] ? "hold" : (r[9] as string)] = (c[r[6] ? "hold" : (r[9] as string)] ?? 0) + 1;
    return c;
  }, [inMarket]);

  const list = useMemo(() => {
    const src = q
      ? rows.filter((r) => r[1].toLowerCase().includes(q) || r[0].toLowerCase().includes(q))
      : inMarket.filter((r) => (filter === "all" ? true : filter === "hold" ? r[6] !== null : r[9] === filter));
    const byName = (a: TrendBuyRow, b: TrendBuyRow) => a[1].localeCompare(b[1], "ko");
    return [...src].sort((a, b) => {
      if (sort === "name") return byName(a, b);
      if (sort === "cap") return (b[5] ?? 0) - (a[5] ?? 0) || byName(a, b);
      const x = gapOf(a);
      const y = gapOf(b);
      if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0) || byName(a, b);
      return Math.abs(x) - Math.abs(y);
    });
  }, [rows, inMarket, q, filter, sort]);

  const pill = (on: boolean) =>
    `whitespace-nowrap rounded-full border px-3 py-1.5 text-sm ${on ? "border-foreground bg-foreground font-bold text-background" : "border-border text-muted-foreground"}`;

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-lg border border-border text-sm">
          {(["KR", "US"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={market === m}
              onClick={() => {
                setMarket(m);
                setShown(PAGE);
              }}
              className={`px-4 py-2 ${market === m ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`}
            >
              {m === "KR" ? "한국" : "미국"}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShown(PAGE);
          }}
          placeholder="종목 이름이나 코드"
          aria-label="종목 찾기"
          className="h-10 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base sm:w-60"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label="정렬"
          className="h-10 rounded-lg border border-border bg-background px-2 text-sm"
        >
          <option value="gap">1차 매수선에 가까운 순</option>
          {hasCap && market === "KR" && <option value="cap">시가총액 큰 순</option>}
          <option value="name">이름 순</option>
        </select>
      </div>

      {q ? (
        <p className="mt-3 text-sm text-muted-foreground">한국·미국 전체에서 찾은 종목 {list.length.toLocaleString()}개</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => {
                setFilter(f.id);
                setShown(PAGE);
              }}
              className={pill(filter === f.id)}
            >
              {f.label} {(counts[f.id] ?? 0).toLocaleString()}
            </button>
          ))}
        </div>
      )}

      <table className="mt-4 w-full table-fixed text-[13px] tabular-nums sm:text-sm">
        <colgroup>
          <col className="w-[31%] sm:w-[30%]" />
          <col className="w-[24%] sm:w-[16%]" />
          <col className="w-[24%] sm:w-[16%]" />
          <col className="hidden sm:table-column sm:w-[16%]" />
          <col className="w-[21%] sm:w-[22%]" />
        </colgroup>
        <thead>
          <tr className="border-b border-border text-right text-xs text-muted-foreground">
            <th className="py-2 text-left font-normal">종목</th>
            <th className="py-2 font-normal">종가</th>
            <th className="py-2 font-normal">1차</th>
            <th className="hidden py-2 font-normal sm:table-cell">2차</th>
            <th className="py-2 font-normal">1차보다</th>
          </tr>
        </thead>
        <tbody>
          {list.slice(0, shown).map((r) => {
            const g = gapOf(r);
            return (
              <tr key={r[0]} className="border-b border-border/60 text-right align-top">
                <td className="py-2.5 pr-2 text-left">
                  <Link href={`/trend-buy/${encodeURIComponent(r[0])}`} prefetch={false} className="block font-semibold underline-offset-2 hover:underline">
                    <span className="break-words">{r[1]}</span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {r[0].replace(/\.(KS|KQ)$/, "")} · {r[2] === "KOSPI" ? "코스피" : r[2] === "KOSDAQ" ? "코스닥" : "미국"}
                    </span>
                  </Link>
                </td>
                <td className="whitespace-nowrap py-2.5">{formatPrice(r[3], r[2])}</td>
                {g === null ? (
                  <td className="py-2.5 text-muted-foreground" colSpan={3}>
                    {r[6] ? HOLD_LABEL[r[6]] : "–"}
                  </td>
                ) : (
                  <>
                    <td className="whitespace-nowrap py-2.5 font-semibold">{formatPrice(r[7], r[2])}</td>
                    <td className="hidden py-2.5 sm:table-cell">{formatPrice(r[8], r[2])}</td>
                    <td className="py-2.5">
                      {Math.abs(g) < 0.5 ? "거의 닿음" : g > 0 ? `${g.toFixed(0)}% 위` : `${Math.abs(g).toFixed(0)}% 아래`}
                      <span className="hidden text-xs text-muted-foreground sm:block">{r[9] ? STATE_LABEL[r[9]] : ""}</span>
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {list.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">맞는 종목이 없습니다.</p>}
      {list.length > shown && (
        <button
          type="button"
          onClick={() => setShown(shown + PAGE * 2)}
          className="mt-4 h-11 w-full rounded-lg border border-border text-sm font-semibold"
        >
          더 보기 ({shown.toLocaleString()} / {list.length.toLocaleString()})
        </button>
      )}
    </section>
  );
}
