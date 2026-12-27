import type { CreditBalanceItem, OverheatIndexItem } from "@/lib/types/credit-balance";

export type LoanItem = Pick<CreditBalanceItem, "date" | "totalLoan" | "kospiLoan" | "kosdaqLoan">;

/**
 * 빚투(/credit) 화면의 요약 계산 — 순수 함수만 둔다.
 * 규칙을 바꾸면 `npx tsx scripts/verify-credit-summary.ts` 를 돌린다.
 *
 * 구간 이름은 "시장 크기에 비해 빌린 돈이 얼마나 큰가"만 뜻한다. 주가 전망이 아니다.
 * (2026-12-27 재계산: 구간이 높다고 이후 하락이 차례로 늘지 않았고, 0.85% 이상이던 날은
 *  거의 모두 2020~2022년 한 시기에 몰려 있어 예전의 "안전/관심/주의/위험" 이름을 뺐다)
 */
export const RATIO_LINES = { normal: 0.5, high: 0.75, veryHigh: 0.85 } as const; // 단위: %

export type RatioLevel = "낮음" | "보통" | "높음" | "매우 높음";

export function ratioLevel(index: number): RatioLevel {
  if (index >= RATIO_LINES.veryHigh) return "매우 높음";
  if (index >= RATIO_LINES.high) return "높음";
  if (index >= RATIO_LINES.normal) return "보통";
  return "낮음";
}

/** YYYY-MM-DD 에서 달력으로 n개월 전. 그달에 없는 날이면 그달 마지막 날로 맞춘다 */
export function monthsBefore(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) - n;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12; // 0~11
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`;
}

/** 날짜 오름차순 배열에서 date 이전(그날 포함) 마지막 항목 */
export function lastOnOrBefore<T extends { date: string }>(rows: T[], date: string): T | null {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].date <= date) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? rows[lo - 1] : null;
}

export interface LoanSummary {
  latest: LoanItem;
  /** 한 달 전(달력 기준) 자료 */
  monthAgo: LoanItem;
  changeEok: number; // 억원
  changePct: number; // %
  peak: LoanItem;
  /** 최고치와 비교한 값(%). 지금이 최고면 0 */
  fromPeakPct: number;
}

export function summarizeLoans(rows: LoanItem[]): LoanSummary | null {
  const latest = rows[rows.length - 1];
  if (!latest) return null;
  const monthAgo = lastOnOrBefore(rows, monthsBefore(latest.date, 1));
  if (!monthAgo) return null;
  const peak = rows.reduce((a, b) => (b.totalLoan > a.totalLoan ? b : a));
  const changeEok = latest.totalLoan - monthAgo.totalLoan;
  return {
    latest,
    monthAgo,
    changeEok,
    changePct: (changeEok / monthAgo.totalLoan) * 100,
    peak,
    fromPeakPct: (latest.totalLoan / peak.totalLoan - 1) * 100,
  };
}

export interface RatioSummary {
  latest: OverheatIndexItem;
  level: RatioLevel;
  /** 최근 5년 가운데 지금보다 비율이 낮았던 날의 몫(%) */
  lowerSharePct: number;
  avg5y: number;
}

export function summarizeRatio(rows: OverheatIndexItem[]): RatioSummary | null {
  const latest = rows[rows.length - 1];
  if (!latest) return null;
  const from = monthsBefore(latest.date, 60);
  const recent = rows.filter((r) => r.date >= from);
  return {
    latest,
    level: ratioLevel(latest.index),
    lowerSharePct: (recent.filter((r) => r.index < latest.index).length / recent.length) * 100,
    avg5y: recent.reduce((s, r) => s + r.index, 0) / recent.length,
  };
}

export type Range = "1y" | "5y" | "all";

/** 그 주 월요일 날짜 — 해가 바뀌는 주도 한 묶음이 되게 날짜로 묶는다 */
function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** 보는 기간만큼 자르고, 길면 주·월의 마지막 자료만 남긴다 (1년=매일, 5년=주, 전체=월) */
export function sliceForRange<T extends { date: string }>(rows: T[], range: Range): T[] {
  const last = rows[rows.length - 1];
  if (!last || range === "all") return pickLast(rows, (r) => r.date.slice(0, 7));
  const from = monthsBefore(last.date, range === "1y" ? 12 : 60);
  const cut = rows.filter((r) => r.date >= from);
  return range === "1y" ? cut : pickLast(cut, (r) => weekKey(r.date));
}

function pickLast<T>(rows: T[], key: (row: T) => string): T[] {
  return rows.filter((r, i) => i === rows.length - 1 || key(r) !== key(rows[i + 1]));
}

/** 억원 → "26.04조" */
export function toJo(eok: number, digits = 2): string {
  return `${(eok / 10000).toFixed(digits)}조`;
}
