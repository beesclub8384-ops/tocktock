/**
 * 섹션 요약 문장 레지스트리
 *
 * 1층 목록의 섹션 카드와 2층 섹션 페이지가 **같은 함수**를 부른다.
 * 두 화면의 문장이 어긋날 수 없게 하려는 것이다.
 *
 * ⚠ 요약 문장은 섹션마다 성격이 달라 일반화하지 않는다.
 *   관측소 1은 다섯 지표를 쿠션/본체/배관 세 덩어리로 묶어 읽지만,
 *   관측소 2(은행 엑스레이)는 그 묶음이 통하지 않는다.
 *   섹션이 늘면 그 섹션의 요약 함수를 새로 쓰고 아래 레지스트리에 등록한다.
 *   (등록을 안 해도 화면은 깨지지 않는다 — 요약 줄만 안 나온다)
 *
 * ⚠ 업그레이드 1단계(결정 로그 26장): 문장은 상태 색만 보고 이유를 짐작하지 않는다.
 *   - 갈래가 여럿인 지표(예금·CRE)는 갈래별 판정(components)을 읽어 말한다.
 *   - 수준으로 판정하는 지표는 "얇은 편" 처럼 수준으로 말한다. "얇아지는 중" 처럼 움직임으로 말하면,
 *     늘고 있을 때도 틀린 말이 된다.
 *   - 문장 끝(closing)은 어느 지표가 주의·경보인지 이름을 대고, 판정 보류·확인 불가를 숨기지 않는다.
 */
import {
  findSection,
  worstStatus,
  type ObservatoryIndicatorKey,
  type ObservatorySummary,
} from "@/lib/observatory-catalog";
import {
  CRE_ALERT_CONCENTRATION_PCT,
  CRE_WARN_CONCENTRATION_PCT,
  DF_ALERT_UNINSURED_PCT,
  DF_WARN_UNINSURED_PCT,
  UL_ALERT_PCT,
  UL_CAUTION_PCT,
  type ObservatoryStatus,
} from "@/lib/observatory-constants";
import { percentNear } from "@/lib/observatory-reasons";
import type { IndicatorSnapshot } from "./snapshots";

export type SnapshotMap = Partial<Record<ObservatoryIndicatorKey, IndicatorSnapshot>>;

/* ── 공용 ───────────────────────────────────────────────────── */

export const STATUS_WORD: Record<ObservatoryStatus, string> = {
  normal: "정상",
  caution: "주의",
  warning: "경보",
};

/** 문장 안에 쓰는 짧은 이름 — 카탈로그 이름은 괄호 설명이 길어 문장에 안 맞는다 */
const SHORT_NAME: Record<ObservatoryIndicatorKey, string> = {
  rrp: "역레포",
  reserves: "지급준비금",
  "sofr-iorb": "SOFR−IORB",
  srf: "SRF",
  "discount-window": "재할인 창구",
  "unrealized-losses": "채권 미실현손실",
  fhlb: "FHLB 차입",
  "deposit-flight": "예금",
  cre: "상업용 부동산",
  "basis-trade": "국채 베이시스",
  "nbfi-loans": "비예금 금융기관 대출",
  "scoos-hedge-fund": "헤지펀드 조달 조건",
  "auction-bid-to-cover": "입찰 응찰 배율",
  "auction-dealer-share": "딜러 인수 비중",
  "rate-volatility": "금리 변동성",
  "foreign-holdings": "해외 보유",
  "dealer-treasury-positions": "딜러 국채 보유",
  "gz-spread": "회사채 스프레드",
  "business-chargeoffs": "기업대출 상각률",
  "ai-capex": "AI 설비투자",
};
export const shortName = (k: ObservatoryIndicatorKey) => SHORT_NAME[k];

