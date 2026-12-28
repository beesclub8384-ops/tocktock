/**
 * 지표 스냅샷 레지스트리 — 카드 한 장에 필요한 실측값을 읽는다
 *
 * 1층 목록은 모든 지표를, 2층 섹션 페이지는 자기 섹션 지표만 읽는다.
 *
 * ⚠ 상세 페이지처럼 자기 API 를 HTTP 로 부르지 않고 Redis 를 직접 읽는다.
 *   카드 화면은 지표 여러 개를 한꺼번에 봐야 해서, HTTP 로 가면 한 번 그리는 데
 *   서버리스 호출이 지표 수만큼 붙고 전체 시계열(SRF 만 7천 건)을 직렬화했다
 *   되파싱하게 된다. 수집·판정 로직은 그대로 두고 호출만 직접 한다.
 *
 * ⚠ 이 파일은 서버 전용이다 (Redis 접근). 클라이언트 컴포넌트에서 import 금지.
 *   네비게이션이 읽는 표시용 메타는 lib/observatory-catalog.ts 에 있다.
 *
 * 지표를 늘릴 때: 아래 LOADERS 에 한 줄 등록하면 끝이다. 카탈로그의
 * ObservatoryIndicatorKey 에 key 를 추가하고 여기에 안 넣으면 **타입 에러**가
 * 나므로, 등록을 빠뜨린 채 배포되는 일은 없다.
 */
import {
  allIndicatorKeys,
  findIndicator,
  type ObservatoryIndicatorKey,
} from "@/lib/observatory-catalog";
import {
  evaluateDiscountWindow,
  evaluateReserves,
  evaluateRrp,
  evaluateSofrIorb,
  evaluateSrf,
  evaluateUnrealizedLosses,
  evaluateFhlb,
  evaluateDepositFlight,
  evaluateCre,
  evaluateBasisTrade,
  withChanges,
  evaluateNbfiLoans,
  withNbfiChanges,
  evaluateAuction,
  withAuctionSurprises,
  evaluateRateVol,
  withRateVol,
  evaluateTic,
  withTicChanges,
  evaluateGz,
  evaluateChargeOff,
  evaluateCapex,
  withCapexChanges,
  evaluateScoos,
  evaluateDealer,
  withDealerChanges,
  CAPEX_MIN_OBS,
  BT_LOOKBACK_WEEKS,
  evaluateDepositFlightQuarterly,
  evaluateDepositFlightWeekly,
  tailFiringStats,
  FIRING_REGIME_START,
  auctionFiringStats,
  basisTradeFiringStats,
  capexFiringStats,
  chargeOffFiringStats,
  dealerFiringStats,
  gzFiringStats,
  nbfiFiringStats,
  rateVolFiringStats,
  scoosFiringStats,
  ticFiringStats,
  auctionWindowStatuses,
  dealerStatuses,
  evaluateBasisTradeAt,
  evaluateCapexAt,
  evaluateChargeOffAt,
  evaluateGzAt,
  evaluateNbfiLoansAt,
  evaluateScoosAt,
  evaluateTicAt,
  rateVolStatuses,
  type FiringStats,
  type ObservatoryStatus,
} from "@/lib/observatory-constants";
import { findSince, type HistoryTrack, type SinceInfo } from "@/lib/observatory-layers";
// 판정 이유(업그레이드 1단계) — 판정 결과 객체를 문장으로 옮기고, 자료 결측을 "정상" 으로 말하지 않게 막는다
import {
  auctionReasons,
  basisTradeReasons,
  creReasons,
  depositFlightReasons,
  discountWindowReasons,
  fmtEok,
  fmtPct,
  fmtPp,
  fhlbReasons,
  firedReasons,
  guardStatus,
  levelReasons,
  missingLabels,
  nbfiReasons,
  rateVolReasons,
  reservesReasons,
  rrpReasons,
  sofrIorbReasons,
  srfReasons,
  ticReasons,
  unrealizedLossReasons,
  type FiredReason,
  type ReasonComponent,
} from "@/lib/observatory-reasons";
import { FREQUENT_FIRING_PCT } from "./firing-rate";
import { loadSofrIorb } from "@/lib/observatory-sofr-iorb";
import { loadSrf } from "@/lib/observatory-srf";
import { loadDiscountWindow } from "@/lib/observatory-discount-window";
import { loadRrp } from "@/lib/observatory-rrp";
import { loadReserves } from "@/lib/observatory-reserves";
// 관측소 2 — FRED 가 아니라 FDIC 분기 보고서에서 온다
import { loadUnrealizedLosses } from "@/lib/observatory-banks";
import { loadFhlb } from "@/lib/observatory-fhlb";
import {
  loadDepositFlightQuarterly,
  loadDepositFlightWeekly,
} from "@/lib/observatory-deposit-flight";
import { loadCreConcentration, loadCreSizeSplit } from "@/lib/observatory-cre";
// 관측소 3 — CFTC TFF 보고서에서 온다
import { loadBasisTrade } from "@/lib/observatory-basis-trade";
import { loadNbfiLoans } from "@/lib/observatory-nbfi-loans";
// 관측소 4 — 재무부 Fiscal Data · FRED DGS10 · 재무부 TIC
import { loadAuctions } from "@/lib/observatory-treasury-auctions";
import { loadYields } from "@/lib/observatory-rate-vol";
import { loadTic } from "@/lib/observatory-tic";
// 관측소 5 — 연준 GZ 신용 스프레드 · FRED CORBLACBS
import { loadChargeOffs, loadGz } from "@/lib/observatory-credit";
// 관측소 6 — SEC XBRL 공시
import { loadCapex } from "@/lib/observatory-capex";
// 미션 3 — 연준 SCOOS · 뉴욕 연은 딜러 통계
import { loadScoos } from "@/lib/observatory-scoos";
import { loadDealers } from "@/lib/observatory-dealers";
// 카드 표기는 지표들을 나란히 놓고 읽는 화면이라 단위를 십억 달러로
// 통일한다 (상세 페이지 포맷터는 지표별로 단위를 바꿔서 카드에는 안 맞는다).
// 자세한 이유는 card-format.ts 상단 주석 참고.
import {
  formatCardBillions,
  formatCardBp,
  formatCardPercent,
  formatCardQoq,
  formatCardDepositFlight,
  formatCardCre,
  formatCardBasisTrade,
  formatCardNbfiLoans,
  formatCardAuction,
  type CardValue,
} from "./card-format";
// 오래된 자료 경고 (미션 13) — 기준과 근거는 lib/observatory-freshness.ts
import {
  checkStale,
  staleParts,
  FRESH_AUCTIONS,
  FRESH_CFTC,
  FRESH_CHARGEOFFS,
  FRESH_DEALERS,
  FRESH_DW,
  FRESH_FDIC,
  FRESH_GZ,
  FRESH_H15,
  FRESH_H8,
  FRESH_RESERVES,
  FRESH_RRP,
  FRESH_SCOOS,
  FRESH_SEC,
  FRESH_SOFR,
  FRESH_SRF,
  FRESH_TIC,
  FRESH_Z1,
  type StalePart,
} from "@/lib/observatory-freshness";

