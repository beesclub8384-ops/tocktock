/**
 * 외국인 지분율 계산 규칙 (순수 함수, 외부 접속 없음). 점검: npx tsx scripts/verify-foreign-ownership.ts
 *
 * 지분율은 매매가 없어도 바뀐다(자사주 소각, 증자, 합병). 그래서 같은 날의 외국인 순매수와 맞춰 본다.
 */
import type { OddDay, PeriodChange, PeriodKey } from "./types/foreign-ownership.ts";

export interface RatioRow {
  date: string; // YYYY-MM-DD
  ratio: number; // %
}
export interface FlowRow {
  date: string;
  /** 외국인 순매수 수량 (주) */
  qty: number;
  /** 외국인 순매수 금액 (백만원) */
  amt: number;
  /** 외국인·기관·개인 순매수가 모두 0 — 거래가 없던 날 */
  idle?: boolean;
}

/** 자료 끝에서 이틀 이상 이어서 거래가 없으면 그 첫날, 아니면 null (2026-12-28 자료 838종목 중 3개만 걸렸다) */
export function idleSince(flow: FlowRow[]): string | null {
  let i = flow.length;
  while (i > 0 && flow[i - 1].idle) i--;
  return flow.length - i >= 2 ? flow[i].date : null;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 네이버 siseJson: 첫 줄이 이름, 다음 줄부터 [날짜,시가,고가,저가,종가,거래량,외국인소진율] */
export function parseSiseJson(text: string): RatioRow[] {
  // 빈 칸(", ,")이 한 줄에 있어도 종목 전체가 실패하지 않게 null 로 바꾼다
  const json = text.trim().replace(/'/g, '"').replace(/,(?=\s*[,\]])/g, ",null").replace(/\[\s*,/g, "[null,").replace(/\],null(\s*\])/g, "]$1");
  const table: unknown = JSON.parse(json);
  if (!Array.isArray(table)) return [];
  const out = new Map<string, number>();
  for (const row of table.slice(1)) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const ymd = String(row[0]).trim();
    const raw = typeof row[6] === "string" ? row[6].trim() : row[6];
    const ratio = Number(raw);
    if (!/^\d{8}$/.test(ymd) || raw === null || raw === "" || !Number.isFinite(ratio) || ratio < 0 || ratio > 100) continue;
    out.set(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`, ratio);
  }
  return [...out].map(([date, ratio]) => ({ date, ratio })).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 네이버는 그날 지분율이 나오기 전까지 전날 값을 복사해 둔다(2026-12-24 는 39종목 모두 전날과 같았다).
 * 보통 날 전날과 같은 종목은 최근 2년 최대 20.5% 였다. 35% 이상이 같으면 확정 전으로 보고, 끝에서부터 이어서 뺀다.
 * 일부 종목에만 있는 날(70% 미만)도 뺀다. 한두 종목이 먼저 새 날짜를 받았다고 나머지가 뒤처진 것으로 되지 않게 한다.
 */
export function unsettledDates(series: RatioRow[][]): string[] {
  const maps = series.map((s) => s.slice(-25));
  const dates = [...new Set(maps.flatMap((s) => s.map((r) => r.date)))].sort().reverse();
  const out: string[] = [];
  for (const d of dates.slice(0, 15)) {
    let live = 0;
    let same = 0;
    for (const s of maps) {
      const i = s.findIndex((r) => r.date === d);
      if (i < 1) continue;
      live++;
      if (s[i].ratio === s[i - 1].ratio) same++;
    }
    if (live >= series.length * 0.7 && same / live < 0.35) break;
    out.push(d);
  }
  return out;
}

/** 앞뒤 값과 동떨어진 0% 또는 100% (삼성전자 2018-05-03 0%, 셀트리온 2024-01-11 100%) 를 찾는다. 진짜 0% 는 앞뒤도 0 근처라 남는다 */
function isBrokenExtreme(rows: RatioRow[], i: number): boolean {
  const v = rows[i].ratio;
  if (v !== 0 && v !== 100) return false;
  let p = i - 1;
  while (p >= 0 && rows[p].ratio === v) p--;
  let n = i + 1;
  while (n < rows.length && rows[n].ratio === v) n++;
  if (p < 0 || n - p - 1 > 5) return false;
  return Math.abs(rows[p].ratio - v) > 3 && (n >= rows.length || Math.abs(rows[n].ratio - v) > 3);
}

/** 하루 변화 (%p). 소수 오차로 0.7 이 0.6999 가 되지 않게 반올림한다 */
const step = (rows: RatioRow[], i: number) => round2(rows[i].ratio - rows[i - 1].ratio);

/**
 * i 번째 날의 변화 중 순매수로 설명되지 않는 몫 (%p). 그날 순매수 자료가 없으면 null.
 * "한 주를 사면 지분율이 얼마나 오르나"는 앞뒤 45거래일에서 실제로 움직인 비율의 가운데 값으로 구한다.
 * 주식 수 자료가 없어도 되지만 추정값이다. 액면분할 앞뒤 며칠은 틀릴 수 있다.
 */
function unexplained(rows: RatioRow[], flow: Map<string, FlowRow>, i: number): number | null {
  const today = flow.get(rows[i].date);
  if (i < 1 || !today) return null;
  const diff = step(rows, i);
  if (today.qty === 0) return diff;
  const k: number[] = [];
  for (let j = Math.max(1, i - 45); j <= Math.min(rows.length - 1, i + 45); j++) {
    const f = flow.get(rows[j].date);
    const d = step(rows, j);
    if (j !== i && f && f.qty !== 0 && Math.abs(d) >= 0.02) k.push(d / f.qty);
  }
  if (k.length < 8) return null;
  k.sort((a, b) => a - b);
  const mid = k[Math.floor(k.length / 2)];
  if (mid <= 0) return null;
  return diff - mid * today.qty;
}

/** 하루에 이만큼(%p) 이상 움직였고 그 절반 넘게 순매수로 설명되지 않으면 "순매수로 설명되지 않는 급변일" */
const ODD_MIN = 0.7;
function isOdd(diff: number, rest: number | null): rest is number {
  return rest !== null && Math.abs(diff) >= ODD_MIN && Math.sign(rest) === Math.sign(diff) && Math.abs(rest) > Math.abs(diff) * 0.5;
}

export interface Cleaned {
  rows: RatioRow[];
  odd: OddDay[];
  /** 급변했지만 순매수 자료가 모자라 가리지 못한 날 */
  unknown: string[];
  removed: { from: string; to: string }[];
}

/**
 * 오류값을 빼고 급변일을 표시한다.
 *  1) 동떨어진 0%·100%
 *  2) 매매 없이 1.5%p 이상 튀었다가 5거래일 안에 매매 없이 거의 제자리(차이 10% 미만)로 돌아온 구간
 *     (삼성바이오로직스 2025-11-21~26, 셀트리온 2025-02-10~12). 실제로 사고판 급변은 남긴다.
 */
export function cleanSeries(input: RatioRow[], flowRows: FlowRow[]): Cleaned {
  const flow = new Map(flowRows.map((f) => [f.date, f]));
  const removed: { from: string; to: string }[] = [];
  let rows = input.filter((r, i) => {
    if (!isBrokenExtreme(input, i)) return true;
    const last = removed[removed.length - 1];
    if (last && i > 0 && last.to === input[i - 1].date) last.to = r.date;
    else removed.push({ from: r.date, to: r.date });
    return false;
  });

  const drop = new Set<string>();
  for (let i = 1; i < rows.length; i++) {
    const up = step(rows, i);
    if (Math.abs(up) < 1.5 || !isOdd(up, unexplained(rows, flow, i))) continue;
    for (let j = i + 1; j <= Math.min(rows.length - 1, i + 5); j++) {
      const back = step(rows, j);
      if (Math.sign(back) === Math.sign(up) || Math.abs(round2(up + back)) >= round2(Math.abs(up) * 0.1)) continue;
      if (!isOdd(back, unexplained(rows, flow, j))) continue;
      for (let x = i; x < j; x++) drop.add(rows[x].date);
      removed.push({ from: rows[i].date, to: rows[j - 1].date });
      i = j;
      break;
    }
  }
  if (drop.size) rows = rows.filter((r) => !drop.has(r.date));

  const odd: OddDay[] = [];
  const unknown: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const diff = step(rows, i);
    if (Math.abs(diff) < ODD_MIN) continue;
    const rest = unexplained(rows, flow, i);
    if (rest === null) unknown.push(rows[i].date);
    else if (isOdd(diff, rest)) odd.push({ date: rows[i].date, diff, rest: round2(rest) });
  }
  return { rows, odd, unknown, removed: removed.sort((a, b) => a.from.localeCompare(b.from)) };
}

/** 마지막 날에서 달력으로 거꾸로 센 날. 그 달에 없는 날짜면 말일로 맞춘다 (3월 31일의 1개월 전 = 2월 28일) */
export function backDate(date: string, period: PeriodKey | "y3"): string {
  const [y, m, d] = date.split("-").map(Number);
  if (period === "w1") return new Date(Date.UTC(y, m - 1, d - 7)).toISOString().slice(0, 10);
  const months = { m1: 1, m3: 3, m6: 6, y1: 12, y3: 36 }[period];
  const last = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** 순매수는 다음 날 저녁에야 들어온다. 끝에서 이만큼까지 비는 것은 "아직 안 들어옴"으로 보고 들어온 날까지만 더한다 */
const FLOW_LAG = 2;

/** 기준일(그날이 휴장이면 직전 거래일)과 마지막 날을 견준다. 이력이 모자라면 null */
export function periodChange({ rows, odd, unknown }: Pick<Cleaned, "rows" | "odd" | "unknown">, flowRows: FlowRow[], period: PeriodKey): PeriodChange | null {
  if (rows.length < 2) return null;
  const last = rows[rows.length - 1];
  const target = backDate(last.date, period);
  let i = rows.length - 1;
  while (i >= 0 && rows[i].date > target) i--;
  if (i < 0) return null;
  const from = rows[i].date;
  const within = flowRows.filter((f) => f.date > from && f.date <= last.date);
  const has = new Set(within.map((f) => f.date));
  const need = rows.slice(i + 1).map((r) => r.date);
  const end = need.findLastIndex((d) => has.has(d));
  const complete = end >= 0 && need.length - 1 - end <= FLOW_LAG && need.slice(0, end + 1).every((d) => has.has(d));
  return {
    from,
    diff: round2(last.ratio - rows[i].ratio),
    eok: complete ? Math.round(within.reduce((s, f) => s + f.amt, 0) / 100) : null, // 백만원 → 억원
    eokTo: complete ? need[end] : null,
    other: unknown.some((d) => d > from) ? null : round2(odd.filter((o) => o.date > from).reduce((s, o) => s + o.rest, 0)),
    oddCount: odd.filter((o) => o.date > from).length,
  };
}

/** 최근 1년을 주 단위(5거래일)로 솎는다. 마지막 값은 반드시 넣는다 */
export function sparkline(rows: RatioRow[]): number[] {
  if (rows.length === 0) return [];
  const since = backDate(rows[rows.length - 1].date, "y1");
  const year = rows.filter((r) => r.date >= since);
  return year.filter((_, i) => (year.length - 1 - i) % 5 === 0).map((r) => r.ratio);
}