const st = (m: SnapshotMap, k: ObservatoryIndicatorKey) => m[k]?.status ?? null;
/** 자료를 못 읽어 판정을 말할 수 없는가 (주의·경보가 이미 켜졌으면 그 판정은 말할 수 있다) */
const unknown = (m: SnapshotMap, k: ObservatoryIndicatorKey) =>
  !m[k] || (m[k]!.status === null && (m[k]!.missing?.length ?? 0) > 0);
const pending = (m: SnapshotMap, k: ObservatoryIndicatorKey) => !unknown(m, k) && st(m, k) === null;
const comp = (m: SnapshotMap, k: ObservatoryIndicatorKey, id: string) =>
  m[k]?.components?.find((c) => c.id === id);
const NO_DATA: ObservatorySummary = { text: "자료를 읽지 못해 지금 상태를 확인할 수 없습니다", status: null };

/** 자료를 하나도 못 읽었는가 */
const allUnknown = (m: SnapshotMap, keys: ObservatoryIndicatorKey[]) => keys.every((k) => unknown(m, k));

export interface SectionState {
  /** 배지 색. 확인하지 못한 지표가 있고 나머지가 모두 정상이면 null — "정상" 이라고 하지 않는다 */
  status: ObservatoryStatus | null;
  /** 배지 글자 */
  label: string;
  /** 가장 나쁜 상태인 지표들 (정상이면 빈 배열) */
  culprits: ObservatoryIndicatorKey[];
  pending: ObservatoryIndicatorKey[];
  /** 전부 또는 일부 갈래를 확인하지 못한 지표들 */
  unknown: ObservatoryIndicatorKey[];
}

/** 섹션 종합 상태 — 가장 나쁜 지표를 따르되, 보류·확인 불가를 숨기지 않는다 */
export function sectionState(keys: ObservatoryIndicatorKey[], m: SnapshotMap): SectionState {
  const worst = worstStatus(keys.map((k) => st(m, k)));
  const pend = keys.filter((k) => pending(m, k));
  const unk = keys.filter((k) => !m[k] || (m[k]!.missing?.length ?? 0) > 0);
  const fired = worst !== null && worst !== "normal";
  if (fired) {
    return {
      status: worst,
      label: STATUS_WORD[worst],
      culprits: keys.filter((k) => st(m, k) === worst),
      pending: pend,
      unknown: unk,
    };
  }
  if (unk.length > 0) {
    return {
      status: null,
      label: allUnknown(m, keys) ? "확인 불가" : "일부 확인 불가",
      culprits: [],
      pending: pend,
      unknown: unk,
    };
  }
  if (worst === null) return { status: null, label: "판정 보류", culprits: [], pending: pend, unknown: [] };
  return {
    status: "normal",
    label: pend.length > 0 ? `정상 · 보류 ${pend.length}개` : "정상",
    culprits: [],
    pending: pend,
    unknown: [],
  };
}

/** 문장 끝 — "— 경보(상업용 부동산) · 판정 보류: 국채 베이시스" */
function closing(sectionId: string, m: SnapshotMap): { text: string; status: ObservatoryStatus | null } {
  const keys = findSection(sectionId)!.indicators.map((i) => i.key);
  const s = sectionState(keys, m);
  const names = (ks: ObservatoryIndicatorKey[]) => ks.map(shortName).join(", ");
  const head =
    s.culprits.length > 0
      ? `${STATUS_WORD[s.status!]}(${names(s.culprits)})`
      : s.status === "normal"
        ? "정상"
        : s.unknown.length > 0
          ? "일부 확인 불가"
          : "판정 보류";
  const tail: string[] = [];
  if (s.pending.length > 0 && head !== "판정 보류") tail.push(`판정 보류: ${names(s.pending)}`);
  if (s.unknown.length > 0) tail.push(`확인하지 못한 자료: ${names(s.unknown)}`);
  return { text: ` — ${[head, ...tail].join(" · ")}`, status: s.status };
}

