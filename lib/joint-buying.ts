/**
 * 외국인·투신·사모 동시 매수 — 서버와 화면이 함께 쓰는 타입과 표기 함수 (순수 함수만).
 * 금액은 모두 백만원으로 주고받고, 화면에 적을 때만 억원으로 바꾼다.
 */
export const JOINT_PERIODS = [1, 5, 20] as const;
export type JointPeriod = (typeof JOINT_PERIODS)[number];

export interface JointRow {
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ" | null;
  /** 시가총액 (원) */
  cap: number | null;
  /** 기간 합계 순매수 (백만원) */
  foreign: number;
  trust: number;
  priv: number;
  total: number;
  /** 셋 합계 ÷ 시가총액 (%) */
  capPct: number | null;
  /** 기간 첫날의 바로 앞 거래일 종가 대비 (%). 기간 중 상장했으면 null */
  changePct: number | null;
  /** 하루 단위로 셋이 모두 순매수였던 날 수 */
  joint: number;
  /** 기간 중 자료가 있는 날 수 (기간 중 상장했으면 기간보다 적다) */
  days: number;
  /** 날짜 칸, 오래된 → 최신. 1 함께 삼, 0 아님, - 자료 없음 */
  mask: string;
  /** 마지막 날부터 거꾸로 이어진 함께 산 날 수 (최근 130일 안에서) */
  streak: number;
}

export interface JointResult {
  period: JointPeriod;
  /** 계산에 쓴 거래일, 오래된 → 최신 */
  dates: string[];
  /** 마지막 날 자료가 있는 종목 수 */
  universe: number;
  /** 자료가 덜 들어와 뺀 날 */
  partial: { date: string; n: number }[];
  rows: JointRow[];
  /** 이름·시가총액을 받은 때. null 이면 못 받음 */
  capAt: string | null;
  /** 마지막으로 제대로 끝난 수집 */
  collectedAt: string | null;
  stale: boolean;
}

export type JointSort = "joint" | "cap" | "total" | "streak" | "change";
export type JointMarket = "all" | "KOSPI" | "KOSDAQ";

export interface JointView {
  /** 함께 산 날 하한. 0 = 기간 합계만 양수여도 포함 */
  minJoint: number;
  /** 셋 각각의 기간 합계 하한 (억원) */
  minEok: number;
  market: JointMarket;
  sort: JointSort;
  query: string;
}

export const defaultMinJoint = (p: JointPeriod) => (p === 1 ? 1 : p === 5 ? 2 : 4);
export const defaultSort = (p: JointPeriod): JointSort => (p === 1 ? "cap" : "joint");
export const DEFAULT_MIN_EOK = 1;

export function parsePeriod(v: string | null | undefined): JointPeriod {
  const n = Number(v ?? "5");
  return (JOINT_PERIODS as readonly number[]).includes(n) ? (n as JointPeriod) : 5;
}

export function parseView(p: JointPeriod, get: (k: string) => string | null): JointView {
  const num = (k: string, all: readonly number[], or: number) => {
    const v = get(k);
    return v?.trim() && all.includes(Number(v)) ? Number(v) : or;
  };
  const sort = get("sort");
  const m = get("m");
  const sorts: JointSort[] = p === 1 ? ["cap", "total", "streak", "change"] : ["joint", "cap", "total", "streak", "change"];
  return {
    minJoint: p === 1 ? 1 : num("j", jointOptions(p).map((o) => o.v), defaultMinJoint(p)),
    minEok: num("a", EOK_OPTIONS.map((o) => o.v), DEFAULT_MIN_EOK),
    market: m === "KOSPI" || m === "KOSDAQ" ? m : "all",
    sort: sorts.includes(sort as JointSort) ? (sort as JointSort) : defaultSort(p),
    query: (get("q") ?? "").slice(0, 40),
  };
}

