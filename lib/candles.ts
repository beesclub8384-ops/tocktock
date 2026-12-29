/**
 * 일봉을 풀고 주봉·월봉으로 묶는 순수 함수 (화면과 서버가 같이 쓴다).
 *  - 주봉·월봉은 언제나 일봉에서 만든다: 첫 거래일 시가, 가장 높은 고가, 가장 낮은 저가, 마지막 거래일 종가, 거래량 합.
 *  - 한 주는 월요일~일요일(해가 바뀌어도 나누지 않는다), 한 달은 달력의 달. 봉의 날짜는 그 안의 마지막 거래일.
 * 규칙을 바꾸면 `npx tsx scripts/verify-candles.ts` 를 돌린다.
 */
export interface Candle {
  /** 마지막 거래일 */
  date: string;
  /** 첫 거래일 */
  from: string;
  /** null = 시가 자료가 없는 날(미국 1992-06-15 이전). 몸통 없이 그린다 */
  open: number | null;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** 거래소 확정 전 값이 들어 있음 */
  tentative: boolean;
}
export type Frame = "D" | "W" | "M";
/** 창구가 보내는 일봉 [날짜, 시|null, 고, 저, 종, 거래량, 확정 1·잠정 0] */
export type DayRow = [string, number | null, number, number, number, number, 0 | 1];

const DAY = 86400000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** 월요일에 바뀌는 주 번호 (1970-01-01 은 목요일) */
export const weekNo = (d: string) => Math.floor((utc(d) / DAY + 3) / 7);
const groupOf = (d: string, f: Frame) => (f === "D" ? d : f === "W" ? weekNo(d) : d.slice(0, 7));

export function toFrame(days: DayRow[], f: Frame): Candle[] {
  const out: Candle[] = [];
  let key: string | number | null = null;
  for (const [date, open, high, low, close, volume, final] of days) {
    const k = groupOf(date, f);
    if (k !== key) {
      key = k;
      out.push({ date, from: date, open, high, low, close, volume, tentative: final === 0 });
      continue;
    }
    const b = out[out.length - 1];
    b.date = date;
    b.high = Math.max(b.high, high);
    b.low = Math.min(b.low, low);
    b.close = close;
    b.volume += volume;
    b.tentative ||= final === 0;
  }
  return out;
}

/** 이 봉의 주·달이 아직 끝나지 않았는가. now = 지금 날짜. 주말이면 그 주는 끝난 것으로 본다 */
export function stillOpen(date: string, f: Frame, now: string): boolean {
  if (f === "D") return false;
  const day = new Date(utc(now)).getUTCDay();
  if (f === "W") return weekNo(date) === weekNo(now) && day >= 1 && day <= 5;
  return date.slice(0, 7) === now.slice(0, 7);
}

/** 선을 앞으로 늘릴 때 쓰는 날짜들(1년). 일 = 평일, 주 = 금요일, 월 = 말일. 휴장일은 아직 모르므로 빼지 못한다 */
export function futureDates(last: string, f: Frame): string[] {
  const out: string[] = [];
  const t = utc(last);
  if (f === "D") {
    for (let ms = t + DAY; ms <= t + 365 * DAY; ms += DAY) if (new Date(ms).getUTCDay() % 6 !== 0) out.push(iso(ms));
  } else if (f === "W") {
    const friday = weekNo(last) * 7 * DAY - 3 * DAY + 4 * DAY;
    for (let k = 1; k <= 52; k++) out.push(iso(friday + k * 7 * DAY));
  } else {
    const d = new Date(t);
    for (let k = 1; k <= 12; k++) out.push(iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k + 1, 0)));
  }
  return out;
}

/** 보관함 일봉 파일(scripts/price-history/bars.py 의 encode). 형식 설명은 그 파일 맨 위에 있다 */
export interface BarsFile {
  v: number;
  s: number;
  d: number[];
  c: number[];
  o: (number | null)[];
  h: number[];
  l: number[];
  q: number[];
  k: [number, number][];
  u: [number, number][];
}
const sig = (v: number) => Number(v.toPrecision(8));

/** 보관함 파일 → 지금 주식 크기로 맞춘 일봉. more = 파일을 만든 뒤의 분할 배율 */
export function decodeBars(f: BarsFile, more = 1, start = ""): DayRow[] {
  if (f.v !== 1) throw new Error("일봉 파일 형식이 다름");
  const out: DayRow[] = [];
  let n = 0;
  let c = 0;
  let k = 1;
  let at = 0;
  for (let i = 0; i < f.d.length; i++) {
    n += f.d[i];
    c += f.c[i];
    if (at < f.k.length && f.k[at][0] === i) k = f.k[at++][1] * more;
    const date = iso(n * DAY);
    if (date < start) continue;
    const p = (v: number) => sig((v / f.s) * k);
    const o = f.o[i];
    out.push([date, o === null ? null : p(c + o), p(c + f.h[i]), p(c - f.l[i]), p(c), Math.round(f.q[i] / k), 1]);
  }
  return out;
}
