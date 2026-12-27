/**
 * 판정 이유 — "무엇이, 어떤 값으로, 어떤 기준을, 언제 넘었는가" (업그레이드 1단계, 결정 로그 26장)
 *
 * 왜 따로 두나: 판정 함수(lib/observatory-constants.ts)는 어느 갈래가 신호를 켰는지 알고 있는데, 카드에는
 * 최종 색만 넘어가고 이유가 버려졌다. 그래서 요약 문장이 이유를 짐작해 틀린 말을 했다
 * (예: 무보험 예금 비중 때문에 켜진 주의를 "예금은 빠지는 중" 으로 적음).
 *
 * ⚠ 이 파일은 판정하지 않는다. 판정 함수의 **결과 객체**와 기준 상수를 읽어 문장으로 옮기기만 한다.
 *   기준값을 여기에 숫자로 적지 않는다 — 상수를 고치면 문장도 같이 바뀌어야 한다.
 * ⚠ 갈래(component)의 자료가 없으면 status 를 null, missing 을 true 로 둔다. 판정 함수는 그 경우 "정상" 을
 *   돌려주지만, 못 본 것을 정상이라고 말하지 않기 위해 **부르는 쪽에서** 막는다(guardStatus).
 * ⚠ 서버·클라이언트 어느 쪽에서도 쓸 수 있는 순수 함수만 둔다(Redis 접근 없음).
 */
import {
  AUCTION_WINDOW_DAYS,
  BT_CONC_PCTILE,
  CRE_ALERT_CONCENTRATION_PCT,
  CRE_ALERT_DELINQ_PCT,
  CRE_ALERT_DELINQ_YOY_PP,
  CRE_WARN_CONCENTRATION_PCT,
  CRE_WARN_DELINQ_PCT,
  CRE_WARN_DELINQ_YOY_PP,
  DF_ALERT_UNINSURED_PCT,
  DF_ALERT_WEEKLY_PP,
  DF_WARN_UNINSURED_PCT,
  DF_WARN_WEEKLY_PP,
  DW_ALERT_BILLIONS,
  DW_CAUTION_BILLIONS,
  DW_SURGE_MULTIPLE,
  FHLB_ALERT_QOQ_PCT,
  FHLB_WARN_QOQ_PCT,
  MONTH_END_EXCLUDE_DAYS,
  POSITIVE_DAYS_THRESHOLD,
  POSITIVE_DAYS_WINDOW,
  RESERVES_ALERT_BILLIONS,
  RESERVES_NORMAL_BILLIONS,
  RRP_ALERT_BILLIONS,
  RRP_NORMAL_BILLIONS,
  SPIKE_THRESHOLD_BP,
  SRF_ALERT_DAYS,
  SRF_LOOKBACK_DAYS,
  SRF_MIN_USAGE_BILLIONS,
  SRF_WARN_DAYS,
  UL_ALERT_PCT,
  UL_CAUTION_PCT,
  type AuctionMetric,
  type AuctionVerdict,
  type BasisTradeVerdict,
  type CreVerdict,
  type DepositFlightVerdict,
  type DiscountWindowVerdict,
  type FhlbVerdict,
  type LevelVerdict,
  type NbfiLoansVerdict,
  type ObservatoryStatus,
  type RateVolVerdict,
  type ReservesVerdict,
  type RrpVerdict,
  type SofrIorbVerdict,
  type SrfVerdict,
  type TicVerdict,
  type UnrealizedLossVerdict,
} from "@/lib/observatory-constants";

/** 판정을 이루는 갈래 하나. 갈래가 하나뿐인 지표는 배열 길이가 1이다 */
export interface ReasonComponent {
  /** 기록(observatory:status-log)에 쓰는 식별자. 바꾸면 과거 기록과 이어지지 않는다 */
  id: string;
  /** 화면에 쓰는 갈래 이름 */
  label: string;
  /** 이 갈래만의 판정. 자료가 없거나 판정 보류면 null */
  status: ObservatoryStatus | null;
  /** 자료가 없어 확인하지 못했는지 (판정 보류와 구분한다) */
  missing: boolean;
  /** 주의·경보일 때 그 이유 한 문장. 아니면 null */
  reason: string | null;
}

