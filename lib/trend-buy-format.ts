/**
 * 추세선 매수가: 타입·라벨·선 계산 (순수 함수. 화면과 서버가 같이 쓴다)
 * Redis 를 읽는 쪽은 lib/trend-buy.ts. 규칙 설명은 scripts/trend-buy/core.py 맨 위.
 *
 * 장기선은 세 개이고 모두 평행하다(주봉 종가, 로그 눈금). 단기선(recent)도 세 개이고 최근 3년의 마지막 큰 고점·저점부터 긋는다.
 *  - 하단선·상단선(터널): 하단선 반등 + 상단선 하락 횟수가 가장 많은 평행선 두 개
 *  - 저점선: 같은 기울기로 아래로 내려 반등이 가장 많은 자리
 * 가격 단위: 한국 = 원, 미국 = 달러 (분할 반영 종가, 배당 미반영).
 */
export type TrendBuyMarket = "KOSPI" | "KOSDAQ" | "US";
/**
 * under 저점선보다 3% 넘게 아래 / low 저점선 -3%~+5% / between 하단선보다 3% 넘게 아래(저점선 근처는 아님)
 * lower 하단선 -3%~+5% / in 터널 안 / over 상단선 위
 */
export type TrendBuyState = "under" | "low" | "between" | "lower" | "in" | "over";
export type TrendBuyHold = "short" | "halted" | "mismatch" | "nolines";

/** "근처"로 보는 범위: 선보다 3% 아래부터 5% 위까지 */
export const NEAR_BELOW = 0.03;
export const NEAR_ABOVE = 0.05;

/**
 * [기호, 이름, 시장, 종가|null(두 곳 가격이 달라 확인 중), 종가 날짜, 시가총액(원)|null, 보류 이유|null, 하단선|null, 저점선|null, 상태|null, 영어 이름,
 *  상단선|null, 최근 20거래일 하루 평균 거래대금(원·달러)|null, 한 해 기울기(0.114 = 11.4%)|null, 반등+하락 횟수|null, 저점선 반등 횟수|null,
 *  단기선 한 해 기울기|null(단기선 없음), 최근 1년 등락|null, 단기선에서 본 위치 1 상단선 3% 넘게 위·-1 하단선 3% 넘게 아래·0 사이|null]
 * 끝의 세 칸은 2026-12-31 에 덧붙였다. 그 전에 저장된 행에는 칸 자체가 없다("준비 중").
 */
export type TrendBuyRow = [
  string, string, TrendBuyMarket, number | null, string, number | null,
  TrendBuyHold | null, number | null, number | null, TrendBuyState | null, string,
  number | null, number | null, number | null, number | null, number | null,
  (number | null)?, (number | null)?, (number | null)?,
];

export interface TrendBuyMeta {
  /** 저장 형식 번호 */
  v?: number;
  updatedAt: string;
  krDate: string | null;
  usDate: string | null;
  universe: number;
  priced: number;
  listSource: "naver" | "file";
  /** 네이버 가격과 비교한 한국 종목 수 (마지막 날 15% 넘게 다르면 보류) */
  checked: number;
  /** 가격을 받은 한국 종목 수 */
  krPriced: number;
  unpriced: number;
  /** 가격을 받지 못한 종목 이름 (최대 40개) */
  missing?: string[];
  /** 이번에 못 받아 앞선 값을 남긴 종목 수 */
  carried?: number;
  mismatched: number;
  /** 네이버와 정규장 종가를 정확히 견준 종목 수, 그중 1% 넘게 다른 수, 야후가 하루 이상 늦은 수 */
  exact?: number;
  exactOff?: number;
  lagged?: number;
  holds: Partial<Record<TrendBuyHold, number>>;
  states: Partial<Record<TrendBuyState, number>>;
}

export interface TrendBuyList {
  meta: TrendBuyMeta;
  rows: TrendBuyRow[];
}

/** [그 주의 마지막 거래일, 종가] */
export type TrendBuyPoint = [string, number];

/** 터널 하나와 저점선. 장기선(상세의 바깥 칸)과 단기선(recent)이 같은 모양이다 */
export interface TrendLines {
  w0: string;
  sl: number;
  L: number;
  U: number;
  D: number | null;
  weekEnd: string;
  count: number;
  nl: number;
  nu: number;
  nd: number;
  base: "lower" | "upper";
  onclose: boolean;
  p1: TrendBuyPoint;
  p2: TrendBuyPoint;
  p3: TrendBuyPoint;
  p4: TrendBuyPoint | null;
  tl: TrendBuyPoint[];
  tu: TrendBuyPoint[];
  td: TrendBuyPoint[];
  lower: number;
  upper: number;
  low: number | null;
  slope: number;
}

/** 단기선. start = 시작 주의 마지막 거래일, peak = 고점에서 시작했는가, weeks = 쓴 주봉 수, pos = 위치(행의 마지막 칸과 같음) */
export type TrendBuyRecent = { start: string; peak: boolean; weeks: number } & (({ hold: null; pos: 1 | 0 | -1 } & TrendLines) | { hold: "nolines" });

