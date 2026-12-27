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
 * 보통 날 전날과 같은 종목은 최근 2년 최대 20.5% 였다. 절반 이상이 같으면 확정 전으로 보고, 끝에서부터 이어서 뺀다.
 */
export function unsettledDates(series: RatioRow[][]): string[] {
  const maps = series.map((s) => s.slice(-15));
  const dates = [...new Set(maps.flatMap((s) => s.map((r) => r.date)))].sort().reverse();
  const out: string[] = [];
  for (const d of dates.slice(0, 7)) {
    let live = 0;
    let same = 0;
    for (const s of maps) {
      const i = s.findIndex((r) => r.date === d);
      if (i < 1) continue;
      live++;
      if (s[i].ratio === s[i - 1].ratio) same++;
    }
    if (live < 10 || same / live < 0.5) break;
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

/**
 * i 번째 날의 변화 중 순매수로 설명되지 않는 몫 (%p). 그날 순매수 자료가 없으면 null.
 * "한 주를 사면 지분율이 얼마나 오르나"는 앞뒤 45거래일에서 실제로 움직인 비율의 가운데 값으로 구한다.
 * 주식 수 자료가 없어도 되고, 액면분할이 있어도 그 무렵 기준으로 맞춰진다.
 */
function unexplained(rows: RatioRow[], flow: Map<string, FlowRow>, i: number): number | null {
  const today = flow.get(rows[i].date);
  if (i < 1 || !today) return null;
  const diff = rows[i].ratio - rows[i - 1].ratio;
  if (today.qty === 0) return diff;
  const k: number[] = [];
  for (let j = Math.max(1, i - 45); j <= Math.min(rows.length - 1, i + 45); j++) {
    const f = flow.get(rows[j].date);
    const d = rows[j].ratio - rows[j - 1].ratio;
    if (j !== i && f && f.qty !== 0 && Math.abs(d) >= 0.02) k.push(d / f.qty);
  }
  if (k.length < 8) return null;
  k.sort((a, b) => a - b);
  const mid = k[Math.floor(k.length / 2)];
  if (mid <= 0) return null;
  return diff - mid * today.qty;
}

/** 이만큼(%p) 이상 움직였고, 그 가운데 60% 이상(최소 0.7%p)이 순매수로 설명되지 않으면 "매매로 설명되지 않는 날" */
const ODD_MIN = 0.7;
function isOdd(diff: number, rest: number | null): boolean {
  return rest !== null && Math.abs(diff) >= ODD_MIN && Math.sign(rest) === Math.sign(diff) && Math.abs(rest) >= Math.max(ODD_MIN, Math.abs(diff) * 0.6);
}

export interface Cleaned {
  rows: RatioRow[];
  odd: OddDay[];
  removed: { from: string; to: string }[];
}

/**
 * 오류값을 빼고 급변일을 표시한다.
 *  1) 동떨어진 0%·100%
 *  2) 매매 없이 1.5%p 이상 튀었다가 5거래일 안에 매매 없이 75% 이상 되돌아온 구간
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
    const up = rows[i].ratio - rows[i - 1].ratio;
    if (Math.abs(up) < 1.5 || !isOdd(up, unexplained(rows, flow, i))) continue;
    for (let j = i + 1; j <= Math.min(rows.length - 1, i + 5); j++) {
      const back = rows[j].ratio - rows[j - 1].ratio;
      if (Math.sign(back) === Math.sign(up) || Math.abs(up + back) > Math.abs(up) * 0.25) continue;
      if (!isOdd(back, unexplained(rows, flow, j))) continue;
      for (let x = i; x < j; x++) drop.add(rows[x].date);
      removed.push({ from: rows[i].date, to: rows[j - 1].date });
      i = j;
      break;
    }
  }
  if (drop.size) rows = rows.filter((r) => !drop.has(r.date));

  const odd: OddDay[] = [];
  for (let i = 1; i < rows.length; i++) {
    const diff = rows[i].ratio - rows[i - 1].ratio;
    if (Math.abs(diff) < ODD_MIN) continue;
    if (isOdd(diff, unexplained(rows, flow, i))) odd.push({ date: rows[i].date, diff: round2(diff) });
  }
  return { rows, odd, removed: removed.sort((a, b) => a.from.localeCompare(b.from)) };
}

/** 마지막 날에서 달력으로 거꾸로 센 날. 그 달에 없는 날짜면 말일로 맞춘다 (3월 31일의 1개월 전 = 2월 28일) */
export function backDate(date: string, period: PeriodKey | "y3"): string {
  const [y, m, d] = date.split("-").map(Number);
  if (period === "w1") return new Date(Date.UTC(y, m - 1, d - 7)).toISOString().slice(0, 10);
  const months = { m1: 1, m3: 3, m6: 6, y1: 12, y3: 36 }[period];
  const last = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** 기준일(그날이 휴장이면 직전 거래일)과 마지막 날을 견준다. 이력이 모자라면 null */
export function periodChange(rows: RatioRow[], flowRows: FlowRow[], odd: OddDay[], period: PeriodKey): PeriodChange | null {
  if (rows.length < 2) return null;
  const last = rows[rows.length - 1];
  const target = backDate(last.date, period);
  let i = rows.length - 1;
  while (i >= 0 && rows[i].date > target) i--;
  if (i < 0) return null;
  const from = rows[i].date;
  const within = flowRows.filter((f) => f.date > from && f.date <= last.date);
  const has = new Set(within.map((f) => f.date));
  const complete = rows.slice(i + 1).every((r) => has.has(r.date));
  return {
    from,
    diff: round2(last.ratio - rows[i].ratio),
    eok: complete ? Math.round(within.reduce((s, f) => s + f.amt, 0) / 100) : null, // 백만원 → 억원
    other: round2(odd.filter((o) => o.date > from).reduce((s, o) => s + o.diff, 0)),
  };
}

/** 최근 1년을 주 단위(5거래일)로 솎는다. 마지막 값은 반드시 넣는다 */
export function sparkline(rows: RatioRow[]): number[] {
  if (rows.length === 0) return [];
  const since = backDate(rows[rows.length - 1].date, "y1");
  const year = rows.filter((r) => r.date >= since);
  return year.filter((_, i) => (year.length - 1 - i) % 5 === 0).map((r) => r.ratio);
}

/**
 * 네이버 값이 "한도 대비 소진율"인지 "전체 주식 대비 지분율"인지 자료로 확인하는 숫자.
 * 최근 60거래일 (지분율 변화 × 전체 주식 수) ÷ (순매수 수량 × 100) 의 가운데 값.
 * 지분율이면 1, 한도 49% 의 소진율이면 약 2.04 가 나온다. 자료가 모자라면 null
 */
export function ratioScale(rows: RatioRow[], flowRows: FlowRow[], shares: number): number | null {
  const flow = new Map(flowRows.map((f) => [f.date, f]));
  const v: number[] = [];
  for (let i = Math.max(1, rows.length - 60); i < rows.length; i++) {
    const d = rows[i].ratio - rows[i - 1].ratio;
    const q = flow.get(rows[i].date)?.qty ?? 0;
    if (Math.abs(d) >= 0.03 && q !== 0) v.push((d * shares) / (q * 100));
  }
  if (v.length < 10) return null;
  return round2(v.sort((a, b) => a - b)[Math.floor(v.length / 2)]);
}
