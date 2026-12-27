export interface CreditBalanceItem {
  date: string;             // YYYY-MM-DD
  totalLoan: number;        // 신용융자 전체 (억원)
  kospiLoan: number;        // 유가증권 융자 (억원)
  kosdaqLoan: number;       // 코스닥 융자 (억원)
  totalShortSell: number;   // 대주 전체 (억원)
  depositLoan: number;      // 예탁증권담보융자 (억원)
}

export interface OverheatIndexItem {
  date: string;             // YYYY-MM-DD
  index: number;            // 신용융자 ÷ (코스피+코스닥 시가총액) × 100 (%)
}

/** /api/credit 응답 — 전송량을 줄이려고 줄마다 배열로 보낸다 */
export interface CreditPageData {
  /** [날짜, 전체, 코스피, 코스닥] 억원 */
  loans: [string, number, number, number][];
  /** [날짜, 시가총액 대비 %]. 받지 못하면 null */
  ratio: [string, number][] | null;
  /** [날짜, 코스피 종가]. 받지 못하면 null */
  kospi: [string, number][] | null;
}