export interface TrendBuyDetail {
  symbol: string;
  name: string;
  market: TrendBuyMarket;
  dataStart: string;
  start: string;
  trim: "jump" | "halt" | "manual" | null;
  trimDate?: string | null;
  date: string;
  /** 두 곳에서 받은 가격이 크게 다르면 null */
  price: number | null;
  hold: TrendBuyHold | null;
  /** 잘못된 값이라 계산에서 뺀 날 */
  cut?: string[];
  /** [날짜, 비율]: 이 날 전의 가격에 비율을 곱해 이었다 (네이버 수정주가 기준) */
  fix?: [string, number][];
  /** 주 번호 0 인 주의 월요일 */
  w0?: string;
  /** 한 주에 오르는 ln 값 */
  sl?: number;
  /** 주 번호 0 에서의 ln 값: 하단선, 상단선, 저점선 */
  L?: number;
  U?: number;
  D?: number | null;
  /** 선을 그을 때 쓴 마지막 주의 마지막 거래일 */
  weekEnd?: string;
  /** 반등 + 하락, 하단선 반등, 상단선 하락, 저점선 반등 횟수 */
  count?: number;
  nl?: number;
  nu?: number;
  nd?: number;
  /** p1·p2 가 놓인 선. p3 은 반대쪽 선, p4 는 저점선 */
  base?: "lower" | "upper";
  /** false 면 p1~p3 은 종가가 아니라 그 주의 선 위 값이다 (종가 세 점으로는 가장 많은 합계가 나오지 않는 종목) */
  onclose?: boolean;
  p1?: TrendBuyPoint;
  p2?: TrendBuyPoint;
  p3?: TrendBuyPoint;
  p4?: TrendBuyPoint | null;
  /** 닿은 자리: 하단선 반등, 상단선 하락, 저점선 반등 */
  tl?: TrendBuyPoint[];
  tu?: TrendBuyPoint[];
  td?: TrendBuyPoint[];
  /** date 의 선 값 */
  lower?: number;
  upper?: number;
  low?: number | null;
  slope?: number;
  state?: TrendBuyState;
  /** 단기선. 2026-12-31 전에 저장된 상세에는 없다 */
  recent?: TrendBuyRecent;
  /** 지금 종가 ÷ 52주 전 주봉 종가 - 1 */
  chg1y?: number | null;
  /** stored = 거래소·대조 자료로 만든 보관함 일봉으로 계산함. 없으면 야후 일봉 */
  src?: "stored";
  /** 보관함 일봉 뒤에 이을 것: k = 보관함 값에 곱할 배율(그사이 분할), asof = 보관함의 마지막 날, tail = 그 뒤 [날짜, 시, 고, 저, 종, 거래량, 확정 1·잠정 0] */
  bars?: { k: number; asof: string; tail: [string, number, number, number, number, number, 0 | 1][] };
}

export const HOLD_LABEL: Record<TrendBuyHold, string> = {
  short: "자료 3년 미만",
  halted: "거래정지",
  mismatch: "가격 확인 중",
  nolines: "꺾인 점이 적음",
};

export const HOLD_REASON: Record<TrendBuyHold, string> = {
  short: "이어지는 가격 자료가 3년보다 짧습니다. 반등하거나 꺾인 자리가 충분히 쌓이지 않아 선을 긋지 않습니다.",
  halted: "거래가 멈춰 있거나 최근 가격이 없습니다.",
  mismatch: "두 곳에서 받은 가격이 서로 다릅니다. 확인될 때까지 계산하지 않습니다.",
  nolines: "주가가 10% 넘게 되돌린 자리가 적어 평행선 두 개를 그을 수 없습니다. 자료가 더 쌓이면 계산합니다.",
};

export const TRIM_REASON: Record<"jump" | "halt" | "manual", string> = {
  jump: "이날 앞뒤 가격이 이어지지 않습니다. 감자·분할이 있었거나 받은 자료가 틀린 것일 수 있어, 그 뒤 자료만 썼습니다.",
  halt: "이날 60거래일 넘게 멈췄던 거래가 다시 시작됐습니다. 합병이나 감자로 회사가 달라졌을 수 있어, 그 뒤 자료만 썼습니다.",
  manual: "이날 회사의 주인과 사업이 바뀌었습니다. 그전은 다른 회사라서 뺐습니다.",
};

export const STATE_LABEL: Record<TrendBuyState, string> = {
  under: "저점선 아래",
  low: "저점선 근처",
  between: "하단선 아래",
  lower: "하단선 근처",
  in: "터널 안",
  over: "터널 위",
};

/** 장기선·단기선 방향의 짝. 기울기 부호로만 나눈다 */
export type TrendBuyFlow = "ud" | "uu" | "du" | "dd" | "none" | "wait";
export const FLOW_LABEL: Record<Exclude<TrendBuyFlow, "wait">, string> = {
  ud: "장기선 상승 · 단기선 하락",
  uu: "둘 다 상승",
  du: "장기선 하락 · 단기선 상승",
  dd: "둘 다 하락",
  none: "단기선 없음",
};