/**
 * 로드 실패를 조용히 삼키지 않기 위한 껍데기.
 *
 * 한 지표가 실패해도 화면 전체는 떠야 하므로 폴백은 그대로 두되, 무엇이
 * 실패했는지는 반드시 로그에 남긴다. 로그가 없으면 카드가 "수집 대기" 로
 * 보이는 게 첫 수집 전인지 장애인지 구분되지 않는다 — 전형적인 무음 실패다.
 */
async function orLog<T>(key: string, p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch (e) {
    console.error(`[observatory/snapshots] ${key} 로드 실패:`, e);
    return fallback;
  }
}

/** 카드 한 장에 필요한 실측 정보 */
export interface IndicatorSnapshot {
  status: ObservatoryStatus | null;
  /** 현재값 표시. 데이터 없으면 null */
  value: CardValue | null;
  /** 기준일 YYYY-MM-DD. 데이터 없으면 null */
  asOf: string | null;
  /**
   * 화면 표기가 아닌 **원시 수치**. 요약 문장이 숫자를 품어야 할 때 쓴다.
   *
   * value.main 은 "12.4%" 같은 완성된 문자열이라 문장에 다시 끼워 넣기 어렵다.
   * 필요한 지표만 채우고, 안 채우면 undefined 다.
   */
  raw?: number | null;
  /** 값은 있는데 판정하지 않는 이유 (예: "표본 부족"). 카드가 "판정 보류(표본 부족)" 로 쓴다 */
  pendingReason?: string;
  /**
   * 마지막 자료가 지표별 기준보다 오래됐으면 지연된 갈래들, 아니면 null/undefined (미션 13).
   * 판정(status)·값은 그대로 두고 "그 시점 기준" 이라는 안내만 덧붙이는 데 쓴다.
   */
  stale?: StalePart[] | null;
  /** 판정 갈래별 상태와 이유. 갈래가 하나뿐이면 길이 1 */
  components?: ReasonComponent[];
  /** 주의·경보의 이유 문장들 (정상·보류면 빈 배열) */
  reasons?: FiredReason[];
  /** 자료가 없어 확인하지 못한 갈래 이름들. 비어 있지 않으면 status 는 절대 "정상" 이 아니다 */
  missing?: string[];
  /** 과거에 자주 켜진 신호(발동 비율 15% 초과). loadSnapshots 에 firing 을 줄 때만 채운다 */
  frequent?: { label: string | null; pct: number; /** 이 비율이 어느 갈래의 것인지. 없으면 지표 전체 */ components?: string[] }[];
  /** 켜진 갈래마다, 지금 상태가 언제부터 이어졌는지 (2A단계). 다시 계산하지 못하면 그 갈래는 없다 */
  since?: Record<string, SinceInfo>;
}