/* ── 표기 ───────────────────────────────────────────────────── */

const trim = (v: number, digits: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });

/**
 * 십억 달러 → 억·조 달러. 기준을 살짝 넘은 값이 기준과 같아 보이지 않게 자릿수를 남긴다
 * (1.002십억 → "10.02억 달러", 기준 1.0십억 → "10억 달러").
 */
export function eokDollars(billions: number, extraDigits = 0): string {
  const eok = billions * 10;
  if (eok === 0) return "0달러";
  if (eok < 0) return `−${eokDollars(-billions, extraDigits)}`;
  const abs = eok;
  if (abs >= 10_000) return `${trim(eok / 10_000, 3 + extraDigits)}조 달러`;
  if (abs < 1) return `${trim(eok * 10_000, extraDigits)}만 달러`;
  return `${trim(eok, (abs >= 1000 ? 0 : abs >= 100 ? 1 : 2) + extraDigits)}억 달러`;
}

type Fmt = (x: number, extraDigits: number) => string;
const eok: Fmt = (x, d) => eokDollars(x, d);
const num =
  (digits: number, unit = ""): Fmt =>
  (x, d) =>
    `${trim(x, digits + d)}${unit}`;
const sgn =
  (digits: number, unit = ""): Fmt =>
  (x, d) =>
    `${signed(x, digits + d)}${unit}`;

/**
 * 값과 기준을 나란히 쓸 때의 표기. 서로 다른 수인데 반올림하면 같아 보이면 자릿수를 늘린다
 * (299.98억이 "300억 달러로, 300억 달러보다 적습니다" 가 되지 않게).
 */
export function versus(v: number, cut: number, f: Fmt): [string, string] {
  for (let d = 0; d < 8; d++) {
    const a = f(v, d);
    const b = f(cut, d);
    if (a !== b || v === cut) return [a, b];
  }
  return [f(v, 8), f(cut, 8)];
}

/** 요약 문장용 — 여러 기준 가운데 반올림으로 겹쳐 보이는 것이 있으면 자릿수를 늘린 값 */
export function percentNear(v: number, cuts: number[], digits = 1): string {
  for (let d = digits; d < digits + 8; d++) {
    const t = v.toFixed(d);
    if (!cuts.some((c) => c !== v && c.toFixed(d) === t)) return `${t}%`;
  }
  return `${v}%`;
}

/** 2026-12-18 → 2026년 12월 18일, 2026-11 → 2026년 11월, 2026Q3 → 2026년 3분기 */
export function whenText(label: string): string {
  const q = /^(\d{4})Q([1-4])$/.exec(label);
  if (q) return `${q[1]}년 ${q[2]}분기`;
  const d = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(label);
  if (!d) return label;
  return `${d[1]}년 ${Number(d[2])}월${d[3] ? ` ${Number(d[3])}일` : ""}`;
}

