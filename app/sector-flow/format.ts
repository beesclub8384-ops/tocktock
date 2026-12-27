import type { CSSProperties } from "react";

/** 업종별 주가 흐름 화면에서 함께 쓰는 표시 규칙과 자료 모양 (서버·브라우저 공용, 외부 호출 없음) */

export type Num = number | null;

export type PeriodId = "w1" | "mtd" | "w8" | "m3";

export interface FlowPeriod {
  id: PeriodId;
  /** 탭 이름 */
  tab: string;
  /** 'YYYY-MM-DD' 시작일(이날 종가 대비) */
  from: string | null;
  to: string;
  note: string;
}

export interface FlowRow {
  key: string;
  name: string;
  category: string;
  isIndex: boolean;
  /** 어떤 상품 가격으로 보는지 (예: "KODEX 반도체 ETF") */
  basis: string;
  caution: string | null;
  vals: Record<PeriodId, Num>;
  peakDate: string | null;
  fromPeak: Num;
  weekly: Num[];
  monthly: Num[];
}

export interface FlowWeek {
  end: string;
  days: number;
  /** 아직 금요일 장이 끝나지 않은 주 */
  open: boolean;
}

export interface ChartPeriod {
  id: string;
  tab: string;
  basis: string;
  /** 점의 날짜 */
  dates: string[];
  series: { key: string; name: string; values: Num[] }[];
  market: Num[];
}

/** 소수 자리까지 반올림한 등락률. -0.0% 는 0.0% 로 적는다 */
export function fp(v: Num, d = 1): string {
  if (v === null) return "–";
  const t = v.toFixed(d);
  if (Number(t) === 0) return `${(0).toFixed(d)}%`;
  return `${v > 0 ? "+" : ""}${t}%`;
}

/** 표의 좁은 칸용: 부호 + 정수 */
export function fi(v: Num): string {
  if (v === null) return "–";
  const t = v.toFixed(0);
  if (Number(t) === 0) return "0";
  return `${v > 0 ? "+" : ""}${t}`;
}

/** 단위를 줄 제목에 적은 칸용: 부호 + 소수 첫째 자리 */
export function f1(v: Num): string {
  return fp(v).replace("%", "");
}

/** '2026-12-24' → '12/24' */
export function md(day: string): string {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
}

/** '2026-12-24' → '26.12.24' */
export function ymdShort(day: string): string {
  return `${day.slice(2, 4)}.${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}`;
}

/** '2026-12-24' → '2026년 12월 24일' */
export function ymdLong(day: string): string {
  return `${day.slice(0, 4)}년 ${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일`;
}

/** 부호에 따른 글자색 — 상승 빨강, 하락 파랑 */
export function signColor(v: Num): string {
  if (v === null || Number(v.toFixed(1)) === 0) return "text-muted-foreground";
  return v > 0 ? "text-red-600 dark:text-red-400" : "text-blue-600 dark:text-blue-400";
}

/** 등락 배경색 — cap% 에서 가장 진하다. 가장 진해도 본문 글자색이 읽히는 농도까지만 쓴다 */
export function heat(v: Num, cap: number): CSSProperties | undefined {
  if (v === null) return undefined;
  const t = Math.max(-1, Math.min(1, v / cap));
  const a = Math.pow(Math.abs(t), 0.75) * 0.62;
  return { backgroundColor: t >= 0 ? `rgba(220,38,38,${a.toFixed(2)})` : `rgba(37,99,235,${a.toFixed(2)})` };
}
