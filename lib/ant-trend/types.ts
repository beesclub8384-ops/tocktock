/**
 * 개미 동향(인간지표) 공용 타입과 상수.
 *
 * 목적: 개인투자자의 "말(댓글)"과 "행동(실제 돈)"을 나란히 놓고
 * 지금 어떤 상태인지 보여 준다. 예측은 하지 않는다.
 *
 * 금액은 전부 억원 단위로 저장·표시한다.
 */

/**
 * 댓글 분류 (2026-11-29 태양님 결정): 긍정 / 부정 / 빼기 세 가지.
 * 판정과 화면은 이것만 쓴다. 아래 11가지 유형(CATEGORIES)은 예전 기록용으로만 남겨 둔다.
 */
export const SENTIMENTS = ["positive", "negative", "exclude"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

export const SENTIMENT_LABEL: Record<Sentiment, string> = {
  positive: "긍정",
  negative: "부정",
  exclude: "빼기",
};

/** 분류 기준 — 태양님이 직접 단 정답(ant_gold)에서 뽑은 규칙. AI 지시문과 화면 설명에 같이 쓴다. */
export const SENTIMENT_GUIDE: Record<Sentiment, string> = {
  positive:
    "시장·종목이 오를 거라는 기대나 판단, 좋은 소식 기대, 수익 자랑, 하락론자를 비웃는 글",
  negative:
    "시장·종목이 내린다는 이야기나 예상, 손실·후회, '올라도 잠깐 다시 빠진다', 하락에 지고 있는 사람의 하소연",
  exclude:
    "시장 방향과 관계없거나 방향을 알 수 없는 글 (인사·감사, 광고, 정치, 말다툼, 방향 없는 정보)",
};

/**
 * AI 분류 규칙 — 2026-11-29 태양님이 직접 단 정답 277개 중 AI와 갈린 41개를 하나씩 설명해 주신 것에서 뽑았다.
 * 예시는 일부러 정답 원문이 아닌 말로 바꿔 적었다(원문을 넣으면 맞히기 시험이 무의미해짐).
 */
export const SENTIMENT_RULES: string[] = [
  "가격 숫자는 '참고 가격'의 지금 값과 비교한다. 지금보다 높은 숫자로 간다는 말은 positive, 낮은 숫자로 간다는 말은 negative. (예: 지금 50만원인 종목에 '30만 간다'는 negative, '70만 가자'는 positive) 지금 값 근처에서 '이 가격이면 큰손이 쓸어 담는다'는 positive.",
  "하락론자(비관론자)를 비웃거나 싫어하거나, 하락 걱정을 비아냥으로 흉내 내는 글은 positive. 단어에 '하락'·'폭락'이 있어도 쓴 사람은 오른다고 보는 것이다.",
  "'개미가 다 털렸다', '하락에 건 사람이 많다'처럼 팔 사람은 다 팔았으니 오른다는 뜻이면 positive.",
  "하락에 거는 상품(인버스·곱버스)이 떨어진다는 말은 시장이 오른다는 뜻이라 positive, 그 상품이 오른다는 말은 negative.",
  "'그때 팔았어야 했다' 같은 후회, '올라도 잠깐이고 다시 빠진다', 저항·조정을 단정하는 말은 negative.",
  "유튜브 댓글은 영상 제목과 같이 본다. 영상이 희망적인데 '못 믿겠다'고 하면 negative.",
  "뉴스·속보를 옮긴 글도 시장에 나쁜 소식(파산, 폭락, 금리 인상, 규제)이면 negative, 좋은 소식(전쟁 종식, 지수 편입, 규제 풀림, 폭등)이면 positive. 남이 '폭락한다'고 전망한 기사·말을 옮긴 것도 negative. 짜증·곡소리 같은 하소연도 negative.",
  "방향이 없는 정보(목표주가 '업데이트'처럼 오르는지 내리는지 안 나온 것), 조건만 말하고 끝난 글('내일 오르면…'), 정말 방향을 알 수 없는 글만 exclude.",
  "지난 상승을 즐겁게 떠올리거나, 오르기 전에 못 탈까 봐 조바심 내는 글은 positive.",
];

/** (예전 기록용) 11가지 유형 — 새 분류에는 쓰지 않는다 */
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
// ↑ 예전 기록용. 지금 판정은 긍정(=밝음) / 부정(=어두움) 개수로 한다.

export type BehaviorSide = "buy" | "sell";
export type MoodSide = "bright" | "dark" | "even";
export type Quadrant = "bright_sell" | "bright_buy" | "dark_sell" | "dark_buy";

export const QUADRANT_LABEL: Record<Quadrant, { title: string; desc: string }> = {
  // 마음을 단정하는 이름("확신하고 산다" 등)은 자료로 알 수 없어 사실 이름으로 바꿨다 (2026-12-27 점검)
  bright_sell: { title: "긍정 많음 · 순매도", desc: "댓글은 긍정이 많은데 개인은 팔았습니다" },
  bright_buy: { title: "긍정 많음 · 순매수", desc: "댓글도 긍정이 많고 개인도 샀습니다" },
  dark_sell: { title: "부정 많음 · 순매도", desc: "댓글도 부정이 많고 개인도 팔았습니다" },
  dark_buy: { title: "부정 많음 · 순매수", desc: "댓글은 부정이 많은데 개인은 샀습니다" },
};

/** 행동 판정에 쓰는 거래일 수 (태양님 확정: 5일) */
export const BEHAVIOR_WINDOW_DAYS = 5;

/**
 * 말 판정에 필요한 최소 댓글 수(긍정+부정). 100개면 비율의 오차가 대략 ±10%p 다.
 * 그보다 적으면 우연히 한쪽이 많아 보일 수 있어 판정하지 않는다 (2026-12-27 점검에서 추가).
 */
export const MIN_COMMENTS_FOR_MOOD = 100;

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
  total_comments: number; // 긍정 + 부정 (빼기 제외)
  bright_count: number; // 긍정 개수
  dark_count: number; // 부정 개수
  profanity_count: number;
  category_counts: Partial<Record<Sentiment, number>>; // 빼기 개수도 같이 남긴다
  samples: Partial<Record<Sentiment, { text: string; source: string }[]>>;
}