/* ────────────────────────────────────────────────────────────
 * 관측소 1 — 배관
 *
 * 카드를 다 읽지 않아도 첫 줄에서 시스템 상태가 잡히게 한다.
 * 다섯 지표를 성격별로 세 덩어리로 묶어 읽는다.
 *   쿠션 = RRP (①)
 *   본체 = 지급준비금 (②)
 *   배관 = SOFR−IORB · SRF · 재할인 창구 (③④⑤) — 셋 중 가장 나쁜 상태로 대표
 * ──────────────────────────────────────────────────────────── */

const CUSHION_TEXT: Record<ObservatoryStatus, string> = {
  normal: "여유 있음",
  caution: "얇은 편",
  warning: "거의 없음",
};

const CORE_TEXT: Record<ObservatoryStatus, string> = {
  normal: "정상",
  caution: "빠듯",
  warning: "위험 구간",
};

const PLUMBING_TEXT: Record<ObservatoryStatus, string> = {
  normal: "정상",
  caution: "삐걱이는 중",
  warning: "경보",
};

/**
 * 관측소 1의 다섯 신호등을 한 문장으로 요약한다.
 *
 * 예) "현재: 쿠션(역레포)은 거의 없음, 본체(지급준비금)는 정상, 배관은 삐걱이는 중(SOFR−IORB 주의, SRF 주의)"
 *
 * 배관은 세 지표를 묶은 말이라, 어느 지표 때문인지 괄호로 밝힌다.
 */
function summarizeSection1(m: SnapshotMap): ObservatorySummary {
  const keys = findSection("plumbing")!.indicators.map((i) => i.key);
  // 아직 아무 데이터도 없으면 상태를 지어내지 않는다
  if (allUnknown(m, keys)) return NO_DATA;
  const cushion = st(m, "rrp");
  const core = st(m, "reserves");
  const pipes: ObservatoryIndicatorKey[] = ["sofr-iorb", "srf", "discount-window"];
  const pipe = sectionState(pipes, m);
  const end = closing("plumbing", m);

  const pipeCause = pipes
    .filter((k) => st(m, k) === "caution" || st(m, k) === "warning")
    .map((k) => `${shortName(k)} ${STATUS_WORD[st(m, k)!]}`)
    .join(", ");
  const parts = [
    `쿠션(역레포)은 ${cushion ? CUSHION_TEXT[cushion] : "확인 불가"}`,
    `본체(지급준비금)는 ${core ? CORE_TEXT[core] : "확인 불가"}`,
    `배관은 ${pipe.status ? PLUMBING_TEXT[pipe.status] : pipe.label}${pipeCause ? `(${pipeCause})` : ""}`,
  ];
  return { text: `현재: ${parts.join(", ")}${end.text}`, status: end.status };
}

/* ────────────────────────────────────────────────────────────
 * 관측소 2 — 은행
 *
 * 네 지표를 성격별로 읽는다.
 *   장부   = 채권 미실현손실 — 이미 난 손실이 자본을 얼마나 갉아먹는가
 *   자금줄 = FHLB 차입 — 돈을 구하러 다니기 시작했는가
 *   예금   = 예금 유출 — 돈이 실제로 빠져나가고 있는가
 *   부동산 = CRE 익스포저 — 상업용 부동산에 얼마나 물렸는가
 *
 * 한 덩어리로 묶지 않는다. 쌓인 상처 · 지금의 갈증 · 실제 이탈 · 물린 양은
 * 서로 다른 질문이다.
 * ──────────────────────────────────────────────────────────── */

/** FHLB 는 증가율로 읽는 지표라 "얼마"가 아니라 "움직임"으로 말한다 */
const FHLB_TEXT: Record<ObservatoryStatus, string> = {
  normal: "급증 없음",
  caution: "늘고 있음",
  warning: "급증",
};

/** 예금의 주간 갈래 — 이 갈래가 켜졌을 때만 "빠지는 중" 이라고 말한다 */
const DEPOSIT_MOVE_TEXT: Record<ObservatoryStatus, string> = {
  normal: "예금 이동은 잠잠",
  caution: "소형 은행 예금이 대형으로 빠지는 중",
  warning: "소형 은행 예금이 대형으로 빠르게 이탈",
};

