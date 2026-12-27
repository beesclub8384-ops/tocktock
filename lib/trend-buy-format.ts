/**
 * 추세선 매수가 — 타입·라벨·선 계산 (순수 함수. 화면과 서버가 같이 쓴다)
 * Redis 를 읽는 쪽은 lib/trend-buy.ts. 규칙 설명은 scripts/trend-buy/core.py 맨 위.
 * 가격 단위: 한국 = 원, 미국 = 달러 (분할 반영 종가, 배당 미반영).
 */
export type TrendBuyMarket = "KOSPI" | "KOSDAQ" | "US";
export type TrendBuyState = "below2" | "below1" | "near" | "wait";
export type TrendBuyHold = "short" | "downtrend" | "fewlows" | "halted" | "mismatch" | "offtrend";

/** [기호, 이름, 시장, 종가, 종가 날짜, 시가총액(원)|null, 보류 이유|null, 1차|null, 2차|null, 상태|null] */
export type TrendBuyRow = [
  string, string, TrendBuyMarket, number, string, number | null,
  TrendBuyHold | null, number | null, number | null, TrendBuyState | null,
];

export interface TrendBuyMeta {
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
  mismatched: number;
  holds: Partial<Record<TrendBuyHold, number>>;
  states: Partial<Record<TrendBuyState, number>>;
}

export interface TrendBuyList {
  meta: TrendBuyMeta;
  rows: TrendBuyRow[];
}

/** [저점일, 저점 종가, 확인일, 확인일 종가, 당시 중심선 대비 비율|null, 1년 결과] */
export type TrendBuyLow = [string, number, string, number, number | null, "kept" | "broken" | "wait"];

export interface TrendBuyDetail {
  symbol: string;
  name: string;
  market: TrendBuyMarket;
  dataStart: string;
  start: string;
  trim: "jump" | "halt" | "manual" | null;
  date: string;
  price: number;
  hold: TrendBuyHold | null;
  a?: number;
  b?: number;
  a5?: number;
  b5?: number;
  /** 저점 자리 비율 (최대 1) */
  k?: number;
  /** 1 로 자르기 전 값 */
  kRaw?: number;
  nk?: number;
  buy1?: number;
  buy2?: number;
  state?: TrendBuyState;
  lows: TrendBuyLow[];
}

export const HOLD_LABEL: Record<TrendBuyHold, string> = {
  short: "자료 3년 미만",
  downtrend: "장기 하락 추세",
  fewlows: "과거 저점 부족",
  halted: "거래정지",
  mismatch: "가격 확인 중",
  offtrend: "추세에서 벗어남",
};

export const HOLD_REASON: Record<TrendBuyHold, string> = {
  short: "믿을 만한 가격 자료가 3년보다 짧습니다. 추세선을 그어도 며칠 만에 크게 흔들려서 매수선을 내지 않습니다.",
  downtrend: "계산에 쓴 기간의 중심선이 내려가고 있습니다. 계속 내려가는 선에 맞춰 사면 더 싸질 뿐이라 매수선을 내지 않습니다.",
  fewlows: "기준으로 삼을 과거 저점이 3개보다 적습니다. 저점이 더 쌓이면 계산합니다.",
  halted: "거래가 멈춰 있거나 최근 가격이 없습니다.",
  mismatch: "두 곳에서 받은 가격이 서로 다릅니다. 확인될 때까지 계산하지 않습니다.",
  offtrend: "주가가 추세선에서 너무 멀리 떨어져 있습니다. 싼 것이 아니라 예전 흐름이 깨진 것일 수 있어 매수선을 내지 않습니다.",
};

export const TRIM_REASON: Record<"jump" | "halt" | "manual", string> = {
  jump: "이날 하루에 보통 나올 수 없는 큰 변동이 있었습니다. 감자나 분사처럼 옛 가격과 이어지지 않는 일로 보고, 그 뒤 자료만 썼습니다.",
  halt: "이날 60거래일 넘게 멈췄던 거래가 다시 시작됐습니다. 합병이나 감자로 회사가 달라졌을 수 있어, 그 뒤 자료만 썼습니다.",
  manual: "이날 회사의 주인과 사업이 바뀌었습니다. 그전은 다른 회사라서 뺐습니다.",
};

export const STATE_LABEL: Record<TrendBuyState, string> = {
  below2: "2차 매수선 아래",
  below1: "1차와 2차 사이",
  near: "1차 매수선까지 10% 이내",
  wait: "아직 멂",
};

/** 주소의 종목 기호. 잘못된 주소면 null */
export function parseTrendBuySymbol(raw: string): string | null {
  try {
    const s = decodeURIComponent(raw).toUpperCase();
    return /^[A-Z0-9.\-]{1,12}$/.test(s) ? s : null;
  } catch {
    return null;
  }
}

/** 그날의 1차·2차 매수선. t 는 계산에 쓴 첫날부터 지난 해 수 */
export function linesAt(d: Pick<TrendBuyDetail, "start" | "a" | "b" | "a5" | "b5" | "k">, date: string) {
  if (d.a === undefined || d.b === undefined || d.a5 === undefined || d.b5 === undefined) return null;
  const t = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${d.start}T00:00:00Z`)) / 86400000 / 365.25;
  const center = Math.exp(d.a + d.b * t);
  const lower = Math.exp(d.a5 + d.b5 * t);
  if (d.k === undefined) return { center, buy1: null, buy2: null };
  const seat = center * d.k;
  return { center, buy1: Math.max(seat, lower), buy2: Math.min(seat, lower) };
}

export function formatPrice(v: number | null | undefined, market: TrendBuyMarket): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  if (market === "US") return `$${v.toLocaleString("en-US", v >= 100 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${Math.round(v).toLocaleString("ko-KR")}원`;
}