/** 선이 없는(보류) 종목은 null */
export function flowOf(r: TrendBuyRow): TrendBuyFlow | null {
  if (r[6] !== null || typeof r[13] !== "number") return null;
  if (r[16] === undefined) return "wait";
  if (r[16] === null) return "none";
  return `${r[13] > 0 ? "u" : "d"}${r[16] > 0 ? "u" : "d"}`;
}

export const upDown = (slope: number) => (slope > 0 ? "상승" : "하락");
/** 0.0% 로 보이지 않게 */
export const slopeText = (slope: number) => (Math.abs(slope) < 0.001 ? "0.1% 미만" : `${Math.abs(slope * 100).toFixed(1)}%`);
export const signedPercent = (v: number) => `${v > 0 ? "+" : ""}${Math.abs(v * 100) < 10 ? (v * 100).toFixed(1) : Math.round(v * 100)}%`;
export const recentName = (r: { start: string; peak: boolean }) => `단기선 (${Number(r.start.slice(0, 4))}년 ${Number(r.start.slice(5, 7))}월 ${r.peak ? "고점" : "저점"}부터)`;

/** 단기선에서 본 지금 위치. 3% 넘게 벗어나야 위·아래라고 한다 */
export function recentPlace(price: number, r: { pos: 1 | 0 | -1; lower: number; upper: number }): string {
  if (r.pos === 0) return "터널 안";
  return r.pos < 0 ? `하단선보다 ${Math.round((1 - price / r.lower) * 100)}% 아래` : `상단선보다 ${Math.round((price / r.upper - 1) * 100)}% 위`;
}

/** 주소의 종목 기호. 잘못된 주소면 null */
export function parseTrendBuySymbol(raw: string): string | null {
  try {
    const s = decodeURIComponent(raw).toUpperCase();
    return /^[A-Z0-9.\-]{1,12}$/.test(s) ? s : null;
  } catch {
    return null;
  }
}

const DAY = 86400000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** 그날이 든 주의 월요일. HTS 가 주봉 날짜를 월요일로 적을 때 쓴다 */
export function mondayOf(day: string): string {
  const ms = utc(day);
  return new Date(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

type LineFields = Pick<TrendBuyDetail, "w0" | "sl" | "L" | "U" | "D">;

/** 주 번호(소수도 된다)에서의 세 선 값 */
function linesAtWeek(d: LineFields, week: number) {
  if (d.w0 === undefined || d.sl === undefined || d.L === undefined || d.U === undefined) return null;
  const at = (v: number) => Math.exp(v + d.sl! * week);
  return { lower: at(d.L), upper: at(d.U), low: typeof d.D === "number" ? at(d.D) : null };
}

/**
 * 그날의 하단선·상단선·저점선. 날마다 조금씩 움직이는 곧은 선이고 금요일이 주 번호의 정수 자리다.
 * 차트(일·주·월봉)·목록·알림이 모두 이 식을 쓴다. scripts/trend-buy/core.py 의 at_ms 와 같아야 한다.
 */
export function linesAt(d: LineFields, date: string) {
  return d.w0 === undefined ? null : linesAtWeek(d, ((utc(date) - utc(d.w0)) / DAY - 4) / 7);
}

/** 지금 종가에서 선까지. 목록과 종목 화면이 같은 말을 쓴다 */
export function gapText(price: number, line: number): string {
  const g = (line / price - 1) * 100;
  if (Math.abs(g) < 0.5) return "거의 같음";
  if (g < -99) return "99% 넘게 내려야";
  return g < 0 ? `${Math.abs(g).toFixed(0)}% 더 내려야` : `종가가 ${((1 - price / line) * 100).toFixed(0)}% 낮음`;
}

/** 화면이 지난 값을 새 값처럼 보여 주지 않게. 계산은 월~토 매일이라 사흘 넘게 비면 멈춘 것이다 */
export function isStale(updatedAt: string, priceDate: string | null, now = Date.now()): boolean {
  const days = (v: string) => (now - Date.parse(v)) / 86400000;
  return days(updatedAt) >= 3 || (priceDate !== null && days(priceDate) >= 11);
}

/** 좁은 화면용. 100만원부터는 만원 단위로 줄인다 */
export function shortPrice(v: number | null | undefined, market: TrendBuyMarket): string {
  return market !== "US" && typeof v === "number" && v >= 1e6 ? `${(v / 1e4).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}만원` : formatPrice(v, market);
}

/** HTS 에 옮겨 그릴 값. 미국은 100달러가 넘어도 센트까지 적는다 */
export function exactPrice(v: number, market: TrendBuyMarket): string {
  return market === "US" ? `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : formatPrice(v, market);
}

export function formatPrice(v: number | null | undefined, market: TrendBuyMarket): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  if (market === "US") return `$${v.toLocaleString("en-US", v >= 100 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${Math.round(v).toLocaleString("ko-KR")}원`;
}