/**
 * 관측소 2 요약.
 *
 * 예) "숨은 채권 손실은 자기자본의 18.9%(주의), 은행 자금줄(FHLB)은 급증 없음, 예금 이동은 잠잠,
 *      무보험 예금 비중은 43.2%(주의), 상업용 부동산은 부실채권 정상 · 지역은행 쏠림 34.8%(경보)
 *      — 경보(상업용 부동산)"
 *
 * ⚠ 예금과 부동산은 갈래마다 뜻이 다르다. 유출(움직임)과 무보험 비중(취약함), 부실(이미 아픔)과
 *   쏠림(물린 양)을 섞어 말하지 않는다. 예전에는 최종 색만 보고 "예금은 빠지는 중" 이라고 적어 틀렸다.
 */
function summarizeBanks(m: SnapshotMap): ObservatorySummary {
  const keys = findSection("banks")!.indicators.map((i) => i.key);
  if (allUnknown(m, keys)) return NO_DATA;
  const mark = (s: ObservatoryStatus | null) => (s ? `(${STATUS_WORD[s]})` : "");
  const num = (k: ObservatoryIndicatorKey) => m[k]?.raw;

  const ul = num("unrealized-losses");
  const ulText =
    typeof ul === "number"
      ? `숨은 채권 손실은 자기자본의 ${percentNear(ul, [UL_CAUTION_PCT, UL_ALERT_PCT])}${mark(st(m, "unrealized-losses"))}`
      : "숨은 채권 손실은 확인 불가";

  const fhlb = st(m, "fhlb");
  const fhlbText = `은행 자금줄(FHLB)은 ${fhlb ? FHLB_TEXT[fhlb] : "확인 불가"}`;

  const weekly = comp(m, "deposit-flight", "weekly")?.status ?? null;
  const moveText = weekly ? DEPOSIT_MOVE_TEXT[weekly] : "예금 이동은 확인 불가";
  const uninsured = comp(m, "deposit-flight", "uninsured");
  const uninsuredPct = num("deposit-flight");
  const uninsuredText =
    uninsured && !uninsured.missing && typeof uninsuredPct === "number"
      ? `무보험 예금 비중은 ${percentNear(uninsuredPct, [DF_WARN_UNINSURED_PCT, DF_ALERT_UNINSURED_PCT])}${mark(uninsured.status)}`
      : "무보험 예금 비중은 확인 불가";

  const delinq = comp(m, "cre", "delinquency")?.status ?? null;
  const momentum = comp(m, "cre", "momentum")?.status ?? null;
  const conc = comp(m, "cre", "concentration")?.status ?? null;
  const concPct = num("cre");
  const bad = worstStatus([delinq, momentum]);
  const badText =
    bad === null || ((delinq === null || momentum === null) && bad === "normal")
      ? "부실채권 확인 불가"
      : `부실채권 ${STATUS_WORD[bad]}`;
  const concText =
    conc && typeof concPct === "number" ? `지역은행 쏠림 ${percentNear(concPct, [CRE_WARN_CONCENTRATION_PCT, CRE_ALERT_CONCENTRATION_PCT])}${mark(conc)}` : "지역은행 쏠림 확인 불가";

  const end = closing("banks", m);
  return {
    text: `${ulText}, ${fhlbText}, ${moveText}, ${uninsuredText}, 상업용 부동산은 ${badText} · ${concText}${end.text}`,
    status: end.status,
  };
}

/* ────────────────────────────────────────────────────────────
 * 관측소 3 — 그림자금융
 *
 * 세 지표는 묶어 읽을 덩어리가 아니다. 각자의 숫자를 한 줄에 나란히 둔다.
 * ⚠ 베이시스의 백분위는 "쌓인 규모" 이고 판정은 "4주·8주 동안 줄어든 폭" 이다. 둘을 섞어 읽지 않게
 *   규모라고 밝히고, 신호가 켜지면 줄어든 것이 이유임을 적는다(몇 주 변화인지는 카드의 이유에 있다).
 * ──────────────────────────────────────────────────────────── */

