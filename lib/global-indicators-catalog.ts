/**
 * 글로벌 지표 목록과 설명 (2026-12-27 전면 정비).
 *
 * 문구 규칙: 존댓말 / 지금 값·날짜를 문장에 적지 않는다(금방 낡는다) / "오르면 내린다" 같은 단정 대신 경향으로 쓴다 /
 * 근거를 찾지 못한 기준선("1,400원 이상 = 위기" 등)과 인용, 매수·매도를 권하는 말은 넣지 않는다.
 *
 * 하이일드 스프레드는 ICE 승인 없이 공개 화면에 실을 수 없어 뺐다. 예전에 숨겨 둔 수동 지표 18개
 * (공식 출처로 확인하지 못했거나 낡음, docs/pre-launch-review.md 3-0b)의 값과 설명은 git 기록에만 있다.
 */

export type SectionId = "fx" | "rates" | "commodities" | "economy";

/** 자료 기준일을 적는 방식 */
export type DateKind = "market" | "day" | "month" | "quarter";

export interface IndicatorDef {
  id: string;
  section: SectionId;
  name: string;
  /** 원래 이름·기호 (상세 창에만) */
  ticker: string;
  unit: string;
  decimals: number;
  /** 변화의 단위 (없으면 unit) */
  changeUnit?: string;
  changeDecimals?: number;
  /** 값 앞에 + 를 붙인다 */
  signed?: boolean;
  dateKind: DateKind;
  /** 무엇과 비교한 변화인지 */
  compare: string;
  /** 기준일에서 이만큼 지나면 "새 자료 확인 필요" (발표 주기 + 여유) */
  maxAgeDays: number;
  what: string;
  why: string;
  notes: string[];
  sources: { name: string; url: string }[];
}

export const SECTIONS: { id: SectionId; title: string; desc: string }[] = [
  { id: "fx", title: "환율과 시장 불안", desc: "달러의 힘과 주식시장이 예상하는 출렁임입니다." },
  { id: "rates", title: "미국 금리", desc: "여러 자산의 가격을 매길 때 기준으로 쓰이는 금리입니다." },
  { id: "commodities", title: "원자재", desc: "모두 선물 가격입니다." },
  { id: "economy", title: "미국 경제", desc: "정부와 연준이 한 달 또는 한 분기마다 발표하는 숫자입니다. 연준 자산만 매주 나옵니다." },
];

