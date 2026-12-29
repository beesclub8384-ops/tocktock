/** 외국인 지분율 화면·수집이 함께 쓰는 타입과 상수 (서버·브라우저 공용, 비밀값 없음) */

export type ForeignMarket = "KOSPI" | "KOSDAQ";
export type PeriodKey = "w1" | "m1" | "m3" | "m6" | "y1";

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "w1", label: "1주" },
  { key: "m1", label: "1개월" },
  { key: "m3", label: "3개월" },
  { key: "m6", label: "6개월" },
  { key: "y1", label: "1년" },
];

/** 한 기간의 변화 */
export interface PeriodChange {
  /** 비교한 날 YYYY-MM-DD */
  from: string;
  /** 지분율 변화 (%p) */
  diff: number;
  /** 같은 기간 외국인 순매수 금액 합 (억원). 중간에 하루라도 자료가 비면 null */
  eok: number | null;
  /** 순매수를 더한 마지막 날. 순매수는 지분율보다 하루쯤 늦게 들어온다. eok 가 null 이면 null */
  eokTo: string | null;
  /** 급변일에 순매수로 설명되지 않은 몫의 합 (%p, 추정). 급변일인데 순매수 자료가 모자라 못 가린 날이 있으면 null */
  other: number | null;
  /** 순매수로 설명되지 않는 급변일 수 (합이 상쇄돼 0 이어도 알 수 있게) */
  oddCount: number;
}

export interface ForeignStockSummary {
  ticker: string;
  name: string;
  market: ForeignMarket;
  /** 그 시장 보통주 시가총액 순위 (못 구하면 null) */
  rank: number | null;
  /** 이 종목의 마지막 확정일 */
  date: string;
  /** 외국인 지분율 (%) */
  ratio: number;
  /** 거래가 멈춘 첫날 (거래정지 등). 거래 중이면 없음 */
  idleSince?: string | null;
  /** 이력이 모자라면 null */
  changes: Record<PeriodKey, PeriodChange | null>;
  /** 최근 1년 흐름 (주 단위로 솎은 지분율) */
  spark: number[];
}

export interface ForeignList {
  updatedAt: string;
  /** 확정된 마지막 거래일 */
  lastDate: string;
  /** 아직 확정되지 않아 뺀 날들 */
  pendingDates: string[];
  /** 이번에 새로 받지 못해 앞서 저장한 값을 쓰는 종목 */
  carried: string[];
  /** 자료를 못 구해 목록에서 빠진 종목 */
  missing: string[];
  /** 시가총액 순위를 새로 받았는지 */
  ranksFresh: boolean;
  stocks: ForeignStockSummary[];
}

/** 순매수로 설명되지 않는 급변일 */
export interface OddDay {
  date: string;
  /** 그날 지분율 변화 (%p) */
  diff: number;
  /** 그중 순매수로 설명되지 않은 몫 (%p, 추정) */
  rest: number;
}

export interface ForeignSeries {
  ticker: string;
  /** [날짜, 지분율 %] 오래된 → 최신, 2015년부터 */
  rows: [string, number][];
  /** [날짜, 외국인 순매수 억원] 2023년 12월부터 */
  flow: [string, number][];
  odd: OddDay[];
  /** 자료 오류로 보고 뺀 날들 */
  removed: { from: string; to: string }[];
}

/** 시장마다 시가총액 상위 몇 종목을 다루는지 */
export const TOP_PER_MARKET = 50;

/** 처음부터 보여 주던 종목. 순위가 밀려도 목록에서 빼지 않는다 */
export const ALWAYS_SHOW: string[] = [
  "005930", "000660", "373220", "207940", "005380", "000270", "068270", "005490", "105560", "055550",
  "006400", "051910", "086790", "012330", "035720", "035420", "316140", "066570", "096770", "033780",
  "028300", "247540", "086520", "196170", "141080", "068760", "214150", "277810", "000250", "348370",
  "214450", "145020", "293490", "357780", "403870", "087010", "310210", "145720", "257720",
];