/**
 * 예) "국채 베이시스(대리 지표)의 쌓인 규모는 최근 3년 중 22번째 백분위,
 *      은행의 비예금 금융기관 대출은 전년 대비 +20.0%(재분류 보정), … — 정상"
 */
function summarizeShadowBanking(m: SnapshotMap): ObservatorySummary {
  const keys = findSection("shadow-banking")!.indicators.map((i) => i.key);
  if (allUnknown(m, keys)) return NO_DATA;
  const pctile = m["basis-trade"]?.raw;
  const yoy = m["nbfi-loans"]?.raw;
  const net = m["scoos-hedge-fund"]?.raw;
  const basis = st(m, "basis-trade");

  const basisText =
    typeof pctile === "number"
      ? `국채 베이시스(대리 지표)의 쌓인 규모는 최근 3년 중 ${Math.floor(pctile)}번째 백분위${
          basis === "caution" || basis === "warning" ? "이고 최근 평소보다 크게 줄었음" : ""
        }`
      : "국채 베이시스는 확인 불가";
  const nbfiText =
    typeof yoy === "number"
      ? `은행의 비예금 금융기관 대출은 전년 대비 ${yoy >= 0 ? "+" : ""}${yoy.toFixed(1)}%(재분류 보정)`
      : "은행의 비예금 금융기관 대출은 확인 불가";
  const scoosText =
    typeof net === "number"
      ? `헤지펀드 조달 조건은 순강화 ${net >= 0 ? "+" : ""}${net.toFixed(1)}%p`
      : "헤지펀드 조달 조건은 확인 불가";

  const end = closing("shadow-banking", m);
  return { text: `${basisText}, ${nbfiText}, ${scoosText}${end.text}`, status: end.status };
}

/* ────────────────────────────────────────────────────────────
 * 관측소 4 — 국채시장
 *
 * 입찰 두 지표는 "수요" 한 덩어리로 묶는다 (둘 중 나쁜 쪽). 판정이 최근 28일 창이라 그렇게 적는다.
 * ──────────────────────────────────────────────────────────── */

const DEMAND_TEXT: Record<ObservatoryStatus, string> = {
  normal: "평소 수준",
  caution: "약했던 입찰 있음",
  warning: "크게 약했던 입찰 있음",
};

/**
 * 예) "최근 28일 입찰 수요는 평소 수준, 금리 변동성은 최근 10년 중 75번째 백분위,
 *      해외 보유는 전년 대비 +0.9%, … — 정상"
 */
function summarizeTreasuryMarket(m: SnapshotMap): ObservatorySummary {
  const keys = findSection("treasury-market")!.indicators.map((i) => i.key);
  if (allUnknown(m, keys)) return NO_DATA;
  const demand = sectionState(["auction-bid-to-cover", "auction-dealer-share"], m);
  const dealerChange = m["dealer-treasury-positions"]?.raw;
  const volPct = m["rate-volatility"]?.raw;
  const ticYoy = m["foreign-holdings"]?.raw;
  const demandText = `최근 28일 입찰 수요는 ${demand.status ? DEMAND_TEXT[demand.status] : demand.label}`;
  const volText =
    typeof volPct === "number"
      ? `금리 변동성은 최근 10년 중 ${Math.floor(volPct)}번째 백분위`
      : "금리 변동성은 확인 불가";
  const ticText =
    typeof ticYoy === "number"
      ? `해외 보유는 전년 대비 ${ticYoy >= 0 ? "+" : ""}${ticYoy.toFixed(1)}%`
      : "해외 보유는 확인 불가";
  const dealerText =
    typeof dealerChange === "number"
      ? `딜러 국채 보유는 4주 ${dealerChange >= 0 ? "+" : ""}${dealerChange.toFixed(1)}십억 달러`
      : m["dealer-treasury-positions"]?.value
        ? "딜러 국채 보유는 4주 변화 계산 불가"
        : "딜러 국채 보유는 확인 불가";
  const end = closing("treasury-market", m);
  return { text: `${demandText}, ${volText}, ${ticText}, ${dealerText}${end.text}`, status: end.status };
}