/** 발동 비율을 구하는 함수들 — 계산이 무거워 필요할 때만 부른다 */
type FiringFn = () => {
  label: string | null;
  /** 이 비율이 어느 갈래의 것인지. 없으면 지표 전체 */
  components?: string[];
  stats: FiringStats;
}[];
/** 갈래별 과거 판정 — 거슬러 올라가는 만큼만 계산하도록 함수로 넘긴다 */
type HistoryFn = () => HistoryTrack[];
type LoadedSnapshot = IndicatorSnapshot & { firingFn?: FiringFn; historyFn?: HistoryFn };

/** 고정 기준 판정이 쓰는 꼬리 길이 — tailFiringStats 와 같은 30 (시험이 두 결과가 같은지 본다) */
const HISTORY_TAIL = 30;

/**
 * 고정 기준으로 판정하는 지표의 과거 판정.
 * has: 판정에 쓰는 값이 있는 시점인지. 판정 함수는 값이 없으면 "정상" 을 돌려주므로 여기서 null 로 바꾼다.
 */
function fixedTrack<T>(
  component: string,
  labels: string[],
  series: T[],
  has: (row: T) => boolean,
  statusOf: (tail: T[]) => ObservatoryStatus | null,
  fromLabel?: string
): HistoryTrack {
  return {
    component,
    labels,
    statusAt: (i) =>
      (fromLabel !== undefined && labels[i] < fromLabel) || !has(series[i])
        ? null
        : statusOf(series.slice(Math.max(0, i + 1 - HISTORY_TAIL), i + 1)),
  };
}
const isNum = (v: unknown): v is number => typeof v === "number";

/**
 * 스냅샷 완성 — 이유와 결측 표시를 붙이고, 결측이 있으면 "정상" 을 막는다(guardStatus).
 * 모든 갈래가 있으면 status 는 판정 함수의 결과 그대로다.
 */
function finish(
  base: IndicatorSnapshot,
  components: ReasonComponent[],
  firingFn?: FiringFn,
  historyFn?: HistoryFn
): LoadedSnapshot {
  return {
    ...base,
    status: guardStatus(base.status, components),
    components,
    reasons: firedReasons(components),
    missing: missingLabels(components),
    firingFn,
    historyFn,
  };
}

/** 자료가 하나도 없는 지표 — 읽기 오류·키 없음·빈 자료가 모두 여기로 온다 */
function nothing(components: ReasonComponent[]): LoadedSnapshot {
  return finish(
    { status: null, value: null, asOf: null },
    components.map((c) => ({ ...c, status: null, reason: null, missing: true }))
  );
}

const only = (stats: FiringStats) => [{ label: null, stats }];

export const EMPTY_SNAPSHOT: IndicatorSnapshot = {
  status: null,
  value: null,
  asOf: null,
};

/**
 * 지표 하나의 스냅샷을 읽는 함수들.
 *
 * 수집이 실패해도 그 카드만 "수집 대기" 로 떨어지고 화면 전체는 그대로 뜬다.
 */
