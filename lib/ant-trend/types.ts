/**
 * 개미 동향(인간지표) 공용 타입과 상수.
 *
 * 목적: 개인투자자의 "말(댓글)"과 "행동(실제 돈)"을 나란히 놓고
 * 지금 어떤 상태인지 보여 준다. 예측은 하지 않는다.
 *
 * 금액은 전부 억원 단위로 저장·표시한다.
 */

/** 댓글 유형: 상태 9가지 + 상승·하락 전망 2가지 + 주식과 무관 */
export const CATEGORIES = [
  "profit_brag",
  "chase",
  "hold",
  "avg_down",
  "capitulate",
  "anger",
  "despair",
  "cynical",
  "wait",
  "bull_view",
  "bear_view",
  "unrelated",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  profit_brag: "수익 자랑",
  chase: "추격",
  hold: "버티기",
  avg_down: "물타기",
  capitulate: "손절·항복",
  anger: "분노·남 탓",
  despair: "비관·절망",
  cynical: "냉소·이탈",
  wait: "관망",
  bull_view: "상승 전망",
  bear_view: "하락 전망",
  unrelated: "주식과 무관",
};

/** 분류 기준 설명 (AI 지시문과 화면 설명에 같이 쓴다) */
export const CATEGORY_GUIDE: Record<Category, string> = {
  profit_brag: "벌었다, 익절했다, 수익이 났다는 자랑",
  chase: "지금이라도 사야 하나, 올라타겠다는 조급함",
  hold: "손실 중이지만 팔지 않고 들고 가겠다",
  avg_down: "떨어져서 더 샀다, 평단을 낮췄다",
  capitulate: "다 팔았다, 손절했다, 주식을 접는다 (실제로 판 행동이 있음)",
  anger: "세력·정부·기관·외국인 등 누군가를 향한 분노와 탓",
  despair: "행동이나 탓 없이 희망이 없다는 감정 (끝났다, 이제 다 틀렸다)",
  cynical: "국장은 답 없다, 미장 간다 같은 냉소와 이탈",
  wait: "현금 들고 기다린다, 지켜본다, 오를지 내릴지 모르겠다며 방향 없이 묻는 글",
  bull_view: "시장·종목이 오를 거라는 판단 (지금이 바닥이다, 곧 반등한다, 폭등 자리다)",
  bear_view: "시장·종목이 더 내릴 거라는 판단 (아직 바닥 아니다, 더 빠진다, 버블 터진다)",
  unrelated: "주식·시장 심리와 관계없는 댓글 (영상 칭찬, 광고, 정치 잡담 등)",
};

/**
 * 밝은 말 / 어두운 말. 버티기·물타기·관망은 어느 쪽에도 넣지 않고 옆에 따로 적는다.
 * 상승·하락 전망은 2026-11-29 태양님 지적으로 추가 ("지금이 바닥이다" 같은 글도 쓸 자료).
 */
export const BRIGHT: Category[] = ["profit_brag", "chase", "bull_view"];
export const DARK: Category[] = ["capitulate", "anger", "despair", "cynical", "bear_view"];

export type BehaviorSide = "buy" | "sell";
export type MoodSide = "bright" | "dark" | "even";
export type Quadrant = "bright_sell" | "bright_buy" | "dark_sell" | "dark_buy";

export const QUADRANT_LABEL: Record<Quadrant, { title: string; desc: string }> = {
  bright_sell: { title: "좋다면서 판다", desc: "댓글은 밝은데 개인은 순매도" },
  bright_buy: { title: "확신하고 산다", desc: "댓글도 밝고 개인도 순매수" },
  dark_sell: { title: "포기하고 떠난다", desc: "댓글도 어둡고 개인도 순매도" },
  dark_buy: { title: "겁나지만 산다", desc: "댓글은 어두운데 개인은 순매수" },
};

/** 행동 판정에 쓰는 거래일 수 (태양님 확정: 5일) */
export const BEHAVIOR_WINDOW_DAYS = 5;

/** 주간 사람 검사 표본 수 (태양님 확정: 매주 50개) */
export const REVIEW_SAMPLE_SIZE = 50;

export interface MarketDailyRow {
  date: string; // YYYY-MM-DD (거래일)
  kospi_close: number | null;
  kospi_chg_pct: number | null;
  kosdaq_close: number | null;
  kosdaq_chg_pct: number | null;
  kospi_indiv_net_eok: number | null; // 억원
  kosdaq_indiv_net_eok: number | null; // 억원
  kospi_foreign_net_eok: number | null;
  kospi_inst_net_eok: number | null;
  kosdaq_foreign_net_eok: number | null;
  kosdaq_inst_net_eok: number | null;
}

export interface FundsDailyRow {
  date: string;
  deposit_eok: number | null; // 투자자예탁금 (억원)
  unpaid_eok: number | null; // 위탁매매 미수금 (억원)
  forced_sale_eok: number | null; // 반대매매 (억원, 미수거래분만)
  forced_ratio_pct: number | null;
  credit_total_eok: number | null; // 신용거래융자 (억원)
  credit_kospi_eok: number | null;
  credit_kosdaq_eok: number | null;
}

export interface SummaryRow {
  date: string;
  behavior_side: BehaviorSide | null;
  mood_side: MoodSide | null;
  quadrant: Quadrant | null;
  indiv_net_5d_eok: number | null;
  trading_days_used: number;
  total_comments: number;
  bright_count: number;
  dark_count: number;
  profanity_count: number;
  category_counts: Partial<Record<Category, number>>;
  samples: Partial<Record<Category, { text: string; source: string }[]>>;
}
