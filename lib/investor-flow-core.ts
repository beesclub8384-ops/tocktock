/**
 * 투자자 동향 추적 — 계산 규칙 (순수 함수, 서버·브라우저 공용).
 *
 * 단위: 수량 = 주, 금액 = 원, 가격 = 원. 순매수 = 양수, 순매도 = 음수.
 * 규칙을 바꾸면 `npx tsx scripts/test-investor-flow.ts` 를 돌린다.
 */

/** 저장소(Supabase investor_detail_daily)가 시작되는 날. 이보다 앞은 조회할 수 없다 */
export const HISTORY_START = "2023-12-01";

export const SUBJECTS = ["foreign", "institution", "individual", "other", "trust", "private", "pension"] as const;
export type Subject = (typeof SUBJECTS)[number];

/** [수량(주), 금액(원)] — 그 소스가 주지 않는 값은 null */
export type Flow = [number, number] | null;

export interface FlowDay {
  /** YYYY-MM-DD (한국 거래일) */
  date: string;
  close: number | null;
  foreign: Flow;
  institution: Flow;
  individual: Flow;
  /** 기관 안의 세부 (저장소에만 있다. 가장 최근 하루 이틀은 아직 없을 수 있다) */
  trust: Flow;
  private: Flow;
  pension: Flow;
}

export interface FlowTotal {
  shares: number;
  value: number;
  /** 순매수한 날 수 / 순매도한 날 수 (금액 기준) */
  buyDays: number;
  sellDays: number;
  /** 값이 있는 날 수 */
  days: number;
}

/** 신형 종목코드(0126Z0)도 받는다 */
export const CODE_RE = /^[0-9][0-9A-Z]{5}$/;

export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** 한국 날짜 (offsetDays: 어제 = -1) */
export function kstDate(offsetDays = 0, now = Date.now()): string {
  return new Date(now + 9 * 3600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** from 에서 n달 전. 없는 날(2월 30일 등)은 그 달 마지막 날로 */
export function monthsBefore(from: string, n: number): string {
  const [y, m, d] = from.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - n, Math.min(d, last))).toISOString().slice(0, 10);
}

/**
 * 외국인·기관·개인이 모두 0인 날은 거래정지이거나 자료가 없는 날이다 (저장소 1,748행, 2026-12-27 확인).
 * "순매수 0"으로 세지 않도록 값을 비운다.
 */
export function blankEmptyDay(d: FlowDay): FlowDay {
  const zero = [d.foreign, d.institution, d.individual].every((f) => !f || (f[0] === 0 && f[1] === 0));
  return zero ? { ...d, foreign: null, institution: null, individual: null, trust: null, private: null, pension: null } : d;
}

/**
 * 주식 수를 날짜끼리 비교해도 되는가.
 * 종가는 분할·병합·무상증자를 반영한 수정주가인데 수량은 그날의 원래 수량이라, 그런 일이 있던 종목은
 * (금액 ÷ 수량 ÷ 종가)의 수준이 어느 날을 기점으로 바뀐다. 하루 값은 흔들리므로 10일씩 묶은
 * 가운데 값끼리 견줘, 가장 큰 것과 작은 것이 12% 넘게 다르면 false.
 */
export function sharesComparable(days: FlowDay[]): boolean {
  const ratios: number[] = [];
  for (const d of days) {
    const f = [d.foreign, d.institution, d.individual].reduce<Flow>((a, b) => (b && (!a || Math.abs(b[1]) > Math.abs(a[1])) ? b : a), null);
    // 순매수가 작은 날은 산 값과 판 값의 차이 때문에 비율이 크게 흔들린다
    if (!f || !d.close || Math.abs(f[1]) < 1e8 || f[0] === 0) continue;
    const r = f[1] / f[0] / d.close;
    if (r > 0) ratios.push(r);
  }
  const mids: number[] = [];
  for (let i = 0; i + 10 <= ratios.length; i += 10) mids.push(ratios.slice(i, i + 10).sort((x, y) => x - y)[5]);
  return mids.length < 2 ? ratios.length === 0 || mids.every((m) => m > 0.88 && m < 1.12) : Math.max(...mids) / Math.min(...mids) <= 1.12;
}

/**
 * 저장분과 최근 응답을 합친다. 외국인·기관·개인은 최근 응답이 우선(정정 반영),
 * 투신·사모·연기금은 저장분에만 있으므로 그대로 둔다.
 */