export function jointOptions(p: JointPeriod): { v: number; t: string }[] {
  if (p === 1) return [];
  const days = p === 5 ? [1, 2, 3, 5] : [1, 4, 8];
  return [
    { v: 0, t: "기간 합계만 양수여도 포함" },
    ...days.map((v) => ({ v, t: v === p ? "매일 함께" : `함께 산 날 ${v}일 이상` })),
  ];
}

export const EOK_OPTIONS = [
  { v: 0, t: "금액 제한 없음" },
  { v: 1, t: "셋 각각 1억원 이상" },
  { v: 3, t: "셋 각각 3억원 이상" },
  { v: 10, t: "셋 각각 10억원 이상" },
];

const plain = (v: string) => v.toLowerCase().replace(/[\s.\-·&]/g, "");

/** 기호만 적은 것은 검색으로 치지 않는다 */
export const isSearching = (v: JointView) => plain(v.query) !== "";

/** 검색 중에는 거르기를 무시하고 그 기간의 전체에서 찾는다 (조건에 걸려 안 보이는 일이 없게) */
export function selectRows(rows: JointRow[], v: JointView): JointRow[] {
  const q = plain(v.query);
  const list = q
    ? rows.filter((r) => plain(r.name).includes(q) || r.code.toLowerCase().includes(q))
    : rows.filter(
        (r) =>
          r.joint >= v.minJoint &&
          Math.min(r.foreign, r.trust, r.priv) >= v.minEok * 100 &&
          (v.market === "all" || r.market === v.market)
      );
  const desc = (a: number | null, b: number | null) => (b ?? -Infinity) - (a ?? -Infinity) || 0;
  const by: Record<JointSort, (a: JointRow, b: JointRow) => number> = {
    joint: (a, b) => b.joint - a.joint || desc(a.capPct, b.capPct),
    cap: (a, b) => desc(a.capPct, b.capPct),
    total: () => 0,
    streak: (a, b) => b.streak - a.streak || desc(a.capPct, b.capPct),
    change: (a, b) => desc(a.changePct, b.changePct),
  };
  return [...list].sort((a, b) => by[v.sort](a, b) || b.total - a.total || a.code.localeCompare(b.code));
}

/** 순매수 금액 (백만원 → 억원 글자). 이 화면의 합계는 늘 양수다 */
export function eokText(million: number): string {
  const v = million / 100;
  if (v < 0.1) return `${v.toFixed(2)}억`; // 가장 작은 값이 100만원 = 0.01억
  const s = v.toFixed(1);
  return Number(s) < 10 ? `${s}억` : `${Math.round(v).toLocaleString("ko-KR")}억`;
}

/** 부호를 붙인 억원 숫자 (펼친 표, 단위는 표 위에 적는다) */
export function signedEok(million: number): string {
  if (million === 0) return "0";
  const v = Math.abs(million) / 100;
  const one = v.toFixed(1);
  const s = v < 0.1 ? v.toFixed(2) : Number(one) < 10 ? one : Math.round(v).toLocaleString("ko-KR");
  return `${million > 0 ? "+" : "−"}${s}`;
}

export function pctText(v: number | null): string {
  if (v == null) return "–";
  const s = Math.abs(v).toFixed(1);
  return s === "0.0" ? "0.0%" : `${v > 0 ? "+" : "−"}${s}%`;
}

export function capPctText(v: number | null): string {
  if (v == null) return "–";
  return v < 0.01 ? "0.01% 미만" : `${v.toFixed(2)}%`;
}

export function capText(v: number | null): string {
  if (v == null) return "–";
  const eok = Math.round(v / 1e8);
  return eok >= 10_000 ? `${(v / 1e12).toFixed(1)}조` : `${eok.toLocaleString("ko-KR")}억`;
}

export const dayText = (iso: string) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;

/** 한국 시간 "12월 25일 22시" */
export function kstHourText(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3600 * 1000);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${d.getUTCHours()}시`;
}
