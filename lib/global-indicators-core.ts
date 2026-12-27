/**
 * 글로벌 지표 계산 규칙 (순수 함수). 규칙을 바꾸면 `npx tsx scripts/verify-global-indicators.ts` 를 돌린다.
 */

export interface Obs {
  date: string;
  value: string;
}
export interface Bar {
  time: Date;
  close: number | null;
}
export interface Calc {
  value: number;
  change: number | null;
  changePct: number | null;
  date: string;
  time?: string;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** 외환시장 주말: 대략 금요일 21시 ~ 일요일 22시(UTC) */
function isFxWeekend(t: Date): boolean {
  const day = t.getUTCDay();
  const h = t.getUTCHours();
  return day === 6 || (day === 5 && h >= 21) || (day === 0 && h < 22);
}

/** 부동소수 찌꺼기 제거 (0.17000000000000082 → 0.17) */
export const clean = (n: number): number => Number(n.toFixed(6));

export function shiftMonth(ymd: string, n: number): string {
  const total = Number(ymd.slice(0, 4)) * 12 + Number(ymd.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

function num(s: string | undefined): number | null {
  if (s === undefined || s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 최신 관측값과 바로 앞 관측값의 차이. obs 는 최신순 */
export function latestWithPrev(obs: Obs[], scale = 1): Calc {
  const rows = obs.map((o) => ({ date: o.date, v: num(o.value) })).filter((o): o is { date: string; v: number } => o.v !== null);
  if (rows.length === 0) throw new Error("관측값 없음");
  const [a, b] = rows;
  return { value: clean(a.v * scale), change: b ? clean((a.v - b.v) * scale) : null, changePct: null, date: a.date };
}

function yoyAt(byDate: Map<string, number>, date: string): number | null {
  const cur = byDate.get(date);
  const ago = byDate.get(shiftMonth(date, -12));
  return cur === undefined || ago === undefined || ago === 0 ? null : (cur / ago - 1) * 100;
}

const toMap = (obs: Obs[]) => new Map(obs.flatMap((o) => { const v = num(o.value); return v === null ? [] : [[o.date, v] as [string, number]]; }));

/**
 * 전년 동월 대비 %. 정확히 12개월 전 달이 있는 가장 최근 달을 쓴다(2025-10 CPI 는 미수집).
 * 발표치처럼 소수 첫째 자리로 반올림한 뒤 전월 상승률과 비교한다. 전월을 계산할 수 없으면 change 는 null.
 */
export function yoyWithPrev(obs: Obs[]): Calc {
  const m = toMap(obs);
  const r1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
  for (const { date } of obs) {
    const cur = yoyAt(m, date);
    if (cur === null) continue;
    const prev = yoyAt(m, shiftMonth(date, -1));
    return { value: r1(cur), change: prev === null ? null : clean(r1(cur) - r1(prev)), changePct: null, date };
  }
  throw new Error("12개월 전 값이 있는 달이 없음");
}

/** 전월 대비 증감과, 그 증감이 앞 달 증감보다 얼마나 달라졌는지 */
export function monthlyDiffWithPrev(obs: Obs[], scale = 1): Calc {
  const m = toMap(obs);
  const date = obs.find((o) => m.has(o.date))?.date;
  if (!date) throw new Error("관측값 없음");
  const diff = (d: string) => {
    const a = m.get(d);
    const b = m.get(shiftMonth(d, -1));
    return a === undefined || b === undefined ? null : (a - b) * scale;
  };
  const cur = diff(date);
  if (cur === null) throw new Error("앞 달 값 없음");
  const prev = diff(shiftMonth(date, -1));
  return { value: clean(cur), change: prev === null ? null : clean(cur - prev), changePct: null, date };
}

/** 그 시간대의 날짜와 시 */
export function localParts(t: Date, timeZone: string): { date: string; hour: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(t)
      .map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

const nextDay = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) + DAY).toISOString().slice(0, 10);

function compare(price: number, prev: number | null, pct: boolean): Pick<Calc, "change" | "changePct"> {
  if (prev === null || prev === 0) return { change: null, changePct: null };
  return { change: clean(price - prev), changePct: pct ? clean((price / prev - 1) * 100) : null };
}

/**
 * 시세: 직전 거래일 종가와 비교한다. 야후 quote 의 change 는 휴장일에 0 으로 바뀌어(2026-12-27 VIX: 실제 −5.5%) 쓰지 않는다.
 * eveningSession: 뉴욕 18시부터 다음 거래일로 치는 선물·달러인덱스.
 */
export function dailyMarket(price: number, time: Date, timeZone: string, bars: Bar[], opts: { pct: boolean; eveningSession: boolean }): Calc {
  // 시세와 봉에 같은 규칙을 써서 "어느 거래일 것인가"를 정한다 — 거래 중인 봉은 시세와 같은 거래일이 되어 저절로 빠진다
  const sessionOf = (t: Date) => {
    const p = localParts(t, timeZone);
    return opts.eveningSession && p.hour >= 18 ? nextDay(p.date) : p.date;
  };
  const session = sessionOf(time);
  let last: { session: string; close: number | null } | null = null;
  for (const b of bars) {
    const s = sessionOf(b.time);
    if (s >= session || (last && s < last.session)) continue;
    last = { session: s, close: b.close !== null && Number.isFinite(b.close) ? b.close : null };
  }
  // 직전 거래일 칸이 비었거나 연휴보다 길게(5일 넘게) 벌어졌으면 더 옛날 값과 비교하지 않고 "비교 자료 없음"
  const gapDays = last ? (Date.parse(session) - Date.parse(last.session)) / DAY : Infinity;
  const prev = last && gapDays <= 5 ? last.close : null;
  return { value: price, ...compare(price, prev, opts.pct), date: localParts(time, timeZone).date, time: time.toISOString() };
}

/**
 * 환율: 24시간 전과 비교한다. 야후 환율 일봉은 종가가 그날 시가와 거의 같게 나와 하루 비교에 쓸 수 없다
 * (2026-12-27 USDKRW=X 6개월 확인). 1시간봉에서 24시간 전까지 끝난 마지막 봉의 종가를 쓴다.
 */
export function fxMarket(price: number, time: Date, timeZone: string, hourly: Bar[]): Calc {
  const target = time.getTime() - DAY;
  let last: { end: number; close: number } | null = null;
  for (const b of hourly) {
    if (b.close === null || !Number.isFinite(b.close)) continue;
    const end = b.time.getTime() + HOUR;
    if (end <= target && (!last || end > last.end)) last = { end, close: b.close };
  }
  // 외환시장이 쉬는 주말을 빼고 6시간 넘게 벌어졌으면 "24시간 전"이라고 할 수 없다
  let gap = 0;
  if (last) for (let t = last.end; t + HOUR <= target && gap <= 6; t += HOUR) if (!isFxWeekend(new Date(t))) gap++;
  const prev = last && gap <= 6 ? last.close : null;
  return { value: price, ...compare(price, prev, true), date: localParts(time, timeZone).date, time: time.toISOString() };
}

/** 자료 기준일에서 며칠이 지났나 (분기 자료는 분기 첫날 기준) */
export function isStale(date: string | null, maxAgeDays: number, now: Date): boolean {
  if (!date) return false;
  return now.getTime() - Date.parse(`${date}T00:00:00Z`) > maxAgeDays * DAY;
}