const LOADERS: Record<ObservatoryIndicatorKey, () => Promise<LoadedSnapshot>> = {
  rrp: async () => {
    const rows = await orLog("rrp", loadRrp(), []);
    const v = evaluateRrp(rows);
    const components = rrpReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardBillions(v.latest.balanceBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_RRP, v.latest.date)]),
        }, components, () => only(tailFiringStats(rows.map((p) => p.date), rows, (t) => evaluateRrp(t).status, FIRING_REGIME_START.rrp)), () => [fixedTrack("balance", rows.map((p) => p.date), rows, (p) => isNum(p.balanceBillions), (t) => evaluateRrp(t).status, FIRING_REGIME_START.rrp)])
      : nothing(components);
  },
  reserves: async () => {
    const rows = await orLog("reserves", loadReserves(), []);
    const v = evaluateReserves(rows);
    const components = reservesReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardBillions(v.latest.balanceBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_RESERVES, v.latest.date)]),
        }, components, () => only(tailFiringStats(rows.map((p) => p.date), rows, (t) => evaluateReserves(t).status, FIRING_REGIME_START.reserves)), () => [fixedTrack("balance", rows.map((p) => p.date), rows, (p) => isNum(p.balanceBillions), (t) => evaluateReserves(t).status, FIRING_REGIME_START.reserves)])
      : nothing(components);
  },
  "sofr-iorb": async () => {
    const rows = await orLog("sofr-iorb", loadSofrIorb(), []);
    const v = evaluateSofrIorb(rows);
    const components = sofrIorbReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardBp(v.latest.spreadBp),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_SOFR, v.latest.date)]),
        }, components, () => only(tailFiringStats(rows.map((p) => p.date), rows, (t) => evaluateSofrIorb(t).status)), () => [fixedTrack("spread", rows.map((p) => p.date), rows, (p) => isNum(p.spreadBp), (t) => evaluateSofrIorb(t).status)])
      : nothing(components);
  },
  srf: async () => {
    const rows = await orLog("srf", loadSrf(), []);
    const v = evaluateSrf(rows);
    const components = srfReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardBillions(v.latest.usageBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_SRF, v.latest.date)]),
        }, components, () => only(tailFiringStats(rows.map((p) => p.date), rows, (t) => evaluateSrf(t).status, FIRING_REGIME_START.srf)), () => [fixedTrack("usage", rows.map((p) => p.date), rows, (p) => isNum(p.usageBillions), (t) => evaluateSrf(t).status, FIRING_REGIME_START.srf)])
      : nothing(components);
  },
  "discount-window": async () => {
    const rows = await orLog("discount-window", loadDiscountWindow(), []);
    const v = evaluateDiscountWindow(rows);
    const components = discountWindowReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardBillions(v.latest.balanceBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_DW, v.latest.date)]),
        }, components, () => only(tailFiringStats(rows.map((p) => p.date), rows, (t) => evaluateDiscountWindow(t).status)), () => [fixedTrack("balance", rows.map((p) => p.date), rows, (p) => isNum(p.balanceBillions), (t) => evaluateDiscountWindow(t).status)])
      : nothing(components);
  },
  // ⚠ 분기 지표라 asOf 가 날짜가 아니라 분기 말일이다. 카드에는 "2026.06.30
  //   기준" 대신 분기를 보여주는 편이 정확해서 note 에 분기를 넣는다.
  "unrealized-losses": async () => {
    const store = await orLog("unrealized-losses", loadUnrealizedLosses(), {
      series: [],
      meta: null,
    });
    const v = evaluateUnrealizedLosses(store.series);
    const components = unrealizedLossReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardPercent(v.latest.ratioPct, v.latest.quarter),
          asOf: v.latest.quarterEnd,
          raw: v.latest.ratioPct,
          stale: staleParts([checkStale(FRESH_FDIC, v.latest.quarter)]),
        }, components, () => only(tailFiringStats(store.series.map((p) => p.quarter), store.series, (t) => evaluateUnrealizedLosses(t).status)), () => [fixedTrack("ratio", store.series.map((p) => p.quarter), store.series, (p) => isNum(p.ratioPct), (t) => evaluateUnrealizedLosses(t).status)])
      : nothing(components);
  },
  // 분기 지표. 레벨이 아니라 전분기 대비 증가율로 판정하므로 카드에도
  // 잔액과 증가율을 함께 보여준다 (잔액만 보면 왜 주의인지 알 수 없다).
  "fhlb": async () => {
    const rows = await orLog("fhlb", loadFhlb(), []);
    const v = evaluateFhlb(rows);
    const components = fhlbReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardQoq(v.latest.advancesBillions, v.latest.qoqChangePct),
          asOf: null,
          raw: v.latest.qoqChangePct,
          stale: staleParts([checkStale(FRESH_Z1, v.latest.quarter)]),
        }, components, () => only(tailFiringStats(rows.map((p) => p.quarter), rows, (t) => evaluateFhlb(t).status)), () => [fixedTrack("growth", rows.map((p) => p.quarter), rows, (p) => isNum(p.qoqChangePct), (t) => evaluateFhlb(t).status)])
      : nothing(components);
  },
  // 주간·분기 두 파트를 합쳐 더 나쁜 쪽으로 판정한다. 카드에는 둘 다 보인다.
  "deposit-flight": async () => {
    const [weekly, quarterly] = await Promise.all([
      orLog("deposit-flight(주간)", loadDepositFlightWeekly(), []),
      orLog("deposit-flight(분기)", loadDepositFlightQuarterly(), []),
    ]);
    const v = evaluateDepositFlight(weekly, quarterly);
    const components = depositFlightReasons(v);
    if (!v.latestWeekly && !v.latestQuarterly) return nothing(components);
    return finish({
      status: v.status,
      value: formatCardDepositFlight(
        v.latestQuarterly?.uninsuredSharePct ?? null,
        v.latestWeekly?.weeklyChangePp ?? null
      ),
      asOf: v.latestWeekly?.date ?? null,
      raw: v.latestQuarterly?.uninsuredSharePct ?? null,
      stale: staleParts([
        checkStale(FRESH_H8, v.latestWeekly?.date, "주간 자료(연준 H.8)"),
        checkStale(FRESH_FDIC, v.latestQuarterly?.quarter, "분기 자료(FDIC)"),
      ]),
    }, components, () => [
      { label: "주간 이동", components: ["weekly"], stats: tailFiringStats(weekly.map((p) => p.date), weekly, evaluateDepositFlightWeekly) },
      { label: "무보험 비중", components: ["uninsured"], stats: tailFiringStats(quarterly.map((p) => p.quarter), quarterly, evaluateDepositFlightQuarterly) },
    ], () => [
      fixedTrack("weekly", weekly.map((p) => p.date), weekly, (p) => isNum(p.weeklyChangePp), evaluateDepositFlightWeekly),
      fixedTrack("uninsured", quarterly.map((p) => p.quarter), quarterly, (p) => isNum(p.uninsuredSharePct), evaluateDepositFlightQuarterly),
    ]);
  },
  // 연체율(FRED 규모별 + 워크북 임대용)과 집중도(워크북)를 합쳐 판정한다.
  // raw 는 지역은행 집중도 — 요약 문장이 그 숫자를 쓴다.
  cre: async () => {
    const [sizeSplit, store] = await Promise.all([
      orLog("cre(연체율)", loadCreSizeSplit(), []),
      orLog("cre(집중도)", loadCreConcentration(), {
        delinquency: [],
        concentration: [],
        buckets: [],
      }),
    ]);
    const v = evaluateCre(store.delinquency, sizeSplit, store.concentration);
    const components = creReasons(v);
    if (!v.latestDelinquency && !v.latestConcentration) return nothing(components);
    return finish({
      status: v.status,
      value: formatCardCre(
        v.latestDelinquency?.investorNoncurrentPct ?? null,
        v.regionalConcentrationPct,
        // 최종 판정을 만든 쪽을 큰 글씨로 (부실 수준·속도가 같은 등급이면 부실 쪽)
        v.status !== "normal" && v.delinquencyStatus !== v.status && v.momentumStatus !== v.status
          ? "concentration"
          : "delinquency"
      ),
      asOf: null,
      raw: v.regionalConcentrationPct,
      // 판정에 쓰는 두 값(부실채권 비율·집중도)이 같은 FDIC 워크북에서 온다. 둘 중 오래된 분기로 본다
      stale: staleParts([
        checkStale(
          FRESH_FDIC,
          [v.latestDelinquency?.quarter, v.latestConcentration?.quarter]
            .filter((q): q is string => typeof q === "string")
            .sort()[0]
        ),
      ]),
    }, components, () => [
      {
        label: "부실채권",
        components: ["delinquency", "momentum"],
        stats: tailFiringStats(store.delinquency.map((p) => p.quarter), store.delinquency, (t) => evaluateCre(t, [], []).status),
      },
      {
        label: "지역은행 쏠림",
        components: ["concentration"],
        stats: tailFiringStats(store.concentration.map((p) => p.quarter), store.concentration, (t) => evaluateCre([], [], t).concentrationStatus),
      },
    ], () => {
      const dq = store.delinquency.map((p) => p.quarter);
      return [
        fixedTrack("delinquency", dq, store.delinquency, (p) => isNum(p.investorNoncurrentPct), (t) => evaluateCre(t, [], []).delinquencyStatus),
        fixedTrack("momentum", dq, store.delinquency, (p) => isNum(p.yoyChangePp), (t) => evaluateCre(t, [], []).momentumStatus),
        fixedTrack(
          "concentration",
          store.concentration.map((p) => p.quarter),
          store.concentration,
          (p) => isNum(evaluateCre([], [], [p]).regionalConcentrationPct),
          (t) => evaluateCre([], [], t).concentrationStatus
        ),
      ];
    });
  },
  // 주간 지표. 판정이 백분위라 값이 있어도 status 가 null(판정 보류)일 수 있다.
  // raw 는 최근 3년 백분위 — 요약 문장이 그 숫자를 쓴다.
  "basis-trade": async () => {
    const rows = withChanges(await orLog("basis-trade", loadBasisTrade(), []));
    const v = evaluateBasisTrade(rows);
    const components = basisTradeReasons(v);
    // 분포는 충분한데 최신 행의 4주·8주 변화가 없으면, 보고일 간격이 평소(7일)와 달라 짝이 안 맞은 것이다
    const gapBroken =
      v.status === null &&
      rows.length >= BT_LOOKBACK_WEEKS &&
      v.latest !== null &&
      (v.latest.change4wBillions === null || v.latest.change8wBillions === null);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardBasisTrade(v.latest.notionalBillions, v.latest.netShortPctOfOi),
          asOf: v.latest.date,
          raw: v.percentile3y,
          pendingReason: gapBroken ? "보고일 간격이 달라 4주·8주 변화 계산 불가" : undefined,
          stale: staleParts([checkStale(FRESH_CFTC, v.latest.date)]),
        }, components, () => only(basisTradeFiringStats(rows)), () => [{ component: "liquidation", labels: rows.map((r) => r.date), statusAt: (i) => evaluateBasisTradeAt(rows, i).status }])
      : nothing(components);
  },
  // 주간 지표. 판정은 재분류 보정 전년 대비 증가율의 분포 백분위라 값이 있어도 보류일 수 있다.
  // raw 는 보정 증가율 — 요약 문장이 그 숫자를 쓴다 (판정과 같은 값이어야 한다).
  "nbfi-loans": async () => {
    const rows = withNbfiChanges(await orLog("nbfi-loans", loadNbfiLoans(), []));
    const v = evaluateNbfiLoans(rows);
    const components = nbfiReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardNbfiLoans(v.latest.loansBillions, v.latest.adjustedYoyPct),
          asOf: v.latest.date,
          raw: v.latest.adjustedYoyPct,
          stale: staleParts([checkStale(FRESH_H8, v.latest.date)]),
        }, components, () => only(nbfiFiringStats(rows)), () => [{ component: "growth", labels: rows.map((r) => r.date), statusAt: (i) => evaluateNbfiLoansAt(rows, i).status }])
      : nothing(components);
  },
  // 관측소 4. 입찰 두 지표는 같은 원자료(Redis 키 하나)를 읽는다.
  // 상태는 최근 28일 입찰 중 최악이고, 카드 값은 가장 최근 입찰이다.
  "auction-bid-to-cover": async () => {
    const rows = withAuctionSurprises(await orLog("auctions", loadAuctions(), []));
    const v = evaluateAuction(rows, "btc");
    const components = auctionReasons(v, "btc");
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardAuction(
            `${v.latest.bidToCover.toFixed(2)}배`,
            v.latest.termYears,
            v.latest.btcSurprise,
            ""
          ),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_AUCTIONS, v.latest.date)]),
        }, components, () => only(auctionFiringStats(rows, "btc")), () => {
          const s = auctionWindowStatuses(rows, "btc");
          return [{ component: "window", labels: rows.map((r) => r.date), statusAt: (i) => s[i] }];
        })
      : nothing(components);
  },
  "auction-dealer-share": async () => {
    const rows = withAuctionSurprises(await orLog("auctions", loadAuctions(), []));
    const v = evaluateAuction(rows, "pd");
    const components = auctionReasons(v, "pd");
    return v.latest
      ? finish({
          status: v.status,
          value: formatCardAuction(
            v.latest.dealerSharePct === null ? "—" : `${v.latest.dealerSharePct.toFixed(1)}%`,
            v.latest.termYears,
            v.latest.pdSurprise,
            "%p"
          ),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_AUCTIONS, v.latest.date)]),
        }, components, () => only(auctionFiringStats(rows, "pd")), () => {
          const s = auctionWindowStatuses(rows, "pd");
          return [{ component: "window", labels: rows.map((r) => r.date), statusAt: (i) => s[i] }];
        })
      : nothing(components);
  },
  // raw 는 최근 10년 창 안의 순위 — 요약 문장이 쓴다
  "rate-volatility": async () => {
    const rows = withRateVol(await orLog("rate-volatility", loadYields(), []));
    const v = evaluateRateVol(rows);
    const components = rateVolReasons(v);
    return v.latest && v.latest.rv20Bp !== null
      ? finish({
          status: v.status,
          value: {
            main: `${v.latest.rv20Bp.toFixed(1)}bp`,
            note: v.percentile === null ? undefined : `최근 10년 중 ${Math.floor(v.percentile)}번째 백분위`,
          },
          asOf: v.latest.date,
          raw: v.percentile,
          stale: staleParts([checkStale(FRESH_H15, v.latest.date)]),
        }, components, () => only(rateVolFiringStats(rows)), () => {
          const s = rateVolStatuses(rows);
          return [{ component: "vol", labels: rows.map((r) => r.date), statusAt: (i) => s[i] }];
        })
      : nothing(components);
  },
  // 분기 설문. raw 는 순강화 비율(요약 문장이 쓴다)
  "scoos-hedge-fund": async () => {
    const rows = await orLog("scoos-hedge-fund", loadScoos(), []);
    const v = evaluateScoos(rows);
    const components = levelReasons(v, { id: "net", label: "헤지펀드 조달 조건", what: "조사의 순강화 비율이", value: fmtPp });
    if (v.latestLabel === null || v.latestValue === null) return nothing(components);
    const month = ["3", "6", "9", "12"][Number(v.latestLabel.slice(5)) - 1];
    return finish({
      status: v.status,
      value: {
        main: `${v.latestValue > 0 ? "+" : ""}${v.latestValue.toFixed(1)}%p`,
        note: `${v.latestLabel.slice(0, 4)}년 ${month}월 조사 · 순강화 비율`,
      },
      asOf: null,
      raw: v.latestValue,
      stale: staleParts([checkStale(FRESH_SCOOS, v.latestLabel)]),
    }, components, () => only(scoosFiringStats(rows)), () => [{ component: "net", labels: rows.map((r) => r.quarter), statusAt: (i) => evaluateScoosAt(rows, i).status }]);
  },
  // 주간. raw 는 4주 변화(십억 달러)
  "dealer-treasury-positions": async () => {
    const rows = withDealerChanges(await orLog("dealer-treasury-positions", loadDealers(), []));
    const latest = rows[rows.length - 1];
    const v = evaluateDealer(rows);
    const components = levelReasons(v, { id: "change4w", label: "딜러 국채 보유의 4주 변화", what: "기준 4주 증가액이", value: fmtEok, emptyIsMissing: false });
    if (!latest) return nothing(components);
    const ch = latest.change4wBillions;
    return finish({
      status: v.status,
      value: {
        main: formatCardBillions(latest.netBillions).main,
        note: ch === null ? "4주 변화 계산 불가" : `4주 변화 ${ch >= 0 ? "+" : ""}${ch.toFixed(1)}십억 달러`,
      },
      asOf: latest.date,
      raw: ch,
      pendingReason: ch === null ? "4주 전 값이 없거나 통계 기준이 바뀐 구간이라 4주 변화 계산 불가" : undefined,
      stale: staleParts([checkStale(FRESH_DEALERS, latest.date)]),
    }, components, () => only(dealerFiringStats(rows)), () => {
          const s = dealerStatuses(rows);
          return [{ component: "change4w", labels: rows.map((r) => r.date), statusAt: (i) => s[i] }];
        });
  },
  // 월간. asOf 는 날짜가 아니라 월이라 note 에 넣는다. raw 는 12개월 증가율
  "foreign-holdings": async () => {
    const rows = withTicChanges(await orLog("foreign-holdings", loadTic(), []));
    const v = evaluateTic(rows);
    const components = ticReasons(v);
    return v.latest
      ? finish({
          status: v.status,
          value: {
            main: formatCardBillions(v.latest.totalBillions).main,
            note:
              v.latest.yoyPct === null
                ? `${v.latest.month} 말`
                : `${v.latest.month} 말 · 전년 대비 ${v.latest.yoyPct >= 0 ? "+" : ""}${v.latest.yoyPct.toFixed(1)}%`,
          },
          asOf: null,
          raw: v.latest.yoyPct,
          stale: staleParts([checkStale(FRESH_TIC, v.latest.month)]),
        }, components, () => only(ticFiringStats(rows)), () => [{ component: "growth", labels: rows.map((r) => r.month), statusAt: (i) => evaluateTicAt(rows, i).status }])
      : nothing(components);
  },
  // 관측소 5. 월간·분기라 asOf 대신 note 에 시점을 넣는다. raw 는 값(요약 문장이 쓴다)
  "gz-spread": async () => {
    const rows = await orLog("gz-spread", loadGz(), []);
    const v = evaluateGz(rows);
    const components = levelReasons(v, { id: "spread", label: "회사채 신용 스프레드", what: "스프레드가", value: fmtPp });
    if (v.latestLabel === null || v.latestValue === null) return nothing(components);
    const [y, m] = v.latestLabel.split("-");
    return finish({
      status: v.status,
      value: {
        main: `${v.latestValue.toFixed(2)}%p`,
        note: `${y}년 ${Number(m)}월 · 1973년 이후 ${v.percentile === null ? "—" : Math.floor(v.percentile)}번째 백분위`,
      },
      asOf: null,
      raw: v.latestValue,
      stale: staleParts([checkStale(FRESH_GZ, v.latestLabel)]),
    }, components, () => only(gzFiringStats(rows)), () => [{ component: "spread", labels: rows.map((r) => r.month), statusAt: (i) => evaluateGzAt(rows, i).status }]);
  },
  // 분기. asOf 는 날짜가 아니라 분기라 note 에 넣는다
  "business-chargeoffs": async () => {
    const rows = await orLog("business-chargeoffs", loadChargeOffs(), []);
    const v = evaluateChargeOff(rows);
    const components = levelReasons(v, {
      id: "rate",
      label: "기업대출 상각률",
      what: "상각률이",
      value: fmtPct,
      note: "이미 난 손실이 늦게 나타나는 지표입니다.",
    });
    return v.latestLabel !== null && v.latestValue !== null
      ? finish({
          status: v.status,
          value: {
            main: `${v.latestValue.toFixed(2)}%`,
            note: `${v.latestLabel.replace("Q", "년 ")}분기 · 1985년 이후 ${v.percentile === null ? "—" : Math.floor(v.percentile)}번째 백분위`,
          },
          asOf: null,
          raw: v.latestValue,
          stale: staleParts([checkStale(FRESH_CHARGEOFFS, v.latestLabel)]),
        }, components, () => only(chargeOffFiringStats(rows)), () => [{ component: "rate", labels: rows.map((r) => r.quarter), statusAt: (i) => evaluateChargeOffAt(rows, i).status }])
      : nothing(components);
  },
  // 관측소 6. 분기라 note 에 시점을 넣는다. raw 는 전년 같은 분기 대비 증가율
  "ai-capex": async () => {
    const rows = withCapexChanges(await orLog("ai-capex", loadCapex(), []));
    const latest = rows[rows.length - 1];
    const v = evaluateCapex(rows);
    const components = levelReasons(v, { id: "growth", label: "설비투자 증가율", what: "설비투자의 1년 전 대비 증가율이", value: fmtPct });
    if (!latest) return nothing(components);
    return finish({
      status: v.status,
      // 최소 표본 규칙(분기 40개) 전이면 판정하지 않는다 — 값은 그대로 보여 준다
      pendingReason: v.status === null && v.obs < CAPEX_MIN_OBS ? "표본 부족" : undefined,
      value: {
        main: formatCardBillions(latest.totalBillions).main,
        note:
          latest.yoyPct === null
            ? `${latest.quarter.replace("Q", "년 ")}분기 5곳 합계`
            : `${latest.quarter.replace("Q", "년 ")}분기 5곳 합계 · 전년 대비 ${latest.yoyPct >= 0 ? "+" : ""}${latest.yoyPct.toFixed(1)}%`,
      },
      asOf: null,
      raw: latest.yoyPct,
      stale: staleParts([checkStale(FRESH_SEC, latest.quarter)]),
    }, components, () => only(capexFiringStats(rows)), () => [{ component: "growth", labels: rows.map((r) => r.quarter), statusAt: (i) => evaluateCapexAt(rows, i).status }]);
  },
};

