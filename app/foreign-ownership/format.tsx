import type { ForeignStockSummary, PeriodChange } from "@/lib/types/foreign-ownership";

export const UP = "text-red-600 dark:text-red-400";
export const DOWN = "text-blue-600 dark:text-blue-400";
export const tone = (v: number | null | undefined) => (!v ? "text-muted-foreground" : v > 0 ? UP : DOWN);

/** 2026-12-23 → 12월 23일 (올해가 아닐 수 있는 곳은 withYear) */
export function dateText(date: string, withYear = false): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${withYear ? `${y}년 ` : ""}${m}월 ${d}일`;
}

/** 지분율 변화 (%p) */
export function Diff({ v, unit = false }: { v: number | null | undefined; unit?: boolean }) {
  if (v === null || v === undefined) return <span className="text-muted-foreground">–</span>;
  return (
    <span className={`whitespace-nowrap tabular-nums ${tone(v)}`}>
      {v !== 0 && <span aria-hidden="true" className="mr-0.5 text-[0.7em]">{v > 0 ? "▲" : "▼"}</span>}
      {v > 0 ? "+" : v < 0 ? "−" : ""}
      {Math.abs(v).toFixed(2)}
      {unit && "%p"}
    </span>
  );
}

/** 억원 → +1.2조 / −3,456억 */
export function moneyText(eok: number | null | undefined): string {
  if (eok === null || eok === undefined) return "–";
  const a = Math.abs(eok);
  const sign = eok > 0 ? "+" : eok < 0 ? "−" : "";
  if (a >= 10000) return `${sign}${(a / 10000).toFixed(a >= 100000 ? 0 : 1)}조`;
  if (a > 0 && a < 10) return `${sign}${a.toFixed(a < 1 ? 1 : 0)}억`;
  return `${sign}${Math.round(a).toLocaleString("ko-KR")}억`;
}

/** 지분율과 실제 매매의 방향이 어긋났거나, 매매로 설명되지 않는 급변이 섞였으면 짧은 이유 */
export function mismatch(c: PeriodChange | null): string | null {
  if (!c) return null;
  if (c.other !== 0) return "매매 외 변화 포함";
  return null;
}

export const marketText = (s: Pick<ForeignStockSummary, "market">) => (s.market === "KOSPI" ? "코스피" : "코스닥");