const H15 = { name: "연준 이사회 H.15 금리표", url: "https://www.federalreserve.gov/releases/h15/" };
const yahoo = (symbol: string) => ({ name: `Yahoo Finance ${symbol}`, url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/` });

const PREV_DAY = "직전 거래일보다";
const DAY_AGO = "24시간 전보다";

export const INDICATORS: IndicatorDef[] = [
  /* ── 환율과 시장 불안 ── */
  {
    id: "usdkrw", section: "fx", name: "원/달러 환율", ticker: "USD/KRW", unit: "원", decimals: 1,
    dateKind: "market", compare: DAY_AGO, maxAgeDays: 6,
    what: "1달러를 사는 데 필요한 원화입니다. 예를 들어 환율이 1,300원이면 1달러를 사는 데 1,300원이 듭니다.",
    why: "환율이 급하게 오를 때 외국인 자금이 빠져나가는 경우가 있어 코스피와 함께 살펴봅니다.",
    notes: [
      "숫자가 오르면 원화가 약해진 것이고, 수입 물가에 부담이 될 수 있습니다.",
      "숫자가 내리면 원화가 강해진 것입니다.",
      "높고 낮음만 보기보다 짧은 기간에 얼마나 빨리 움직였는지를 함께 봅니다.",
      "국제 외환시장 시세라 서울 외환시장 마감 환율과 조금 다를 수 있습니다.",
    ],
    sources: [yahoo("USDKRW=X"), { name: "한국은행 경제통계시스템", url: "https://ecos.bok.or.kr/" }],
  },
  {
    id: "dxy", section: "fx", name: "달러인덱스", ticker: "DXY", unit: "", decimals: 2,
    dateKind: "market", compare: PREV_DAY, maxAgeDays: 6,
    what: "달러가 유로, 엔, 파운드 등 6개 통화에 견주어 얼마나 강한지를 숫자 하나로 나타냅니다. 1973년 3월을 100으로 놓았습니다.",
    why: "달러의 전반적인 힘을 한 번에 볼 수 있습니다. 원/달러 환율이 원화 때문에 움직였는지, 달러 때문에 움직였는지 가늠할 때 씁니다.",
    notes: [
      "오르면 달러가 강해진 것입니다. 이때 원자재와 신흥국 자산이 부담을 받는 경향이 있지만 항상 그렇지는 않습니다.",
      "100이 적정 수준이라는 뜻은 아닙니다. 비교를 위한 출발점입니다.",
      "원화는 6개 통화에 들어 있지 않습니다.",
    ],
    sources: [yahoo("DX-Y.NYB")],
  },
  {
    id: "usdjpy", section: "fx", name: "엔/달러 환율", ticker: "USD/JPY", unit: "엔", decimals: 2,
    dateKind: "market", compare: DAY_AGO, maxAgeDays: 6,
    what: "1달러를 사는 데 필요한 엔화입니다. 숫자가 내리면 엔화가 강해진 것입니다.",
    why: "이자가 싼 엔화를 빌려 다른 나라 자산에 투자하는 돈이 있습니다(엔 캐리 트레이드). 이 돈이 한꺼번에 되돌아가면 여러 시장이 함께 흔들릴 수 있습니다.",
    notes: [
      "2024년 8월 초에 엔화가 빠르게 강해지면서 여러 나라 주식이 함께 크게 내린 적이 있습니다.",
      "엔화는 시장이 불안할 때 강해지는 경향이 있지만 항상 그렇지는 않습니다.",
    ],
    sources: [yahoo("JPY=X")],
  },
  {
    id: "vix", section: "fx", name: "VIX 변동성 지수", ticker: "VIX", unit: "", decimals: 2,
    dateKind: "market", compare: PREV_DAY, maxAgeDays: 6,
    what: "앞으로 30일 동안 미국 S&P500이 얼마나 크게 출렁일지, 옵션 가격에 담긴 예상치입니다. '공포지수'라고도 부릅니다.",
    why: "시장 참여자들이 지금 얼마나 불안해하는지 짐작하는 데 씁니다.",
    notes: [
      "높을수록 크게 출렁일 것으로 예상한다는 뜻입니다. 오를지 내릴지 방향은 알려 주지 않습니다.",
      "2020년 3월 16일에는 종가 기준으로 가장 높은 82.69를 기록했습니다.",
      "낮다고 해서 안전하다는 뜻은 아닙니다.",
    ],
    sources: [yahoo("^VIX"), { name: "Cboe VIX", url: "https://www.cboe.com/tradable_products/vix/" }],
  },

  /* ── 미국 금리 ── */
  {
    id: "us10y", section: "rates", name: "미국 10년물 금리", ticker: "US10Y", unit: "%", decimals: 2, changeUnit: "%p",
    dateKind: "market", compare: PREV_DAY, maxAgeDays: 6,
    what: "미국 정부가 10년 동안 돈을 빌릴 때의 이자율입니다. 많은 자산의 가격을 매길 때 기준으로 쓰입니다.",
    why: "이 금리가 오르면 안전한 국채의 매력이 커져 주식에 부담이 될 수 있습니다. 먼 미래의 이익에 기대는 성장주가 특히 민감한 편입니다.",
    notes: [
      "금리가 오르면 이미 발행된 채권의 가격은 내립니다. 둘은 항상 반대로 움직입니다.",
      "2022년 초 약 1.5%에서 연말 약 3.9%로 올랐고, 같은 해 나스닥 지수는 크게 내렸습니다.",
      "시장 시세라서 아래 연준 발표 금리들보다 날짜가 앞섭니다.",
    ],
    sources: [yahoo("^TNX"), H15],
  },
  {
    id: "us02y", section: "rates", name: "미국 2년물 금리", ticker: "US02Y", unit: "%", decimals: 2, changeUnit: "%p",
    dateKind: "day", compare: "앞선 발표일보다", maxAgeDays: 9,
    what: "미국 정부가 2년 동안 돈을 빌릴 때의 이자율입니다.",
    why: "연준이 앞으로 금리를 올릴지 내릴지에 대한 시장의 기대를 민감하게 반영합니다.",
    notes: [
      "오르면 금리 인상 쪽 기대가, 내리면 금리 인하 쪽 기대가 커졌다고 해석하는 경우가 많습니다.",
      "연준이 하루 이틀 늦게 발표하는 공식 값입니다.",
    ],
    sources: [H15],
  },
  {
    id: "t10y2y", section: "rates", name: "장단기 금리차", ticker: "10년물 − 2년물", unit: "%p", decimals: 2, signed: true,
    dateKind: "day", compare: "앞선 발표일보다", maxAgeDays: 9,
    what: "10년물 금리에서 2년물 금리를 뺀 값입니다. 보통은 오래 빌려줄수록 이자가 높아서 플러스입니다. 마이너스가 되면 '역전'이라고 부릅니다.",
    why: "과거 미국에서는 역전 뒤 1~2년 안에 경기침체가 온 경우가 많아 널리 지켜봅니다.",
    notes: [
      "역전이 침체를 일으킨다는 뜻은 아닙니다. 시기와 결과는 매번 달랐습니다.",
      "2022년 7월부터 2024년 9월 초까지 2년 넘게 마이너스였습니다.",
      "연준이 발표한 같은 날의 10년물과 2년물로 계산합니다. 그래서 위 10년물 시세로 직접 빼면 조금 다를 수 있습니다.",
    ],
    sources: [H15, { name: "샌프란시스코 연은 설명", url: "https://www.frbsf.org/research-and-insights/publications/economic-letter/2022/05/current-recession-risk-according-to-yield-curve" }],
  },
  {
    id: "tips", section: "rates", name: "미국 10년 실질금리", ticker: "DFII10", unit: "%", decimals: 2, changeUnit: "%p",
    dateKind: "day", compare: "앞선 발표일보다", maxAgeDays: 9,
    what: "물가가 오른 만큼 원금을 늘려 주는 10년 만기 미국 국채(물가연동국채)의 금리입니다. 물가 상승분을 빼고 실제로 남는 이자에 가깝습니다.",
    why: "이자를 주지 않는 금의 가격과 반대로 움직이는 경향이 있어 함께 살펴봅니다.",
    notes: [
      "앞으로 예상되는 물가를 반영한 값입니다. 10년물 금리에서 최근 물가상승률을 뺀 값과는 다릅니다.",
      "금과 반대로 움직이는 관계가 항상 맞지는 않습니다.",
    ],
    sources: [H15],
  },

  /* ── 원자재 ── */
  {
    id: "wti", section: "commodities", name: "WTI 원유", ticker: "CL=F", unit: "달러/배럴", decimals: 2, changeUnit: "달러",
    dateKind: "market", compare: PREV_DAY, maxAgeDays: 6,
    what: "미국산 원유의 기준 가격입니다. 1배럴은 약 159리터입니다.",
    why: "유가가 오르면 운송비와 생산비가 늘어 물가를 밀어 올릴 수 있습니다.",
    notes: [
      "내릴 때는 물가 부담이 줄지만, 경기가 식어 수요가 줄었기 때문일 수도 있습니다.",
      "중동 분쟁 같은 사건에 빠르게 반응하는 편입니다.",
    ],
    sources: [yahoo("CL=F"), { name: "미국 에너지정보청", url: "https://www.eia.gov/petroleum/" }],
  },
  {
    id: "gold", section: "commodities", name: "금", ticker: "GC=F", unit: "달러/온스", decimals: 1, changeUnit: "달러",
    dateKind: "market", compare: PREV_DAY, maxAgeDays: 6,
    what: "금 1트로이온스(약 31.1g)의 선물 가격입니다. 바로 사고파는 현물 가격과는 조금 다릅니다.",
    why: "물가나 금융시장이 불안할 때 찾는 사람이 늘어나는 자산입니다.",
    notes: [
      "이자가 없어서 실질금리가 오를 때 부담을 받는 경향이 있습니다.",
      "금과 달러가 함께 오르면 안전자산을 찾는 수요가 커졌다는 해석이 나오기도 합니다.",
    ],
    sources: [yahoo("GC=F")],
  },
  {
    id: "copper", section: "commodities", name: "구리", ticker: "HG=F", unit: "달러/파운드", decimals: 3, changeUnit: "달러",
    dateKind: "market", compare: PREV_DAY, maxAgeDays: 6,
    what: "구리 1파운드(약 454g)의 선물 가격입니다.",
    why: "건설, 전선, 자동차 등 여러 산업에 쓰여 경기 흐름을 보여 준다는 뜻에서 '닥터 코퍼'라고도 부릅니다.",
    notes: [
      "중국이 세계 구리 소비의 절반 이상을 차지해 중국 경기의 영향을 크게 받습니다.",
      "광산 사고나 관세처럼 경기와 상관없는 이유로 움직이기도 합니다.",
    ],
    sources: [yahoo("HG=F")],
  },

  /* ── 미국 경제 ── */
  {
    id: "cpi", section: "economy", name: "소비자물가 상승률", ticker: "CPI", unit: "%", decimals: 1, changeUnit: "%p",
    dateKind: "month", compare: "전월 상승률보다", maxAgeDays: 85,
    what: "식료품, 주거비, 교통비 등 미국 소비자가 사는 물건과 서비스 가격이 1년 전보다 얼마나 올랐는지 보여 줍니다. 3%라면 1년 전 100달러이던 장바구니가 103달러가 된 셈입니다.",
    why: "연준의 금리 결정에 영향을 주어, 발표일에는 시장이 크게 움직이는 경우가 많습니다.",
    notes: [
      "계절조정을 하지 않은 지수로 계산한, 미국 노동통계국이 발표하는 방식과 같은 값입니다.",
      "시장은 숫자 자체보다 예상과 얼마나 달랐는지에 더 크게 반응하곤 합니다.",
      "2025년 10월은 정부 업무 중단으로 조사하지 못했습니다. 그래서 2026년 10월의 상승률은 계산할 수 없습니다.",
    ],
    sources: [{ name: "미국 노동통계국 CPI", url: "https://www.bls.gov/cpi/" }],
  },
  {
    id: "pce", section: "economy", name: "PCE 물가 상승률", ticker: "PCE", unit: "%", decimals: 1, changeUnit: "%p",
    dateKind: "month", compare: "전월 상승률보다", maxAgeDays: 100,
    what: "미국 개인이 쓴 돈을 바탕으로 계산한 물가가 1년 전보다 얼마나 올랐는지 보여 줍니다.",
    why: "연준의 2% 물가 목표는 이 지수를 기준으로 합니다.",
    notes: [
      "비싼 물건 대신 싼 물건으로 바꿔 사는 행동을 소비자물가보다 폭넓게 반영합니다.",
      "소비자물가보다 늦게 발표됩니다.",
    ],
    sources: [{ name: "미국 경제분석국 PCE 물가지수", url: "https://www.bea.gov/data/personal-consumption-expenditures-price-index" }],
  },
  {
    id: "nfp", section: "economy", name: "비농업 일자리 증감", ticker: "NFP", unit: "만 명", decimals: 1, signed: true,
    dateKind: "month", compare: "전월 증감보다", maxAgeDays: 80,
    what: "농업을 뺀 미국의 일자리가 한 달 동안 얼마나 늘거나 줄었는지 보여 줍니다. 플러스면 늘고 마이너스면 준 것입니다.",
    why: "연준의 두 가지 임무 가운데 하나가 고용입니다. 금리 결정을 가늠할 때 물가와 함께 봅니다.",
    notes: [
      "실업률을 유지하는 데 필요한 증가 폭은 인구 변화에 따라 달라집니다. 세인트루이스 연은은 2026년 기준 월 1만 5천~8만 7천 명으로 추정했습니다.",
      "발표 뒤 두 달 동안 숫자가 고쳐집니다. 크게 바뀌는 일도 있습니다.",
      "보통 매월 첫 번째 금요일에 발표되지만 일정은 바뀔 수 있습니다.",
    ],
    sources: [
      { name: "미국 노동통계국 고용 보고서", url: "https://www.bls.gov/news.release/empsit.nr0.htm" },
      { name: "세인트루이스 연은 추정", url: "https://www.stlouisfed.org/on-the-economy/2026/mar/breakeven-employment-growth-estimate-range-widens-2026" },
    ],
  },
  {
    id: "jolts", section: "economy", name: "구인 건수", ticker: "JOLTS", unit: "만 건", decimals: 1,
    dateKind: "month", compare: "전월보다", maxAgeDays: 105,
    what: "미국 기업들이 사람을 구하고 있는 빈 일자리의 수입니다. 그달 마지막 영업일을 기준으로 셉니다.",
    why: "기업이 사람을 얼마나 구하는지 보여 주어 고용시장의 온도를 살필 때 참고합니다.",
    notes: [
      "실업자 수와 비교해 빈 일자리가 더 많으면 일손이 부족한 편, 더 적으면 일자리가 부족한 편이라고 봅니다.",
      "다른 고용 지표보다 한 달쯤 늦게 나오고, 다음 달에 숫자가 고쳐집니다.",
    ],
    sources: [{ name: "미국 노동통계국 구인·이직 조사", url: "https://www.bls.gov/jlt/" }],
  },
  {
    id: "cc", section: "economy", name: "신용카드 연체율", ticker: "미국 상업은행 전체", unit: "%", decimals: 2, changeUnit: "%p",
    dateKind: "quarter", compare: "전분기보다", maxAgeDays: 260,
    what: "미국 은행의 신용카드 대출 가운데 갚을 날이 30일 이상 지났거나 은행이 이자 계산을 멈춘 금액의 비율입니다.",
    why: "가계가 빚을 갚는 데 얼마나 부담을 느끼는지 살필 때 참고합니다.",
    notes: [
      "2015~2019년에는 2.1~2.6% 수준이었고, 2009년 2분기에는 6.77%까지 올랐습니다.",
      "분기마다 나오는 자료라 지금 상황보다 늦습니다.",
    ],
    sources: [{ name: "연준 이사회 대출 연체율", url: "https://www.federalreserve.gov/releases/chargeoff/delallsa.htm" }],
  },
  {
    id: "walcl", section: "economy", name: "연준 자산", ticker: "WALCL", unit: "조 달러", decimals: 2, changeDecimals: 3,
    dateKind: "day", compare: "1주 전보다", maxAgeDays: 16,
    what: "미국 중앙은행인 연준이 가진 국채 등 자산의 합계입니다. 매주 수요일 기준으로 발표됩니다.",
    why: "연준 자산이 늘고 있는지 줄고 있는지를 보면 시중 자금 흐름을 짐작하는 데 도움이 됩니다.",
    notes: [
      "2020년부터 국채 등을 대규모로 사들여 2022년에 약 9조 달러까지 늘었습니다.",
      "그 뒤 만기가 된 채권을 다시 사지 않는 방식 등으로 줄여 오다가, 2025년 12월 1일에 줄이기를 끝냈습니다. 그 뒤에는 단기 국채를 사들이기도 했습니다.",
    ],
    sources: [{ name: "연준 이사회 H.4.1", url: "https://www.federalreserve.gov/releases/h41/" }],
  },
];

/** 위쪽 요약에 세는 지표 — 하루 사이 변화가 있는 시세만 */
export const MARKET_IDS = INDICATORS.filter((d) => d.dateKind === "market").map((d) => d.id);