const signed = (v: number, digits: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${trim(Math.abs(v), digits)}`;
const LEVEL: Record<"caution" | "warning", string> = { caution: "주의", warning: "경보" };
const fired = (s: ObservatoryStatus | null): s is "caution" | "warning" => s === "caution" || s === "warning";
const pick = <T,>(s: "caution" | "warning", caution: T, warning: T): T => (s === "warning" ? warning : caution);

function one(
  id: string,
  label: string,
  has: boolean,
  status: ObservatoryStatus | null,
  reason: (s: "caution" | "warning") => string
): ReasonComponent {
  const s = has ? status : null;
  return { id, label, status: s, missing: !has, reason: fired(s) ? reason(s) : null };
}

/* ── 관측소 1 ───────────────────────────────────────────────── */

export function rrpReasons(v: RrpVerdict): ReasonComponent[] {
  return [
    one("balance", "역레포 잔액", typeof v.latest?.balanceBillions === "number", v.status, (s) => {
      const [a, b] = versus(v.latest!.balanceBillions, pick(s, RRP_NORMAL_BILLIONS, RRP_ALERT_BILLIONS), eok);
      return `${whenText(v.latest!.date)} 잔액이 ${a}로, ${pick(s, `주의 기준인 ${b} 이하입니다.`, `경보 기준인 ${b}보다 적습니다.`)}`;
    }),
  ];
}

export function reservesReasons(v: ReservesVerdict): ReasonComponent[] {
  return [
    one("balance", "지급준비금 총량", typeof v.latest?.balanceBillions === "number", v.status, (s) => {
      const [a, b] = versus(v.latest!.balanceBillions, pick(s, RESERVES_NORMAL_BILLIONS, RESERVES_ALERT_BILLIONS), eok);
      return `${whenText(v.latest!.date)} 총량이 ${a}로, ${pick(s, `주의 기준인 ${b} 이하입니다.`, `경보 기준인 ${b}보다 적습니다.`)}`;
    }),
  ];
}

export function sofrIorbReasons(v: SofrIorbVerdict): ReasonComponent[] {
  return [
    one("spread", "SOFR−IORB 스프레드", typeof v.latest?.spreadBp === "number", v.status, (s) => {
      if (s === "warning") {
        const days = v.window.filter((p) => v.spikeDates.includes(p.date));
        const list = days.map((p) => `${whenText(p.date)} ${signed(p.spreadBp, 1)}bp`).join(", ");
        return `최근 ${POSITIVE_DAYS_WINDOW}영업일 안에 급등 기준인 ${SPIKE_THRESHOLD_BP}bp 이상으로 벌어진 날이 있었습니다(${list}). 매월 마지막 평일 ${MONTH_END_EXCLUDE_DAYS}일은 빼고 셉니다.`;
      }
      return `최근 ${POSITIVE_DAYS_WINDOW}영업일 중 ${v.positiveDays}일 동안 SOFR이 IORB보다 높았습니다. ${POSITIVE_DAYS_THRESHOLD}일 이상이면 주의입니다.`;
    }),
  ];
}

export function srfReasons(v: SrfVerdict): ReasonComponent[] {
  return [
    one("usage", "SRF 사용량", typeof v.latest?.usageBillions === "number", v.status, () => {
      const used = v.window.filter((p) => p.usageBillions >= SRF_MIN_USAGE_BILLIONS);
      const list = used.map((p) => `${whenText(p.date)} ${eokDollars(p.usageBillions)}`).join(", ");
      return (
        `최근 ${SRF_LOOKBACK_DAYS}영업일 중 ${v.usedDays}일에 기준인 ${eokDollars(SRF_MIN_USAGE_BILLIONS)} 이상이 쓰였습니다(${list}). ` +
        `${SRF_WARN_DAYS}일 이상이면 주의, ${SRF_ALERT_DAYS}일 이상이면 경보입니다. 가장 최근 값은 ${eokDollars(v.latest!.usageBillions)}입니다.`
      );
    }),
  ];
}

export function discountWindowReasons(v: DiscountWindowVerdict): ReasonComponent[] {
  return [
    one("balance", "재할인 창구 잔액", typeof v.latest?.balanceBillions === "number", v.status, (s) => {
      const [a, b] = versus(v.latest!.balanceBillions, pick(s, DW_CAUTION_BILLIONS, DW_ALERT_BILLIONS), eok);
      const at = `${whenText(v.latest!.date)} 잔액이 ${a}`;
      if (s === "warning") return `${at}로, 경보 기준인 ${b}를 넘었습니다.`;
      const parts: string[] = [];
      if (v.latest!.balanceBillions >= DW_CAUTION_BILLIONS)
        parts.push(`주의 기준인 ${b} 이상입니다`);
      if (v.surged)
        parts.push(
          `한 주 전 ${eokDollars(v.previous!.balanceBillions)}의 ${trim(v.weekOverWeekMultiple!, 2)}배로 늘어 급증 기준(${DW_SURGE_MULTIPLE}배)을 채웠습니다`
        );
      return `${at}입니다. ${parts.join(". ")}.`;
    }),
  ];
}

/* ── 관측소 2 ───────────────────────────────────────────────── */

export function unrealizedLossReasons(v: UnrealizedLossVerdict): ReasonComponent[] {
  return [
    one("ratio", "채권 미실현손실 비율", typeof v.latest?.ratioPct === "number", v.status, (s) => {
      const [a, b] = versus(v.latest!.ratioPct, pick(s, UL_CAUTION_PCT, UL_ALERT_PCT), num(2, "%"));
      return `${whenText(v.latest!.quarter)} 미실현손실이 자기자본의 ${a}로, ${pick(s, `주의 기준인 ${b} 이상입니다.`, `경보 기준인 ${b}를 넘었습니다.`)}`;
    }),
  ];
}

export function fhlbReasons(v: FhlbVerdict): ReasonComponent[] {
  const qoq = v.latest?.qoqChangePct;
  return [
    one("growth", "FHLB 차입 증가율", typeof qoq === "number", v.status, (s) => {
      const [a, b] = versus(qoq!, pick(s, FHLB_WARN_QOQ_PCT, FHLB_ALERT_QOQ_PCT), num(2, "%"));
      return `${whenText(v.latest!.quarter)} 차입이 한 분기 전보다 ${a} 늘어, ${LEVEL[s]} 기준인 ${b} 이상입니다.`;
    }),
  ];
}

export function depositFlightReasons(v: DepositFlightVerdict): ReasonComponent[] {
  const w = v.latestWeekly?.weeklyChangePp;
  return [
    one("weekly", "소형 은행에서 대형 은행으로의 이동(주간)", typeof w === "number", v.weeklyStatus, (s) => {
      const [a, b] = versus(Math.abs(w!), Math.abs(pick(s, DF_WARN_WEEKLY_PP, DF_ALERT_WEEKLY_PP)), num(2, "%p"));
      return `${whenText(v.latestWeekly!.date)}까지 한 주 동안 소형 은행의 예금 몫이 ${a} 줄어, ${LEVEL[s]} 기준인 ${b} 이상입니다.`;
    }),
    one("uninsured", "무보험 예금 비중(분기)", typeof v.latestQuarterly?.uninsuredSharePct === "number", v.quarterlyStatus, (s) => {
      const [a, b] = versus(v.latestQuarterly!.uninsuredSharePct, pick(s, DF_WARN_UNINSURED_PCT, DF_ALERT_UNINSURED_PCT), num(2, "%"));
      return `${whenText(v.latestQuarterly!.quarter)} 무보험 예금 비중이 ${a}로, ${LEVEL[s]} 기준인 ${b} 이상입니다. 예금이 빠져나갔다는 뜻이 아니라, 불안할 때 빨리 움직일 수 있는 예금이 많다는 뜻입니다.`;
    }),
  ];
}

export function creReasons(v: CreVerdict): ReasonComponent[] {
  const d = v.latestDelinquency;
  const yoy = d?.yoyChangePp;
  const conc = v.regionalConcentrationPct;
  return [
    one("delinquency", "임대용 부실채권 비율", typeof d?.investorNoncurrentPct === "number", v.delinquencyStatus, (s) => {
      const [a, b] = versus(d!.investorNoncurrentPct, pick(s, CRE_WARN_DELINQ_PCT, CRE_ALERT_DELINQ_PCT), num(2, "%"));
      return `${whenText(d!.quarter)} 임대용 상업부동산 부실채권 비율이 ${a}로, ${LEVEL[s]} 기준인 ${b} 이상입니다.`;
    }),
    one("momentum", "부실채권 비율의 1년 변화", typeof yoy === "number", v.momentumStatus, (s) => {
      const [a, b] = versus(yoy!, pick(s, CRE_WARN_DELINQ_YOY_PP, CRE_ALERT_DELINQ_YOY_PP), num(2, "%p"));
      return `${whenText(d!.quarter)} 부실채권 비율이 1년 전보다 ${a} 올라, ${LEVEL[s]} 기준인 ${b} 이상입니다.`;
    }),
    one("concentration", "지역은행의 상업부동산 대출 쏠림", typeof conc === "number", v.concentrationStatus, (s) => {
      const [a, b] = versus(conc!, pick(s, CRE_WARN_CONCENTRATION_PCT, CRE_ALERT_CONCENTRATION_PCT), num(2, "%"));
      return `${whenText(v.latestConcentration!.quarter)} 지역은행(자산 10억~100억 달러)의 총자산 중 상업부동산 대출이 ${a}로, ${LEVEL[s]} 기준인 ${b} 이상입니다. 부실이 터졌다는 뜻이 아니라, 값이 떨어지면 크게 다칠 수 있다는 뜻입니다.`;
    }),
  ];
}

/* ── 관측소 3~6 (분포 기준 — 기준값도 판정 결과에서 받는다) ─────── */

export function basisTradeReasons(v: BasisTradeVerdict): ReasonComponent[] {
  return [
    one("liquidation", "국채 베이시스 청산 신호", v.latest !== null, v.status, (s) => {
      const r = v.latest!;
      const liq = v.liquidationStatus as "caution" | "warning";
      const c4 = pick(liq, v.cutoffs.caution4w, v.cutoffs.alert4w);
      const c8 = pick(liq, v.cutoffs.caution8w, v.cutoffs.alert8w);
      const hits = ([[4, r.change4wBillions, c4], [8, r.change8wBillions, c8]] as const).flatMap(([weeks, ch, cut]) => {
        if (ch === null || cut === null || ch > cut) return [];
        const [a, b] = versus(ch, cut, eok);
        return [`${weeks}주 변화 ${a}(${LEVEL[liq]} 기준 ${b} 이하)`];
      });
      const up =
        s === "warning" && liq === "caution"
          ? ` 쌓인 규모가 최근 3년 상위 ${100 - BT_CONC_PCTILE}% 안이라 주의에서 경보로 한 단계 올렸습니다.`
          : "";
      return `${whenText(r.date)} 기준 쌓인 포지션이 평소보다 크게 줄었습니다: ${hits.join(", ")}.${up}`;
    }),
  ];
}

export function nbfiReasons(v: NbfiLoansVerdict): ReasonComponent[] {
  return [
    one("growth", "비예금 금융기관 대출 증가율", typeof v.latest?.adjustedYoyPct === "number", v.status, (s) => {
      const [a, b] = versus(v.latest!.adjustedYoyPct!, pick(s, v.cautionCutoffPct, v.alertCutoffPct)!, num(2, "%"));
      return `${whenText(v.latest!.date)} 대출이 1년 전보다 ${a} 늘어(재분류 보정), ${LEVEL[s]} 기준인 ${b} 이상입니다. 기준은 그때까지의 증가율 분포로 정합니다.`;
    }),
  ];
}

/**
 * 28일 창 안에서 **실제로 신호를 켠** 입찰을 이유로 쓴다 (가장 최근 입찰이 아닐 수 있다).
 * 창 안에 값이 비어 있는 입찰(딜러 비중은 원자료에 없을 수 있다)이 있으면 확인하지 못한 자료로 표시한다.
 */
export function auctionReasons(v: AuctionVerdict, m: AuctionMetric): ReasonComponent[] {
  const label = m === "btc" ? "입찰 응찰 배율" : "프라이머리 딜러 인수 비중";
  const holes = v.window.filter(({ row }) => typeof (m === "btc" ? row.bidToCover : row.dealerSharePct) !== "number");
  const hole = { id: "holes", label: `값이 비어 있는 최근 입찰의 ${label}`, status: null, missing: true, reason: null };
  if (holes.length > 0 && !fired(v.status)) return [{ ...hole, id: "window" }];
  return [
    one("window", label, v.latest !== null, v.status, (s) => {
      const text = v.window
        .filter((w) => w.grade.status === s)
        .map(({ row, grade }) => {
          const cut = pick(s, grade.cautionCut, grade.alertCut)!;
          const head = `${whenText(row.date)} ${row.termYears}년물`;
          if (m === "btc") {
            const [a, b] = versus(row.btcSurprise!, cut, sgn(3));
            return `${head} ${trim(row.bidToCover, 2)}배(평소보다 ${a}, 기준 ${b} 이하)`;
          }
          const [a, b] = versus(row.pdSurprise!, cut, sgn(2, "%p"));
          return `${head} ${trim(row.dealerSharePct!, 2)}%(평소보다 ${a}, 기준 ${b} 이상)`;
        })
        .join(", ");
      return `최근 ${AUCTION_WINDOW_DAYS}일 입찰 가운데 ${LEVEL[s]} 기준에 든 것이 있습니다: ${text}.`;
    }),
    ...(holes.length > 0 ? [hole] : []),
  ];
}

export function rateVolReasons(v: RateVolVerdict): ReasonComponent[] {
  return [
    one("vol", "10년물 금리 변동성", v.latest !== null && v.latest.rv20Bp !== null, v.status, (s) => {
      const [a, b] = versus(v.latest!.rv20Bp!, pick(s, v.cautionCutBp, v.alertCutBp)!, num(2, "bp"));
      return `${whenText(v.latest!.date)} 기준 최근 20영업일 변동성이 하루 ${a}로, ${LEVEL[s]} 기준인 ${b} 이상입니다. 기준은 최근 10년 분포로 정합니다.`;
    }),
  ];
}

export function ticReasons(v: TicVerdict): ReasonComponent[] {
  return [
    one("growth", "해외 보유 국채 증가율", typeof v.latest?.yoyPct === "number", v.status, (s) => {
      const [a, b] = versus(v.latest!.yoyPct!, pick(s, v.cautionCutPct, v.alertCutPct)!, sgn(2, "%"));
      return `${whenText(v.latest!.month)} 말 보유액의 1년 변화가 ${a}로, ${LEVEL[s]} 기준인 ${b} 이하입니다. 판 것이 아니라 국채 가격이 떨어져도 줄 수 있습니다.`;
    }),
  ];
}

/** 상위 백분위와 비교하는 지표들이 함께 쓴다 */
export function levelReasons(
  v: LevelVerdict,
  o: {
    id: string;
    label: string;
    what: string;
    value: Fmt;
    note?: string;
    /** 최신 시점은 있는데 값을 못 구한 것을 결측으로 볼지. 정의가 바뀐 구간이라 일부러 안 구한 지표는 false */
    emptyIsMissing?: boolean;
  }
): ReasonComponent[] {
  const has = v.latestLabel !== null && (v.latestValue !== null || o.emptyIsMissing === false);
  return [
    one(o.id, o.label, has, v.status, (s) => {
      const [a, b] = versus(v.latestValue!, pick(s, v.cautionCut, v.alertCut)!, o.value);
      return `${whenText(v.latestLabel!)} ${o.what} ${a}로, ${LEVEL[s]} 기준인 ${b} 이상입니다. 기준은 그때까지의 값 분포로 정합니다.${o.note ? ` ${o.note}` : ""}`;
    }),
  ];
}

export const fmtPct = num(2, "%");
export const fmtPp = num(2, "%p");
export const fmtEok = eok;

/* ── 결측 막기 ──────────────────────────────────────────────── */

/**
 * 화면에 쓸 상태.
 *  - 확인하지 못한 갈래가 있는데 나머지가 정상이면 "정상" 이라고 하지 않는다 → null(일부 확인 불가).
 *  - 나머지 갈래만으로 이미 주의·경보면 그대로 둔다(적어도 그만큼은 나쁘다).
 *  - 모든 갈래를 확인하지 못했으면 무엇이 나왔든 null 이다(빈 값을 0 으로 읽어 경보가 켜지는 일을 막는다).
 *  - 모든 갈래가 있으면 판정 함수의 결과를 **그대로** 돌려준다.
 */
export function guardStatus(
  status: ObservatoryStatus | null,
  components: ReasonComponent[]
): ObservatoryStatus | null {
  if (!components.some((c) => c.missing)) return status;
  if (components.every((c) => c.missing)) return null;
  return fired(status) ? status : null;
}

/** 확인하지 못한 갈래 이름들 */
export function missingLabels(components: ReasonComponent[]): string[] {
  return components.filter((c) => c.missing).map((c) => c.label);
}

export interface FiredReason {
  /** 갈래 id */
  id: string;
  level: "caution" | "warning";
  text: string;
}

/** 켜진 갈래의 이유들 — 가장 나쁜 갈래를 앞에 둔다. 정상이면 빈 배열 */
export function firedReasons(components: ReasonComponent[]): FiredReason[] {
  const rank = { warning: 0, caution: 1 } as const;
  return components
    .filter((c): c is ReasonComponent & { reason: string; status: "caution" | "warning" } => c.reason !== null && fired(c.status))
    .sort((a, b) => rank[a.status] - rank[b.status])
    .map((c) => ({ id: c.id, level: c.status, text: c.reason }));
}