/* ────────────────────────────────────────────────────────────
 * 관측소 5 — 신용의 벽
 * ──────────────────────────────────────────────────────────── */

const SPREAD_TEXT: Record<ObservatoryStatus, string> = {
  normal: "평소 범위",
  caution: "넓은 편",
  warning: "매우 넓음",
};

/** 예) "회사채 신용 스프레드는 0.93%p(평소 범위), 기업대출 상각률은 0.58% — 정상" */
function summarizeCreditWall(m: SnapshotMap): ObservatorySummary {
  const keys = findSection("credit-wall")!.indicators.map((i) => i.key);
  if (allUnknown(m, keys)) return NO_DATA;
  const spread = st(m, "gz-spread");
  const gz = m["gz-spread"]?.raw;
  const rate = m["business-chargeoffs"]?.raw;
  const spreadText =
    typeof gz === "number"
      ? `회사채 신용 스프레드는 ${gz.toFixed(2)}%p(${spread ? SPREAD_TEXT[spread] : "판정 보류"})`
      : "회사채 신용 스프레드는 확인 불가";
  const rateText = typeof rate === "number" ? `기업대출 상각률은 ${rate.toFixed(2)}%` : "기업대출 상각률은 확인 불가";
  const end = closing("credit-wall", m);
  return { text: `${spreadText}, ${rateText}${end.text}`, status: end.status };
}

/* ────────────────────────────────────────────────────────────
 * 관측소 6 — 신참 결절점
 *
 * 지금은 지표가 하나(대형 기술기업 설비투자)라 그 증가율과 판정을 그대로 붙인다.
 * ──────────────────────────────────────────────────────────── */

/** 예) "대형 기술기업 5곳 설비투자는 전년 대비 +86.5% — 판정 보류(표본 부족)" */
function summarizeNewNodes(m: SnapshotMap): ObservatorySummary {
  const snap = m["ai-capex"];
  if (!snap?.value) return NO_DATA;
  const yoy = snap.raw;
  const yoyText =
    typeof yoy === "number"
      ? `대형 기술기업 5곳 설비투자는 전년 대비 ${yoy >= 0 ? "+" : ""}${yoy.toFixed(1)}%`
      : "대형 기술기업 5곳 설비투자는 전년 대비 계산 불가";
  const end = snap.status
    ? STATUS_WORD[snap.status]
    : unknown(m, "ai-capex")
      ? "일부 확인 불가"
      : `판정 보류${snap.pendingReason ? `(${snap.pendingReason})` : ""}`;
  return { text: `${yoyText} — ${end}`, status: snap.status };
}

/* ────────────────────────────────────────────────────────────
 * 레지스트리
 * ──────────────────────────────────────────────────────────── */

/** 섹션 id → 그 섹션의 요약 함수 */
const SECTION_SUMMARIZERS: Record<string, (m: SnapshotMap) => ObservatorySummary> = {
  plumbing: summarizeSection1,
  banks: summarizeBanks,
  "shadow-banking": summarizeShadowBanking,
  "treasury-market": summarizeTreasuryMarket,
  "credit-wall": summarizeCreditWall,
  "new-nodes": summarizeNewNodes,
};

/**
 * 섹션 요약 한 줄. 요약 함수가 등록되지 않은 섹션이면 null.
 *
 * null 을 받은 화면은 요약 줄을 그리지 않는다 (문장을 지어내지 않는다).
 */
export function summarizeSection(sectionId: string, snapshots: SnapshotMap): ObservatorySummary | null {
  const fn = SECTION_SUMMARIZERS[sectionId];
  return fn ? fn(snapshots) : null;
}
