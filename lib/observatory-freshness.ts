/**
 * 관측소 — 오래된 자료 경고 (미션 13, 2026-12-08)
 *
 * 왜: 2026-12 에 CRE(FDIC 양식 변경)와 국채 입찰(Fiscal Data 갱신 멈춤)이 몇 주씩 갱신되지 않았는데 화면에는
 *   아무 표시가 없었다. 숫자는 맞았지만 "지금 판정" 처럼 보였다. 그래서 지표마다 "이 날짜보다 오래되면 지연"
 *   기준을 정하고, 지연이면 카드·섹션 요약·상세 페이지 상단과 cron warnings 에 알린다.
 *   ⚠ 판정 값과 색은 바꾸지 않는다. 마지막 자료 기준 판정이라는 사실만 덧붙인다.
 *
 * 기준 (결정 로그 25-3 에 선언, 한 번만 정한다)
 *   - 일·주 단위: "오늘(UTC 날짜) − 마지막 자료 날짜" 가 maxDays 를 **넘으면** 지연.
 *     maxDays = 평소 가장 늙었을 때의 나이(발표 시차 + 주기) + 휴일로 발표가 하루이틀 밀리는 여유.
 *     기존 기준(RRP 5일, 재할인 창구·지급준비금 14일)은 그대로 쓴다.
 *   - 분기·월 단위: "지금쯤 나와 있어야 할 기간" 보다 저장된 마지막 기간이 앞서면 지연.
 *     FDIC 는 수집기와 같은 expectedLatestQuarter()(분기 말 + 약 2개월), 나머지는 기간 말 + lagDays.
 * 이 사이트의 수집 cron 은 평일 UTC 13:00 한 번이라, 아래 "평소 나이" 는 그 시각 기준으로 셌다.
 */
import { expectedLatestQuarter, quarterOrder } from "@/lib/observatory-banks";
import {
  DW_STALE_DAYS,
  RESERVES_STALE_DAYS,
  RRP_STALE_DAYS,
  daysSinceObservation,
} from "@/lib/observatory-constants";

export type FreshnessRule =
  | { kind: "days"; maxDays: number }
  | { kind: "fdic-quarter"; graceDays: number }
  | { kind: "quarter"; lagDays: number }
  | { kind: "month"; lagDays: number };

/* ── 일·주 단위 ─────────────────────────────────────────────── */

/** 역레포 — 기존 RRP_STALE_DAYS(일간, 주말·공휴일 넘겨도 5일) 그대로 */
export const FRESH_RRP: FreshnessRule = { kind: "days", maxDays: RRP_STALE_DAYS };
/** SRF — 역레포와 같은 뉴욕 연은 당일 발표(오후) → 다음 평일 수집. 같은 5일 */
export const FRESH_SRF: FreshnessRule = { kind: "days", maxDays: 5 };
/**
 * SOFR−IORB — SOFR 은 다음 영업일 오전 8시(미 동부) 발표라, 겨울(동부 표준시)에는 cron(UTC 13:00 = 오전 8시)과
 * 겹쳐 하루 늦게 잡힐 수 있다. 평소 최대 5일(목요일 값이 화요일 수집 전까지), 월요일 휴일이면 6일 → 7일.
 */
export const FRESH_SOFR: FreshnessRule = { kind: "days", maxDays: 7 };
/** 재할인 창구 — 기존 DW_STALE_DAYS(주간 H.4.1) 그대로 */
export const FRESH_DW: FreshnessRule = { kind: "days", maxDays: DW_STALE_DAYS };
/** 지급준비금 — 기존 RESERVES_STALE_DAYS(주간 H.4.1) 그대로 */
export const FRESH_RESERVES: FreshnessRule = { kind: "days", maxDays: RESERVES_STALE_DAYS };
/**
 * 연준 H.8(예금 유출 주간 · 비은행 금융기관 대출) — 수요일 기준 값이 9일 뒤 금요일 오후에 나와 월요일 수집에서 잡힌다
 * (실측: 2026-11-25 값이 12-08 월요일에 들어옴, 13일). 다음 값이 들어오기 직전 나이는 20일, 휴일 여유 4일 → 24일.
 */
export const FRESH_H8: FreshnessRule = { kind: "days", maxDays: 24 };
/**
 * CFTC 선물 포지션(국채 베이시스) — 화요일 기준 값이 금요일 오후에 나와 월요일 수집에서 잡힌다(6일).
 * 다음 값 직전 나이 13일, 휴일로 발표가 월요일로 밀리면 하루 더, 여유 포함 17일.
 */