export function mergeDays(stored: FlowDay[], recent: FlowDay[]): FlowDay[] {
  const map = new Map(stored.map((d) => [d.date, d]));
  for (const r of recent) {
    const s = map.get(r.date);
    map.set(r.date, s ? { ...r, close: r.close ?? s.close, trust: s.trust, private: s.private, pension: s.pension } : r);
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** 그날의 값. other(그 밖) = 세 주체 합의 반대쪽. 산 만큼 판 사람이 있으므로 전부 더하면 0 이다 */
export function flowOf(d: FlowDay, s: Subject): Flow {
  if (s !== "other") return d[s];
  if (!d.foreign || !d.institution || !d.individual) return null;
  return [
    -(d.foreign[0] + d.institution[0] + d.individual[0]) || 0,
    -(d.foreign[1] + d.institution[1] + d.individual[1]) || 0,
  ];
}

export function totalOf(days: FlowDay[], s: Subject): FlowTotal | null {
  const t: FlowTotal = { shares: 0, value: 0, buyDays: 0, sellDays: 0, days: 0 };
  for (const d of days) {
    const f = flowOf(d, s);
    if (!f) continue;
    t.shares += f[0];
    t.value += f[1];
    t.days++;
    if (f[1] > 0) t.buyDays++;
    else if (f[1] < 0) t.sellDays++;
  }
  return t.days > 0 ? t : null;
}

/** 마지막 날부터 거꾸로, 같은 방향이 이어진 날 수 (순매수 양수, 순매도 음수) */
export function streakOf(days: FlowDay[], s: Subject): number {
  let n = 0;
  let sign = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const v = flowOf(days[i], s)?.[1];
    const g = v ? Math.sign(v) : 0;
    if (g === 0 || (sign !== 0 && g !== sign)) break;
    sign = g;
    n++;
  }
  return n * sign;
}

/** 표를 주별·월별로 묶는다. 종가는 묶음의 마지막 날 값, 순매수는 합 */
export function groupDays(days: FlowDay[], unit: "day" | "week" | "month"): (FlowDay & { from: string })[] {
  if (unit === "day") return days.map((d) => ({ ...d, from: d.date }));
  const keyOf = (date: string) => {
    if (unit === "month") return date.slice(0, 7);
    const t = Date.parse(`${date}T00:00:00Z`);
    const dow = (new Date(t).getUTCDay() + 6) % 7; // 월요일 = 0
    return new Date(t - dow * 86_400_000).toISOString().slice(0, 10);
  };
  const out = new Map<string, FlowDay & { from: string }>();
  // 값이 있는 날만 더한다. 하나도 없으면 "없음"으로 둔다 (0으로 채우지 않는다)
  const add = (a: Flow, b: Flow): Flow => (a && b ? [a[0] + b[0], a[1] + b[1]] : (a ?? b));
  for (const d of days) {
    const k = keyOf(d.date);
    const g = out.get(k);
    if (!g) out.set(k, { ...d, from: d.date });
    else
      out.set(k, {
        from: g.from,
        date: d.date,
        close: d.close ?? g.close,
        foreign: add(g.foreign, d.foreign),
        institution: add(g.institution, d.institution),
        individual: add(g.individual, d.individual),
        trust: add(g.trust, d.trust),
        private: add(g.private, d.private),
        pension: add(g.pension, d.pension),
      });
  }
  return [...out.values()];
}

/** /api/investor-flow 응답 */
export interface InvestorFlowData {
  code: string;
  name: string | null;
  market: "KOSPI" | "KOSDAQ" | null;
  /** 고른 기간 */
  requestedStart: string;
  requestedEnd: string;
  /** 날짜 오름차순. 비어 있을 수 있다 */
  days: FlowDay[];
  /** 자료 첫날 직전 거래일의 종가 (기간 등락률의 출발점). 없으면 null */
  baseClose: number | null;
  /** 자료 첫날보다 앞에 거래일이 있었으면 true — 고른 기간보다 짧다 */
  shorter: boolean;
  /** 첫날과 마지막 날 사이에 자료가 빠진 거래일 */
  missing: string[];
  /** 과거 자료가 모이고 있는 종목인가 */
  stored: boolean;
  /** 과거 자료를 모으도록 차례에 올렸는가 */
  queued: boolean;
  sharesComparable: boolean;
  /** 이번에 받지 못한 자료 */
  failed: ("history" | "recent")[];
}

/* ── 조건으로 찾은 종목 (외국인·기관은 사고 개인은 판 종목) ── */

export const SCAN_DAYS = 10;
/** (외국인+기관 순매수 금액) ÷ 시가총액, % */
export const SCAN_MIN_RATIO = 0.3;
export const SCAN_CAP_MIN = 1000e8;
export const SCAN_CAP_MAX = 1e12;
/** 하루에 이보다 크게 움직였으면 분할·병합 등으로 가격이 끊긴 것으로 본다 (가격제한폭 30%) */
const MAX_DAILY_MOVE = 0.31;

export interface ScanRow {
  date: string;
  close: number | null;
  /** 원 */
  foreign: number;
  institution: number;
  individual: number;
}

export interface ScanSignal {
  code: string;
  name: string;
  /** 원 */
  marketCap: number;
  foreignNet: number;
  institutionNet: number;
  individualNet: number;
  /** % */
  ratio: number;
  /** 기간 직전 거래일 종가 대비 마지막 종가, % */
  priceChange: number;
  /** 외국인+기관 합이 순매수였던 날 수 */
  buyDays: number;
}

export interface ScanResult {
  generatedAt: string;
  startDate: string;
  endDate: string;
  /** 자료가 모두 있어 실제로 살펴본 종목 수 */
  checked: number;
  /** 시가총액 범위에는 들지만 기간 자료가 빠지거나 가격이 끊겨 뺀 종목 수 */
  excluded: number;
  signals: ScanSignal[];
}

/** 대부분의 종목 값이 들어온 날만 거래일로 친다 (일부만 들어온 날이 섞이지 않게) */
export function fullDates(rows: Map<string, ScanRow[]>): string[] {
  const n = new Map<string, number>();
  for (const list of rows.values()) for (const r of list) n.set(r.date, (n.get(r.date) ?? 0) + 1);
  const max = Math.max(0, ...n.values());
  return [...n].filter(([, c]) => c >= max * 0.9).map(([d]) => d).sort();
}

export function scanStocks(
  rows: Map<string, ScanRow[]>,
  info: Record<string, { name: string; cap: number }>,
  /** 거래일 (오름차순). 마지막 11일을 쓴다 */
  tradingDates = fullDates(rows),
  now = new Date()
): ScanResult | null {
  // 10거래일 + 등락률의 출발점이 되는 직전 거래일 하루
  const dates = tradingDates.slice(-(SCAN_DAYS + 1));
  if (dates.length < SCAN_DAYS + 1) return null;
  let checked = 0;
  let excluded = 0;
  const signals: ScanSignal[] = [];
  for (const [code, list] of rows) {
    const it = info[code];
    if (!it || it.cap < SCAN_CAP_MIN || it.cap > SCAN_CAP_MAX) continue;
    const by = new Map(list.map((r) => [r.date, r]));
    const w = dates.map((d) => by.get(d));
    const ok = w.every((r, i) => {
      if (!r?.close) return false;
      const p = i > 0 ? w[i - 1]?.close : null;
      return !p || Math.abs(r.close / p - 1) <= MAX_DAILY_MOVE;
    });
    const last = w[SCAN_DAYS];
    // 기간 안에 매매가 전혀 없는 날이 있으면 거래정지로 보고 뺀다 (변동 0%로 맨 위에 오는 것을 막는다)
    const halted = w.some((r) => r && r.foreign === 0 && r.institution === 0 && r.individual === 0);
    if (!ok || !last || halted) {
      excluded++;
      continue;
    }
    checked++;
    const win = w.slice(1) as ScanRow[];
    const sum = (k: "foreign" | "institution" | "individual") => win.reduce((s, r) => s + r[k], 0);
    const [f, i, p] = [sum("foreign"), sum("institution"), sum("individual")];
    const ratio = ((f + i) / it.cap) * 100;
    // 합계만 보면 한쪽이 팔아도 뽑힌다. 이름 그대로 둘 다 순매수인 종목만 남긴다
    if (f <= 0 || i <= 0 || p >= 0 || ratio < SCAN_MIN_RATIO) continue;
    signals.push({
      code,
      name: it.name,
      marketCap: it.cap,
      foreignNet: f,
      institutionNet: i,
      individualNet: p,
      ratio,
      priceChange: (last.close! / w[0]!.close! - 1) * 100,
      buyDays: win.filter((r) => r.foreign + r.institution > 0).length,
    });
  }
  signals.sort((a, b) => Math.abs(a.priceChange) - Math.abs(b.priceChange));
  return { generatedAt: now.toISOString(), startDate: dates[1], endDate: dates[SCAN_DAYS], checked, excluded, signals };
}
