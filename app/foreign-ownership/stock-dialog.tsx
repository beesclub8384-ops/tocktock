"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PERIODS, type ForeignSeries, type ForeignStockSummary, type PeriodKey } from "@/lib/types/foreign-ownership";
import { dateText, Diff, marketText, moneyText, tone } from "./format";
import { TrendChart, type ChartPeriod } from "./trend-chart";

const CHART_PERIODS: { id: ChartPeriod; label: string }[] = [
  ...PERIODS.filter((p) => p.key !== "w1").map((p) => ({ id: p.key as ChartPeriod, label: p.label })),
  { id: "y3", label: "3년" },
  { id: "all", label: "전체" },
];

export function StockDialog({ stock, initialPeriod, onClose }: { stock: ForeignStockSummary; initialPeriod: PeriodKey; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [period, setPeriod] = useState<ChartPeriod>(initialPeriod === "w1" ? "m1" : initialPeriod);
  const [series, setSeries] = useState<ForeignSeries | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // showModal 이 초점 가두기·Esc·맨 위 표시를 브라우저 기본 기능으로 해 준다
  useEffect(() => {
    const el = ref.current;
    const before = document.activeElement as HTMLElement | null;
    el?.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
      el?.close();
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/foreign-ownership?ticker=${stock.ticker}`, { signal: ctl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        setSeries((await r.json()) as ForeignSeries);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setFailed(true);
      });
    return () => ctl.abort();
  }, [stock.ticker, attempt]);

  const odd = series ? [...series.odd].reverse() : [];

  return (
    <dialog
      ref={ref}
      aria-labelledby="foreign-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/60 sm:m-auto sm:max-w-[760px] sm:rounded-2xl"
    >
      <div className="p-4 pb-8 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="foreign-dialog-title" className="truncate text-xl font-bold">
              {stock.name}
            </h2>
            <p className="text-xs text-muted-foreground">
              {stock.ticker} · {marketText(stock)}
              {stock.rank && ` 시가총액 ${stock.rank}위`} · {dateText(stock.date, true)} 기준
            </p>
          </div>
          <button type="button" aria-label="닫기" onClick={onClose} className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <X size={22} />
          </button>
        </div>

        {stock.idleSince && (
          <p className="mt-3 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm">
            <b>{dateText(stock.idleSince, true)}부터 거래가 없습니다.</b> 거래정지일 수 있으니 거래소 공시를 확인해 주세요. 그동안의 순매수는 0으로 나옵니다.
          </p>
        )}

        <p className="mt-3 text-3xl font-bold tabular-nums">{stock.ratio.toFixed(2)}%</p>

        <div role="group" aria-label="차트 기간" className="mt-4 flex gap-1 rounded-lg bg-muted p-1">
          {CHART_PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === period}
              onClick={() => setPeriod(p.id)}
              className={`min-h-10 flex-1 whitespace-nowrap rounded-md px-1 text-[13px] sm:text-sm ${p.id === period ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="mt-4 min-h-[372px]">
          {series ? (
            <TrendChart series={series} period={period} />
          ) : failed ? (
            <div role="alert" className="flex h-[340px] flex-col items-center justify-center gap-4 text-sm">
              차트 자료를 불러오지 못했습니다.
              <button
                type="button"
                onClick={() => {
                  setFailed(false);
                  setAttempt((n) => n + 1);
                }}
                className="min-h-11 rounded-md border border-border px-5 font-semibold hover:bg-accent"
              >
                다시 불러오기
              </button>
            </div>
          ) : (
            <div role="status" className="flex h-[340px] items-center justify-center text-sm text-muted-foreground">
              불러오는 중입니다.
            </div>
          )}
        </div>

        <table className="mt-4 w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="py-2 text-left font-medium">기간</th>
              <th scope="col" className="py-2 text-right font-medium">지분율 변화</th>
              <th scope="col" className="py-2 text-right font-medium">그중 매매 외<span className="hidden sm:inline"> (추정)</span></th>
              <th scope="col" className="py-2 text-right font-medium">외국인 순매수</th>
            </tr>
          </thead>
          <tbody>
            {PERIODS.map((p) => {
              const c = stock.changes[p.key];
              return (
                <tr key={p.key} className="border-b border-border/60">
                  <th scope="row" className="py-2 text-left font-normal">
                    {p.label}
                    {c && <span className="ml-1.5 hidden text-xs text-muted-foreground sm:inline">{c.from}부터</span>}
                  </th>
                  <td className="py-2 text-right font-semibold">
                    <Diff v={c?.diff} unit />
                  </td>
                  <td className="py-2 text-right">{c && c.other !== null && c.oddCount > 0 ? <Diff v={c.other} unit /> : <span className="text-muted-foreground">{!c ? "–" : c.other === null ? "확인 불가" : "없음"}</span>}</td>
                  <td className={`py-2 text-right tabular-nums ${tone(c?.eok)}`}>{c?.eok === null ? <span className="text-muted-foreground">자료 없음</span> : moneyText(c?.eok)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {odd.length > 0 && (
          <div className="mt-5 rounded-lg bg-muted/60 p-3 text-sm">
            <p className="font-semibold">순매수로 설명되지 않는 급변일</p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {odd.slice(0, 8).map((o) => (
                <li key={o.date} className="whitespace-nowrap">
                  {dateText(o.date, true)} <Diff v={o.diff} unit />
                </li>
              ))}
              {odd.length > 8 && <li className="text-muted-foreground">외 {odd.length - 8}일</li>}
            </ul>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              자사주 소각이나 증자로 주식 수가 바뀌었을 수 있습니다. 원인은 그 무렵 공시에서 확인해 주세요. 2023년 12월 이후만 가려낸 것입니다.
            </p>
          </div>
        )}
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          {series && series.removed.length > 0 && `자료 오류로 보고 뺀 날: ${series.removed.map((r) => (r.from === r.to ? r.from : `${r.from}~${r.to.slice(5)}`)).join(", ")}.`}
        </p>
      </div>
    </dialog>
  );
}