export const FRESH_CFTC: FreshnessRule = { kind: "days", maxDays: 17 };
/**
 * 뉴욕 연은 프라이머리 딜러 통계 — 수요일 기준 값이 다음 주 목요일 오후에 나와 금요일 수집에서 잡힌다(9일).
 * 다음 값 직전 나이 16일, 휴일 여유 4일 → 20일.
 */
export const FRESH_DEALERS: FreshnessRule = { kind: "days", maxDays: 20 };
/**
 * 10년물 금리(연준 H.15) — 그날 값이 다음 영업일 오후에 나와 그다음 평일 수집에서 잡힌다.
 * 평소 최대 5일(목요일 값이 화요일 수집 전까지), 월요일 휴일이면 6일 → 7일.
 */
export const FRESH_H15: FreshnessRule = { kind: "days", maxDays: 7 };
/**
 * 국채 입찰 — 이 지표가 쓰는 명목 이표채 입찰은 보통 한 달에 7번이다(2026년 10·11월 각 7번). 25일 넘게 새 입찰이
 * 없으면 지연(미션 13 에서 21일로 정했다가 사용자 지시로 25일로 바꿈, 2026-12-09).
 * 근거: 2009년 이후 입찰일 1,323개를 다시 센 결과 가장 긴 간격은 20일, "직전 입찰 → 다음 입찰 뒤 첫 평일 수집" 최대 나이는
 *   21일(4번: 2011-12-21→2012-01-10, 2012-12-19→2013-01-08, 2015-10-08→10-28, 2022-11-22→12-12). 25일이면 4일 여유라
 *   그런 간격에 cron 이 며칠 빠져도 가짜 지연이 뜨지 않는다. 2026-10-08 ~ 12-07 Fiscal Data 멈춤은 이 기준이면 11-03 부터 지연.
 */
export const FRESH_AUCTIONS: FreshnessRule = { kind: "days", maxDays: 25 };

/* ── 분기·월 단위 ───────────────────────────────────────────── */

/**
 * FDIC 분기 보고서(채권 미실현손실 · 예금 유출 분기 · CRE) — 수집기와 같은 expectedLatestQuarter() 에 7일 여유.
 * 수집기는 expectedLatestQuarter() 가 넘어가는 날(3·6·9·12월 1일 0시 UTC)부터 받는데 첫 수집은 그 뒤 첫 평일 13시 UTC 라,
 * 여유 없이 같은 함수를 쓰면 분기마다 정상인데도 13~61시간 지연으로 떴다(독립 검증 25-7 지적 1). 그래서 "7일 전 시점의
 * 예상 분기" 와 비교한다 — 1일부터 7일 동안 수집이 계속 실패해야 지연으로 뜬다.
 */
export const FRESH_FDIC: FreshnessRule = { kind: "fdic-quarter", graceDays: 7 };
/** 연준 Z.1(FHLB) — 분기 말 뒤 약 10주에 나온다. 3주 여유를 두어 분기 말 + 90일 */
export const FRESH_Z1: FreshnessRule = { kind: "quarter", lagDays: 90 };
/** 연준 상각률(CHGDEL) — 분기 말 뒤 7~8주에 나온다(2026Q2 는 8월 25일). 여유를 두어 분기 말 + 75일 */
export const FRESH_CHARGEOFFS: FreshnessRule = { kind: "quarter", lagDays: 75 };
/**
 * 연준 SCOOS — 분기 둘째 달에 조사하고 **같은 분기 마지막 달**에 발표한다(2025-12-18, 2026-03-26, 06-25, 09-24 발표 —
 * 독립 검증 25-7 지적 2로 정정. 처음엔 "다음 달 안" 으로 잘못 알고 +60일로 했다). 분기 말 + 20일.
 */
export const FRESH_SCOOS: FreshnessRule = { kind: "quarter", lagDays: 20 };
/**
 * SEC 공시(대형 기술기업 설비투자) — 분기 보고서(10-Q)는 분기 말 40일, 연간 보고서(10-K, 4분기)는 60일 안에 낸다.
 * 늦은 쪽(60일)에 여유를 두어 분기 말 + 70일
 */
export const FRESH_SEC: FreshnessRule = { kind: "quarter", lagDays: 70 };
/** 재무부 TIC — 매달 중순(대개 18일 무렵)에 두 달 전 달 값을 낸다(월말 + 약 48일). 여유를 두어 월말 + 60일 */
export const FRESH_TIC: FreshnessRule = { kind: "month", lagDays: 60 };
/**
 * 연준 GZ 신용 스프레드 CSV — 발표 일정이 공지되지 않는다. 지금 12월 초에 10월 값이 있다(월말 + 약 40일).
 * 일정이 불규칙해 넉넉히 월말 + 75일
 */
export const FRESH_GZ: FreshnessRule = { kind: "month", lagDays: 75 };

