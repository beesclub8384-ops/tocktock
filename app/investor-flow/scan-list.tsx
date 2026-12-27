"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { SCAN_DAYS, SCAN_MIN_RATIO, type ScanResult } from "@/lib/investor-flow-core";
import { md, pct, pill, tone, won, wonAbs } from "./format";

const SORTS = [
  { id: "quiet", label: "주가가 덜 움직인 순" },
  { id: "ratio", label: "시가총액에 비해 많이 산 순" },
] as const;
const FIRST = 9;

export function ScanList() {
  const [scan, setScan] = useState<ScanResult | "failed" | null>(null);
  const [sort, setSort] = useState<(typeof SORTS)[number]["id"]>("quiet");
  const [limit, setLimit] = useState(FIRST);
  const period = useSearchParams().get("p") ?? "3";

  useEffect(() => {
    const ac = new AbortController();
    fetch("/api/accumulation-scan", { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: ScanResult) => setScan(j))
      .catch((e: Error) => {
        if (e.name !== "AbortError") setScan("failed");
      });
    return () => ac.abort();
  }, []);

  const list = useMemo(() => {
    if (!scan || scan === "failed") return [];
    return [...scan.signals].sort((a, b) => (sort === "ratio" ? b.ratio - a.ratio : Math.abs(a.priceChange) - Math.abs(b.priceChange)));
  }, [scan, sort]);

  return (
    <section className="mt-14">
      <h2 className="text-xl font-bold tracking-tight">외국인·기관은 사고 개인은 판 종목</h2>
      <p className="mt-1 max-w-3xl text-[15px] leading-relaxed text-muted-foreground">
        시가총액 1,000억~1조원이고 거래가 활발한 종목 가운데, 최근 {SCAN_DAYS}거래일 동안 외국인과 기관이 각각 순매수했고 둘을 합친 금액이 시가총액의 {SCAN_MIN_RATIO}% 이상이며 개인은 순매도한 종목입니다.{" "}
        <b className="text-foreground">앞으로 오른다는 뜻이 아닙니다.</b> 비슷한 조건을 3년치로 시험했을 때, 그 뒤 수익이 평균보다 뚜렷하게 낫지 않았습니다.
      </p>
      {scan === null && <div className="mt-4 h-48 animate-pulse rounded-xl bg-muted" role="status" aria-label="종목을 불러오고 있습니다" />}
      {scan === "failed" && <p className="mt-4 rounded-xl border border-border p-4 text-[15px]">지금은 이 목록을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>}
      {scan && scan !== "failed" && (
        <>
          <p className="mt-2 text-sm text-muted-foreground">
            {md(scan.startDate)} ~ {md(scan.endDate)} · {scan.checked.toLocaleString("ko-KR")}종목 중 {scan.signals.length}종목
          </p>
          {list.length === 0 ? (
            <p className="mt-4 rounded-xl border border-border p-4 text-[15px]">조건에 맞는 종목이 없습니다.</p>
          ) : (
            <>
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="정렬">
                {SORTS.map((s) => (
                  <button key={s.id} type="button" aria-pressed={sort === s.id} className={pill(sort === s.id)} onClick={() => setSort(s.id)}>
                    {s.label}
                  </button>
                ))}
              </div>
              <ul className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {list.slice(0, limit).map((s) => (
                  <li key={s.code}>
                    <Link
                      href={`/investor-flow?code=${s.code}&p=${period}`}
                      className="block h-full rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/50"
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <b className="truncate">{s.name}</b>
                        <span className="shrink-0 text-sm tabular-nums">
                          주가 <b className={tone(Math.abs(s.priceChange) < 0.05 ? 0 : s.priceChange)}>{pct(s.priceChange)}</b>
                        </span>
                      </span>
                      <span className="mt-1.5 block text-sm">
                        외국인·기관이 시가총액의 <b>{s.ratio.toFixed(1)}%</b> 순매수
                      </span>
                      <span className="mt-2.5 grid grid-cols-3 gap-2 text-xs tabular-nums">
                        {(
                          [
                            ["외국인", s.foreignNet],
                            ["기관", s.institutionNet],
                            ["개인", s.individualNet],
                          ] as const
                        ).map(([t, v]) => (
                          <span key={t}>
                            <span className="block text-muted-foreground">{t}</span>
                            <span className={`text-sm font-medium ${tone(v)}`}>{won(v)}</span>
                          </span>
                        ))}
                      </span>
                      <span className="mt-2 block text-xs tabular-nums text-muted-foreground">
                        시가총액 {wonAbs(s.marketCap)}원 · {SCAN_DAYS}일 중 {s.buyDays}일 순매수
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {list.length > FIRST && (
                <button type="button" className={`${pill(false)} mt-3`} onClick={() => setLimit((n) => (n >= list.length ? FIRST : n + 18))}>
                  {limit >= list.length ? "접기" : `더 보기 (${Math.min(limit, list.length)}/${list.length})`}
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
