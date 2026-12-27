"use client";

import { useMemo, useState } from "react";
import { flowOf, groupDays, type FlowDay } from "@/lib/investor-flow-core";
import { dot, eok, pct, pill, shares, tone } from "./format";

const UNITS = [
  { id: "day", label: "일별" },
  { id: "week", label: "주별" },
  { id: "month", label: "월별" },
] as const;
const COLS = [
  { s: "foreign", label: "외국인" },
  { s: "institution", label: "기관" },
  { s: "individual", label: "개인" },
  { s: "other", label: "기타법인" },
] as const;
const FIRST = 10;

export function DailyTable({ days, baseClose, comparable }: { days: FlowDay[]; baseClose: number | null; comparable: boolean }) {
  const [unit, setUnit] = useState<(typeof UNITS)[number]["id"]>("day");
  const [byShares, setByShares] = useState(false);
  const [limit, setLimit] = useState(FIRST);
  const rows = useMemo(() => {
    const g = groupDays(days, unit);
    return g
      .map((r, i) => {
        const prev = i > 0 ? g[i - 1].close : baseClose;
        return { ...r, change: r.close && prev ? (r.close / prev - 1) * 100 : null };
      })
      .reverse();
  }, [days, unit, baseClose]);
  const inShares = byShares && comparable;
  const label = (r: { from: string; date: string }) =>
    unit === "month" ? `${r.date.slice(0, 7).replace("-", ".")}${r.from === days[0].date && Number(r.from.slice(8)) > 5 ? ` (${Number(r.from.slice(8))}일부터)` : ""}` : unit === "week" ? `${dot(r.from.slice(5))}~${dot(r.date.slice(5))}` : dot(r.date.slice(5));
  const long = days[0].date.slice(0, 4) !== days[days.length - 1].date.slice(0, 4);

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold tracking-tight">날짜별 순매수</h3>
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1.5" role="group" aria-label="묶는 단위">
            {UNITS.map((u) => (
              <button
                key={u.id}
                type="button"
                aria-pressed={unit === u.id}
                className={pill(unit === u.id)}
                onClick={() => {
                  setUnit(u.id);
                  setLimit(FIRST);
                }}
              >
                {u.label}
              </button>
            ))}
          </div>
          {comparable && (
            <button type="button" className={pill(false)} onClick={() => setByShares((v) => !v)}>
              {byShares ? "금액으로 보기" : "주식 수로 보기"}
            </button>
          )}
        </div>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        단위: {inShares ? "주" : "억원"}
        <span className="sm:hidden">{inShares && " · 옆으로 밀어 볼 수 있습니다"} · 기타법인은 화면을 가로로 돌리면 보입니다</span>
      </p>
      <div className="mt-1 overflow-x-auto rounded-xl border border-border bg-card" tabIndex={0} role="region" aria-label="날짜별 순매수 표">
        <table className="w-full whitespace-nowrap text-[13px] tabular-nums sm:text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-2.5 pl-3 pr-1 text-left font-medium sm:pl-4">{unit === "day" ? "날짜" : "기간"}</th>
              <th scope="col" className="px-1.5 py-2.5 text-right font-medium sm:px-3">종가</th>
              {COLS.map((c) => (
                <th key={c.s} scope="col" className={`px-1.5 py-2.5 text-right font-medium last:pr-3 sm:px-3 sm:last:pr-4 ${c.s === "other" ? "hidden sm:table-cell" : ""}`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((r, i) => (
              <tr key={r.date} className="border-t border-border">
                <th scope="row" className="py-2 pl-3 pr-1 text-left font-normal sm:pl-4">
                  {long && unit !== "month" && rows[i - 1]?.date.slice(0, 4) !== r.date.slice(0, 4) && <span className="block text-[11px] leading-tight text-muted-foreground">{r.date.slice(0, 4)}</span>}
                  {label(r)}
                </th>
                <td className="px-1.5 py-2 text-right sm:px-3">
                  {r.close !== null ? Math.round(r.close).toLocaleString("ko-KR") : "-"}
                  {r.change !== null && <span className={`block text-[11px] leading-tight sm:ml-1.5 sm:inline sm:text-xs ${tone(r.change)}`}>{pct(r.change)}</span>}
                </td>
                {COLS.map((c) => {
                  const f = flowOf(r, c.s);
                  const v = f && f[inShares ? 0 : 1];
                  return (
                    <td key={c.s} className={`px-1.5 py-2 text-right last:pr-3 sm:px-3 sm:last:pr-4 ${tone(v)} ${c.s === "other" ? "hidden sm:table-cell" : ""}`}>
                      {v === null ? <span title="거래정지이거나 자료가 없는 날입니다">-</span> : inShares ? shares(v) : eok(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > FIRST && (
        <div className="mt-3 flex gap-2">
          {limit < rows.length && (
            <button type="button" className={pill(false)} onClick={() => setLimit((n) => n + 30)}>
              더 보기 ({Math.min(limit, rows.length)}/{rows.length})
            </button>
          )}
          {limit > FIRST && (
            <button type="button" className={pill(false)} onClick={() => setLimit(FIRST)}>
              접기
            </button>
          )}
        </div>
      )}
    </section>
  );
}