/* ── 계산 ─────────────────────────────────────────────────── */

const DAY = 86_400_000;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

/** "2026Q2" → "2026-06-30" */
export function quarterEndDate(q: string): string | null {
  const m = /^(\d{4})Q([1-4])$/.exec(q);
  if (!m) return null;
  return ymd(Date.UTC(Number(m[1]), Number(m[2]) * 3, 0));
}

/** "2026-09" → "2026-09-30" */
export function monthEndDate(month: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  return ymd(Date.UTC(Number(m[1]), Number(m[2]), 0));
}

/** 기간 말 + lagDays 가 오늘 이전인 가장 최근 분기 */
function expectedQuarterByLag(lagDays: number, now: Date): string {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let y = now.getUTCFullYear();
  let q = Math.floor(now.getUTCMonth() / 3) + 1;
  for (;;) {
    const end = Date.UTC(y, q * 3, 0);
    if (end + lagDays * DAY <= today) return `${y}Q${q}`;
    q -= 1;
    if (q === 0) {
      q = 4;
      y -= 1;
    }
  }
}

/** 기간 말 + lagDays 가 오늘 이전인 가장 최근 달 */
function expectedMonthByLag(lagDays: number, now: Date): string {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let y = now.getUTCFullYear();
  let m = now.getUTCMonth() + 1;
  for (;;) {
    const end = Date.UTC(y, m, 0);
    if (end + lagDays * DAY <= today) return `${y}-${String(m).padStart(2, "0")}`;
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
}

/** 지연된 자료 한 갈래 */
export interface StalePart {
  /** 여러 갈래를 합친 지표에서 어느 갈래인지 (예: "분기 파트"). 하나뿐이면 없음 */
  part?: string;
  /** 마지막 자료의 기준일 YYYY-MM-DD (분기·월은 기간 말일) */
  lastDate: string;
  /** 분기·월이면 "2026년 2분기" · "2026년 9월" 같은 기간 표기 */
  period?: string;
  /** 지금쯤 있어야 할 자료 (예: "2026Q3", "2026-10", "25일 이내") — 로그·cron 경고용 */
  expected: string;
}

/**
 * 마지막 자료(last)가 규칙에 비춰 지연인지. 지연이면 StalePart, 아니면 null.
 * last: 일·주 단위는 "YYYY-MM-DD", 분기는 "YYYYQn", 월은 "YYYY-MM".
 */
export function checkStale(
  rule: FreshnessRule,
  last: string | null | undefined,
  part?: string,
  now: Date = new Date()
): StalePart | null {
  if (!last) return null;
  // 형식이 어긋나면 판단하지 않고 로그만 남긴다 (저장 형식은 지금 늘 맞다 — 독립 검증 25-7 지적 10)
  const fmt = rule.kind === "days" ? /^\d{4}-\d{2}-\d{2}$/ : rule.kind === "month" ? /^\d{4}-\d{2}$/ : /^\d{4}Q[1-4]$/;
  if (!fmt.test(last)) {
    console.error(`[observatory/freshness] 형식이 맞지 않는 마지막 자료 표기: ${last} (${rule.kind})`);
    return null;
  }
  if (rule.kind === "days") {
    const age = daysSinceObservation(last, now);
    return age > rule.maxDays
      ? { part, lastDate: last, expected: `${rule.maxDays}일 이내` }
      : null;
  }
  if (rule.kind === "month") {
    const expected = expectedMonthByLag(rule.lagDays, now);
    if (last >= expected) return null;
    const [y, m] = last.split("-");
    return { part, lastDate: monthEndDate(last) ?? last, period: `${y}년 ${Number(m)}월`, expected };
  }
  const expected =
    rule.kind === "fdic-quarter"
      ? expectedLatestQuarter(new Date(now.getTime() - rule.graceDays * DAY))
      : expectedQuarterByLag(rule.lagDays, now);
  if (quarterOrder(last) >= quarterOrder(expected)) return null;
  return {
    part,
    lastDate: quarterEndDate(last) ?? last,
    period: `${last.slice(0, 4)}년 ${last.slice(5)}분기`,
    expected,
  };
}

/** 여러 갈래 중 지연된 것만 모은다. 하나도 없으면 null */
export function staleParts(parts: (StalePart | null)[]): StalePart[] | null {
  const out = parts.filter((p): p is StalePart => p !== null);
  return out.length > 0 ? out : null;
}

/** "2026-06-30(2026년 2분기)" · "분기 파트 2026-06-30(2026년 2분기)" */
export function describeStalePart(p: StalePart): string {
  const body = p.period ? `${p.lastDate}(${p.period})` : p.lastDate;
  return p.part ? `${p.part} ${body}` : body;
}
