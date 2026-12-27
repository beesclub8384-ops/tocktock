/**
 * 개미 동향 판정 규칙 (순수 함수 — DB·네트워크 없음).
 *
 * 규칙을 바꾸면 scripts/verify-ant-trend.mjs 를 같이 고치고 돌린다.
 */
import {
  BEHAVIOR_WINDOW_DAYS,
  MIN_COMMENTS_FOR_MOOD,
  type BehaviorSide,
  type MoodSide,
  type Quadrant,
  type Sentiment,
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
 *
 * confirmedThrough: 수집이 끝까지 성공한 마지막 날짜(confirmedThrough 함수).
 *   date 가 평일인데 그날 줄이 없으면 휴장인지 수집 실패인지 구분해야 한다.
 *   confirmedThrough 가 date 이상이면 휴장으로 보고, 아니면 보류한다
 *   (2026-12-04 수집 실패 때 전날까지의 합이 그날 판정으로 쓰인 문제).
 */
export function behaviorFor(
  date: string,
  market: MarketNet[],
  confirmedThrough: string,
): { side: BehaviorSide | null; sumEok: number | null; daysUsed: number } {
  const days = market
    .filter((m) => m.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, BEHAVIOR_WINDOW_DAYS);

  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekday = dow >= 1 && dow <= 5;
  if (weekday && days[0]?.date !== date && confirmedThrough < date) {
    return { side: null, sumEok: null, daysUsed: days.length };
  }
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

/**
 * 긍정 댓글 수와 부정 댓글 수를 비교한다. 같으면 "even"(판정 보류).
 * 빼기는 세지 않는다. (저장 칸 이름은 예전대로 bright=긍정, dark=부정)
 * 둘을 합쳐 MIN_COMMENTS_FOR_MOOD 개가 안 되면 판정하지 않는다 (2026-11-27 은 5개로 판정됐다).
 */
export function moodFor(counts: Partial<Record<Sentiment, number>>): {
  side: MoodSide | null;
  bright: number;
  dark: number;
} {
  const bright = counts.positive ?? 0;
  const dark = counts.negative ?? 0;
  if (bright + dark < MIN_COMMENTS_FOR_MOOD) return { side: null, bright, dark };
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

/**
 * 시장 줄의 저장 시각들로 "여기까지는 수집이 확인됐다"는 날짜를 낸다.
 * 성공한 수집은 모든 줄의 updated_at 을 새로 쓴다. 그날 저녁에는 원자료에 당일 줄이 늦게 올라올 수도 있어
 * 휴장인지 알 수 없다. 그래서 다음 날 이후에 받은 자료에도 줄이 없을 때만 휴장으로 본다 → 받은 날의 전날까지 확인.
 */
export function confirmedThrough(updatedAts: string[]): string {
  const last = updatedAts.reduce((m, x) => Math.max(m, Date.parse(x) || 0), 0);
  return kstDate(new Date(last - 24 * 3600 * 1000));
}

/** 주어진 날짜(YYYY-MM-DD)가 속한 주의 월요일 */
export function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0=일
  const diff = dow === 0 ? 6 : dow - 1;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}