/**
 * 지표들의 현재 상태를 한꺼번에 읽는다. keys 를 안 주면 카탈로그 전체.
 *
 * ⚠ 1층 목록은 섹션 카드의 종합 상태를 실제 판정과 일치시키려고 모든 지표를
 *   읽는다. 관측소가 6개까지 늘면 한 번에 30개를 읽게 되는데, 지금은 전부
 *   Promise.all 로 병렬이라 지연은 가장 느린 하나에 묶인다. 그래도 부담이
 *   커지면 섹션별 종합 상태만 따로 캐싱하는 편이 낫다 (지금은 하지 않는다).
 */
export async function loadSnapshots(
  keys: ObservatoryIndicatorKey[] = allIndicatorKeys(),
  /**
   * 자주 켜지는 신호(발동 비율 15% 초과)를 어디까지 계산할지.
   *  - "all": 모든 지표 (2층 카드) / "fired": 지금 주의·경보인 지표만 (1층 — 계산을 줄인다) / 없으면 안 한다
   */
  opts: { firing?: "all" | "fired"; /** 켜진 갈래가 언제부터 이어졌는지도 구한다 */ since?: boolean } = {}
): Promise<Partial<Record<ObservatoryIndicatorKey, IndicatorSnapshot>>> {
  const entries = await Promise.all(
    keys.map(async (key) => {
      const { firingFn, historyFn, ...snap } = await LOADERS[key]().catch((e): LoadedSnapshot => {
        // 저장된 값의 모양이 깨져 판정 자체가 실패해도 화면 전체가 멈추지 않게, 이 지표만 확인 불가로 둔다
        console.error(`[observatory/snapshots] ${key} 판정 실패:`, e);
        const label = findIndicator(key)?.indicator.name ?? key;
        return nothing([{ id: "load", label, status: null, missing: true, reason: null }]);
      });
      const isFired = snap.status === "caution" || snap.status === "warning";
      if (firingFn && (opts.firing === "all" || (opts.firing === "fired" && isFired))) {
        const on = new Set(snap.components?.filter((c) => c.reason !== null).map((c) => c.id));
        snap.frequent = firingFn()
          // 1층은 "지금 켜진 신호" 이야기라, 켜진 갈래의 비율만 남긴다
          .filter((f) => opts.firing === "all" || !f.components || f.components.some((id) => on.has(id)))
          .filter((f) => f.stats.pct !== null && f.stats.pct > FREQUENT_FIRING_PCT)
          .map((f) => ({ label: f.label, pct: f.stats.pct as number, components: f.components }));
      }
      if (historyFn && opts.since) {
        try {
          snap.since = {};
          for (const c of snap.components ?? []) {
            if (c.reason === null) continue;
            const track = historyFn().find((t) => t.component === c.id);
            // 다시 계산한 마지막 판정이 지금 판정과 다르면 날짜를 말하지 않는다
            const since = track && track.statusAt(track.labels.length - 1) === c.status ? findSince(track) : null;
            if (since) snap.since[c.id] = since;
            else console.error(`[observatory/snapshots] ${key}/${c.id} 시작 시점을 구하지 못함`);
          }
        } catch (e) {
          console.error(`[observatory/snapshots] ${key} 시작 시점 계산 실패:`, e);
        }
      }
      return [key, snap] as const;
    })
  );
  return Object.fromEntries(entries);
}

/** 갈래별 과거 판정 전체 (시험용 — 발동 비율과 같은 판정을 내는지 대조한다) */
export async function loadHistory(key: ObservatoryIndicatorKey): Promise<HistoryTrack[]> {
  return (await LOADERS[key]()).historyFn?.() ?? [];
}

/** 갈래별 발동 비율 (시험용) */
export async function loadFiring(key: ObservatoryIndicatorKey) {
  return (await LOADERS[key]()).firingFn?.() ?? [];
}
