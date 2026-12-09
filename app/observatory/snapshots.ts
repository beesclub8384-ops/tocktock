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
  type ObservatoryStatus,
} from "@/lib/observatory-constants";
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
}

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
const LOADERS: Record<ObservatoryIndicatorKey, () => Promise<IndicatorSnapshot>> = {
  rrp: async () => {
    const v = evaluateRrp(await orLog("rrp", loadRrp(), []));
    return v.latest
      ? {
          status: v.status,
          value: formatCardBillions(v.latest.balanceBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_RRP, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  reserves: async () => {
    const v = evaluateReserves(await orLog("reserves", loadReserves(), []));
    return v.latest
      ? {
          status: v.status,
          value: formatCardBillions(v.latest.balanceBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_RESERVES, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  "sofr-iorb": async () => {
    const v = evaluateSofrIorb(await orLog("sofr-iorb", loadSofrIorb(), []));
    return v.latest
      ? {
          status: v.status,
          value: formatCardBp(v.latest.spreadBp),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_SOFR, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  srf: async () => {
    const v = evaluateSrf(await orLog("srf", loadSrf(), []));
    return v.latest
      ? {
          status: v.status,
          value: formatCardBillions(v.latest.usageBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_SRF, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  "discount-window": async () => {
    const v = evaluateDiscountWindow(
      await orLog("discount-window", loadDiscountWindow(), [])
    );
    return v.latest
      ? {
          status: v.status,
          value: formatCardBillions(v.latest.balanceBillions),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_DW, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // ⚠ 분기 지표라 asOf 가 날짜가 아니라 분기 말일이다. 카드에는 "2026.06.30
  //   기준" 대신 분기를 보여주는 편이 정확해서 note 에 분기를 넣는다.
  "unrealized-losses": async () => {
    const store = await orLog("unrealized-losses", loadUnrealizedLosses(), {
      series: [],
      meta: null,
    });
    const v = evaluateUnrealizedLosses(store.series);
    return v.latest
      ? {
          status: v.status,
          value: formatCardPercent(v.latest.ratioPct, v.latest.quarter),
          asOf: v.latest.quarterEnd,
          raw: v.latest.ratioPct,
          stale: staleParts([checkStale(FRESH_FDIC, v.latest.quarter)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // 분기 지표. 레벨이 아니라 전분기 대비 증가율로 판정하므로 카드에도
  // 잔액과 증가율을 함께 보여준다 (잔액만 보면 왜 주의인지 알 수 없다).
  "fhlb": async () => {
    const v = evaluateFhlb(await orLog("fhlb", loadFhlb(), []));
    return v.latest
      ? {
          status: v.status,
          value: formatCardQoq(v.latest.advancesBillions, v.latest.qoqChangePct),
          asOf: null,
          raw: v.latest.qoqChangePct,
          stale: staleParts([checkStale(FRESH_Z1, v.latest.quarter)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // 주간·분기 두 파트를 합쳐 더 나쁜 쪽으로 판정한다. 카드에는 둘 다 보인다.
  "deposit-flight": async () => {
    const [weekly, quarterly] = await Promise.all([
      orLog("deposit-flight(주간)", loadDepositFlightWeekly(), []),
      orLog("deposit-flight(분기)", loadDepositFlightQuarterly(), []),
    ]);
    const v = evaluateDepositFlight(weekly, quarterly);
    if (!v.latestWeekly && !v.latestQuarterly) return EMPTY_SNAPSHOT;
    return {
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
    };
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
    if (!v.latestDelinquency && !v.latestConcentration) return EMPTY_SNAPSHOT;
    return {
      status: v.status,
      value: formatCardCre(
        v.latestDelinquency?.investorNoncurrentPct ?? null,
        v.regionalConcentrationPct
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
    };
  },
  // 주간 지표. 판정이 백분위라 값이 있어도 status 가 null(판정 보류)일 수 있다.
  // raw 는 최근 3년 백분위 — 요약 문장이 그 숫자를 쓴다.
  "basis-trade": async () => {
    const v = evaluateBasisTrade(
      withChanges(await orLog("basis-trade", loadBasisTrade(), []))
    );
    return v.latest
      ? {
          status: v.status,
          value: formatCardBasisTrade(v.latest.notionalBillions, v.latest.netShortPctOfOi),
          asOf: v.latest.date,
          raw: v.percentile3y,
          stale: staleParts([checkStale(FRESH_CFTC, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // 주간 지표. 판정은 재분류 보정 전년 대비 증가율의 분포 백분위라 값이 있어도 보류일 수 있다.
  // raw 는 보정 증가율 — 요약 문장이 그 숫자를 쓴다 (판정과 같은 값이어야 한다).
  "nbfi-loans": async () => {
    const v = evaluateNbfiLoans(
      withNbfiChanges(await orLog("nbfi-loans", loadNbfiLoans(), []))
    );
    return v.latest
      ? {
          status: v.status,
          value: formatCardNbfiLoans(v.latest.loansBillions, v.latest.adjustedYoyPct),
          asOf: v.latest.date,
          raw: v.latest.adjustedYoyPct,
          stale: staleParts([checkStale(FRESH_H8, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // 관측소 4. 입찰 두 지표는 같은 원자료(Redis 키 하나)를 읽는다.
  // 상태는 최근 28일 입찰 중 최악이고, 카드 값은 가장 최근 입찰이다.
  "auction-bid-to-cover": async () => {
    const v = evaluateAuction(withAuctionSurprises(await orLog("auctions", loadAuctions(), [])), "btc");
    return v.latest
      ? {
          status: v.status,
          value: formatCardAuction(
            `${v.latest.bidToCover.toFixed(2)}배`,
            v.latest.termYears,
            v.latest.btcSurprise,
            ""
          ),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_AUCTIONS, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  "auction-dealer-share": async () => {
    const v = evaluateAuction(withAuctionSurprises(await orLog("auctions", loadAuctions(), [])), "pd");
    return v.latest
      ? {
          status: v.status,
          value: formatCardAuction(
            v.latest.dealerSharePct === null ? "—" : `${v.latest.dealerSharePct.toFixed(1)}%`,
            v.latest.termYears,
            v.latest.pdSurprise,
            "%p"
          ),
          asOf: v.latest.date,
          stale: staleParts([checkStale(FRESH_AUCTIONS, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // raw 는 최근 10년 창 안의 순위 — 요약 문장이 쓴다
  "rate-volatility": async () => {
    const v = evaluateRateVol(withRateVol(await orLog("rate-volatility", loadYields(), [])));
    return v.latest && v.latest.rv20Bp !== null
      ? {
          status: v.status,
          value: {
            main: `${v.latest.rv20Bp.toFixed(1)}bp`,
            note: v.percentile === null ? undefined : `최근 10년 중 ${Math.floor(v.percentile)}번째 백분위`,
          },
          asOf: v.latest.date,
          raw: v.percentile,
          stale: staleParts([checkStale(FRESH_H15, v.latest.date)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // 분기 설문. raw 는 순강화 비율(요약 문장이 쓴다)
  "scoos-hedge-fund": async () => {
    const v = evaluateScoos(await orLog("scoos-hedge-fund", loadScoos(), []));
    if (v.latestLabel === null || v.latestValue === null) return EMPTY_SNAPSHOT;
    const month = ["3", "6", "9", "12"][Number(v.latestLabel.slice(5)) - 1];
    return {
      status: v.status,
      value: {
        main: `${v.latestValue > 0 ? "+" : ""}${v.latestValue.toFixed(1)}%p`,
        note: `${v.latestLabel.slice(0, 4)}년 ${month}월 조사 · 순강화 비율`,
      },
      asOf: null,
      raw: v.latestValue,
      stale: staleParts([checkStale(FRESH_SCOOS, v.latestLabel)]),
    };
  },
  // 주간. raw 는 4주 변화(십억 달러)
  "dealer-treasury-positions": async () => {
    const rows = withDealerChanges(await orLog("dealer-treasury-positions", loadDealers(), []));
    const latest = rows[rows.length - 1];
    if (!latest) return EMPTY_SNAPSHOT;
    const v = evaluateDealer(rows);
    const ch = latest.change4wBillions;
    return {
      status: v.status,
      value: {
        main: formatCardBillions(latest.netBillions).main,
        note: ch === null ? "4주 변화 계산 불가" : `4주 변화 ${ch >= 0 ? "+" : ""}${ch.toFixed(1)}십억 달러`,
      },
      asOf: latest.date,
      raw: ch,
      stale: staleParts([checkStale(FRESH_DEALERS, latest.date)]),
    };
  },
  // 월간. asOf 는 날짜가 아니라 월이라 note 에 넣는다. raw 는 12개월 증가율
  "foreign-holdings": async () => {
    const v = evaluateTic(withTicChanges(await orLog("foreign-holdings", loadTic(), [])));
    return v.latest
      ? {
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
        }
      : EMPTY_SNAPSHOT;
  },
  // 관측소 5. 월간·분기라 asOf 대신 note 에 시점을 넣는다. raw 는 값(요약 문장이 쓴다)
  "gz-spread": async () => {
    const v = evaluateGz(await orLog("gz-spread", loadGz(), []));
    if (v.latestLabel === null || v.latestValue === null) return EMPTY_SNAPSHOT;
    const [y, m] = v.latestLabel.split("-");
    return {
      status: v.status,
      value: {
        main: `${v.latestValue.toFixed(2)}%p`,
        note: `${y}년 ${Number(m)}월 · 1973년 이후 ${v.percentile === null ? "—" : Math.floor(v.percentile)}번째 백분위`,
      },
      asOf: null,
      raw: v.latestValue,
      stale: staleParts([checkStale(FRESH_GZ, v.latestLabel)]),
    };
  },
  // 분기. asOf 는 날짜가 아니라 분기라 note 에 넣는다
  "business-chargeoffs": async () => {
    const v = evaluateChargeOff(await orLog("business-chargeoffs", loadChargeOffs(), []));
    return v.latestLabel !== null && v.latestValue !== null
      ? {
          status: v.status,
          value: {
            main: `${v.latestValue.toFixed(2)}%`,
            note: `${v.latestLabel.replace("Q", "년 ")}분기 · 1985년 이후 ${v.percentile === null ? "—" : Math.floor(v.percentile)}번째 백분위`,
          },
          asOf: null,
          raw: v.latestValue,
          stale: staleParts([checkStale(FRESH_CHARGEOFFS, v.latestLabel)]),
        }
      : EMPTY_SNAPSHOT;
  },
  // 관측소 6. 분기라 note 에 시점을 넣는다. raw 는 전년 같은 분기 대비 증가율
  "ai-capex": async () => {
    const rows = withCapexChanges(await orLog("ai-capex", loadCapex(), []));
    const latest = rows[rows.length - 1];
    if (!latest) return EMPTY_SNAPSHOT;
    const v = evaluateCapex(rows);
    return {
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
    };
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
  keys: ObservatoryIndicatorKey[] = allIndicatorKeys()
): Promise<Partial<Record<ObservatoryIndicatorKey, IndicatorSnapshot>>> {
  const entries = await Promise.all(
    keys.map(async (key) => [key, await LOADERS[key]()] as const)
  );
  return Object.fromEntries(entries);
}
