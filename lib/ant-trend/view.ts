/**
 * 개미 동향 화면에 쓰는 계산과 글 모양 (순수 함수 — DB·네트워크 없음).
 * 금액 단위는 모두 억원. 검산: npx tsx scripts/verify-ant-trend.ts
 */
import { BEHAVIOR_WINDOW_DAYS, type FundsDailyRow, type MarketDailyRow } from "./types";

/** 5일 합의 크기를 견줄 거래일 수 (약 1년) */
export const YEAR_DAYS = 250;

/** 두 시장 개인 순매수 합(억원). 한쪽이라도 없으면 null */
export function indivTotal(m: MarketDailyRow): number | null {
  return m.kospi_indiv_net_eok == null || m.kosdaq_indiv_net_eok == null
    ? null
    : m.kospi_indiv_net_eok + m.kosdaq_indiv_net_eok;
}

/** 20423 → "2.0조 원", 8605 → "8,605억 원". 부호는 붙이지 않는다(말로 적는다) */
export function money(eok: number): string {
  const a = Math.abs(Math.round(eok));
  return a >= 10000 ? `${(a / 10000).toFixed(1)}조 원` : `${a.toLocaleString("ko-KR")}억 원`;
}

/** "2.0조 원 순매도" */
export function netText(eok: number | null): string {
  if (eok == null) return "자료 없음";
  if (Math.round(eok) === 0) return "거의 0";
  return `${money(eok)} ${eok > 0 ? "순매수" : "순매도"}`;
}

const DOW = ["일", "월", "화", "수", "목", "금", "토"];
/** 2026-12-24 → "12/24(목)" */
export function shortDate(d: string): string {
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${DOW[new Date(`${d}T00:00:00Z`).getUTCDay()]})`;
}

export function daysApart(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

export interface FiveDay {
  from: string;
  to: string;
  sum: number;
  kospi: number;
  kosdaq: number;
  /** 같은 5거래일 동안 코스피 등락률(%) */
  kospiChgPct: number | null;
  /** 최근 YEAR_DAYS 개의 5일 합 가운데, 같은 방향으로 이보다 더 컸던 횟수 */
  biggerSameSide: number;
  comparedWith: number;
  /** 5일 합이 같은 방향으로 이어진 거래일 수 (오늘 포함) */
  streak: number;
}

/** rows 는 날짜 오름차순. 마지막 5거래일에 빈 값이 있으면 null (0으로 채우지 않는다) */
export function fiveDay(rows: MarketDailyRow[]): FiveDay | null {
  const N = BEHAVIOR_WINDOW_DAYS;
  const sums: (number | null)[] = [];
  for (let i = N - 1; i < rows.length; i++) {
    const t = rows.slice(i - N + 1, i + 1).map(indivTotal);
    sums.push(t.some((v) => v == null) ? null : (t as number[]).reduce((a, b) => a + b, 0));
  }
  const sum = sums.at(-1);
  if (sum == null) return null;
  const win = rows.slice(-N);
  const base = rows.at(-N - 1)?.kospi_close ?? null;
  const last = win[N - 1].kospi_close;
  const year = sums.slice(-YEAR_DAYS).filter((v): v is number => v != null);
  let streak = 0;
  for (let i = sums.length - 1; i >= 0; i--) {
    const v = sums[i];
    if (v == null || Math.sign(v) !== Math.sign(sum)) break;
    streak++;
  }
  return {
    from: win[0].date,
    to: win[N - 1].date,
    sum,
    kospi: win.reduce((a, r) => a + r.kospi_indiv_net_eok!, 0),
    kosdaq: win.reduce((a, r) => a + r.kosdaq_indiv_net_eok!, 0),
    kospiChgPct: base != null && last != null ? (last / base - 1) * 100 : null,
    biggerSameSide: year.filter((v) => (sum >= 0 ? v > sum : v < sum)).length,
    comparedWith: year.length,
    streak,
  };
}

export interface UpDown {
  days: number;
  up: number; // 코스피가 오른 날
  upSold: number; // 그중 개인이 순매도한 날
  down: number;
  downBought: number;
}

/** 코스피가 오른 날·내린 날에 개인(두 시장 합)이 어느 쪽이었나. 보합과 빈 값은 세지 않는다 */
export function upDown(rows: MarketDailyRow[]): UpDown {
  const r: UpDown = { days: rows.length, up: 0, upSold: 0, down: 0, downBought: 0 };
  for (const m of rows) {
    const t = indivTotal(m);
    if (t == null || m.kospi_chg_pct == null) continue;
    if (m.kospi_chg_pct > 0) {
      r.up++;
      if (t < 0) r.upSold++;
    } else if (m.kospi_chg_pct < 0) {
      r.down++;
      if (t > 0) r.downBought++;
    }
  }
  return r;
}

export type FundKey = "deposit_eok" | "credit_total_eok" | "unpaid_eok" | "forced_sale_eok";

export interface FundView {
  date: string;
  value: number;
  /** 5거래일 전 줄과의 차이. 그 줄에 값이 없으면 null */
  change: number | null;
  baseDate: string | null;
  points: { date: string; v: number }[];
}

export function fundView(rows: FundsDailyRow[], key: FundKey): FundView | null {
  let i = rows.length - 1;
  while (i >= 0 && rows[i][key] == null) i--;
  if (i < 0) return null;
  const value = rows[i][key]!;
  const base = rows[i - BEHAVIOR_WINDOW_DAYS];
  const bv = base?.[key] ?? null;
  return {
    date: rows[i].date,
    value,
    change: bv == null ? null : value - bv,
    baseDate: bv == null ? null : base.date,
    points: rows.filter((r) => r[key] != null).map((r) => ({ date: r.date, v: r[key]! })),
  };
}
