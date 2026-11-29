/**
 * 개미 동향 판정 규칙 (순수 함수 — DB·네트워크 없음).
 *
 * 규칙을 바꾸면 scripts/verify-ant-trend.mjs 를 같이 고치고 돌린다.
 */
import {
  BEHAVIOR_WINDOW_DAYS,
  BRIGHT,
  DARK,
  type BehaviorSide,
  type Category,
  type MoodSide,
  type Quadrant,
} from "./types";

export interface MarketNet {
  date: string; // YYYY-MM-DD
  kospi_indiv_net_eok: number | null;
  kosdaq_indiv_net_eok: number | null;
}

/**
 * date 이하의 최근 거래일 BEHAVIOR_WINDOW_DAYS 개를 골라
 * 코스피+코스닥 개인 순매수 합(억원)을 낸다.
 * 값이 빠진 날은 건너뛰지 않고 그 날을 "모름"으로 보고 판정을 보류한다
 * (빠진 날을 0으로 채우면 조용히 틀린 판정이 나온다).
 */
export function behaviorFor(
  date: string,
  market: MarketNet[],
): { side: BehaviorSide | null; sumEok: number | null; daysUsed: number } {
  const days = market
    .filter((m) => m.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, BEHAVIOR_WINDOW_DAYS);

  if (days.length < BEHAVIOR_WINDOW_DAYS) {
    return { side: null, sumEok: null, daysUsed: days.length };
  }
  let sum = 0;
  for (const d of days) {
    if (d.kospi_indiv_net_eok == null || d.kosdaq_indiv_net_eok == null) {
      return { side: null, sumEok: null, daysUsed: days.length };
    }
    sum += d.kospi_indiv_net_eok + d.kosdaq_indiv_net_eok;
  }
  const side: BehaviorSide | null = sum > 0 ? "buy" : sum < 0 ? "sell" : null;
  return { side, sumEok: Math.round(sum), daysUsed: days.length };
}

/** 밝은 댓글 수와 어두운 댓글 수를 비교한다. 같으면 "even"(판정 보류). */
export function moodFor(counts: Partial<Record<Category, number>>): {
  side: MoodSide | null;
  bright: number;
  dark: number;
} {
  const bright = BRIGHT.reduce((s, c) => s + (counts[c] ?? 0), 0);
  const dark = DARK.reduce((s, c) => s + (counts[c] ?? 0), 0);
  if (bright === 0 && dark === 0) return { side: null, bright, dark };
  const side: MoodSide = bright > dark ? "bright" : dark > bright ? "dark" : "even";
  return { side, bright, dark };
}

export function quadrantFor(
  behavior: BehaviorSide | null,
  mood: MoodSide | null,
): Quadrant | null {
  if (!behavior || !mood || mood === "even") return null;
  return `${mood}_${behavior}` as Quadrant;
}

/** timestamptz(ISO) → 한국 시간 기준 날짜 YYYY-MM-DD */
export function kstDate(iso: string | Date): string {
  const t = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  return new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 주어진 날짜(YYYY-MM-DD)가 속한 주의 월요일 */
export function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0=일
  const diff = dow === 0 ? 6 : dow - 1;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}
