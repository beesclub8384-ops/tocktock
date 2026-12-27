import YahooFinance from "yahoo-finance2";
import { fetchFredLatest } from "@/lib/fetch-fred";
import {
  dailyMarket,
  fxMarket,
  isStale,
  latestWithPrev,
  monthlyDiffWithPrev,
  yoyWithPrev,
  type Bar,
  type Calc,
} from "@/lib/global-indicators-core";
import { INDICATORS } from "@/lib/global-indicators-catalog";
import type { LastGoodValue, LiveIndicatorData } from "@/lib/types/global-indicators";

/** 이 API 가 lib/fetch-fred.ts 로 받는 시리즈 (원출처: 연준 이사회 H.15·H.4.1, BLS, BEA) */
export const FRED_IDS = ["DGS2", "T10Y2Y", "DFII10", "WALCL", "CPIAUCNS", "PCEPI", "PAYEMS"];

/** 시세는 짧게, 큰 파일을 받는 공식 통계는 조금 길게 기다린다. 넘으면 마지막으로 받은 값을 쓴다 */
const MARKET_TIMEOUT_MS = 12_000;
const OFFICIAL_TIMEOUT_MS = 25_000;

const yahoo = new YahooFinance({
  fetch: (url: Parameters<typeof fetch>[0], init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(8_000) }),
} as ConstructorParameters<typeof YahooFinance>[0]);

interface ChartResult {
  meta: { regularMarketPrice?: number; regularMarketTime?: Date | number; exchangeTimezoneName?: string };
  quotes: { date: Date; close: number | null }[];
}

async function market(symbol: string, kind: "daily" | "evening" | "fx", pct = true): Promise<Calc> {
  const r = (await yahoo.chart(symbol, {
    period1: new Date(Date.now() - 14 * 86_400_000),
    interval: kind === "fx" ? "1h" : "1d",
  })) as unknown as ChartResult;
  const { regularMarketPrice: price, regularMarketTime: rawTime, exchangeTimezoneName: tz } = r.meta;
  const time = typeof rawTime === "number" ? new Date(rawTime * 1000) : rawTime;
  if (price === undefined || !Number.isFinite(price) || !time || !tz) throw new Error(`${symbol}: 시세 또는 시각 없음`);
  const bars: Bar[] = r.quotes.map((q) => ({ time: new Date(q.date), close: q.close }));
  return kind === "fx" ? fxMarket(price, time, tz, bars) : dailyMarket(price, time, tz, bars, { pct, eveningSession: kind === "evening" });
}

/* ── 손으로 확인해 넣은 값 ──
 * 새 발표가 나오면 여기만 고친다. 기한(카탈로그 maxAgeDays)이 지나면 화면에 "새 자료 확인 필요"가 저절로 붙는다. */
const MANUAL = {
  // 2026-12-27 확인: bls.gov/news.release/jolts.t01.htm — 2026년 10월 7,739천 건(잠정), 9월 7,525천 건. 단위 만 건
  jolts: { value: 773.9, change: 21.4, changePct: null, date: "2026-10-01" },
  // 2026-12-27 확인: federalreserve.gov/releases/chargeoff/delallsa.htm — 2026년 3분기 2.83%, 2분기 2.85% (계절조정, 전체 은행)
  cc: { value: 2.83, change: -0.02, changePct: null, date: "2026-07-01" },
} satisfies Record<string, Calc>;

interface BlsResults {
  series?: { seriesID?: string; data?: { year: string; period: string; value: string }[] }[];
}

/** BLS 공개 API(키 없음)로 구인건수를 받는다. 못 받거나 확인해 둔 값보다 옛것이면 확인해 둔 값을 쓴다 */
async function jolts(): Promise<Calc & { manual?: boolean }> {
  try {
    const res = await fetch("https://api.bls.gov/publicAPI/v1/timeseries/data/JTS000000000000000JOL", {
      next: { revalidate: 43_200 },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`BLS API ${res.status}`);
    const json = (await res.json()) as {
      status?: string;
      Results?: BlsResults | BlsResults[];
    };
    // BLS 문서마다 Results 가 객체이기도 하고 배열이기도 하다
    const s = (Array.isArray(json.Results) ? json.Results[0] : json.Results)?.series?.[0];
    if (json.status !== "REQUEST_SUCCEEDED" || s?.seriesID !== "JTS000000000000000JOL") throw new Error(`BLS API 응답 상태 ${json.status}`);
    const obs = (s.data ?? [])
      .filter((d) => /^M(0[1-9]|1[0-2])$/.test(d.period))
      .map((d) => ({ date: `${d.year}-${d.period.slice(1)}-01`, value: d.value }))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    const r = latestWithPrev(obs, 0.1); // 천 건 → 만 건
    if (r.date < MANUAL.jolts.date) throw new Error(`BLS API 자료가 확인해 둔 값보다 옛것(${r.date})`);
    return r;
  } catch (err) {
    console.error("global-indicators: jolts 자동 수집 실패 — 확인해 둔 값 사용:", err);
    return { ...MANUAL.jolts, manual: true };
  }
}

interface Task {
  id: string;
  timeout: number;
  run: () => Promise<Calc & { manual?: boolean }>;
}

const M = MARKET_TIMEOUT_MS;
const O = OFFICIAL_TIMEOUT_MS;

const TASKS: Task[] = [
  { id: "usdkrw", timeout: M, run: () => market("USDKRW=X", "fx") },
  { id: "dxy", timeout: M, run: () => market("DX-Y.NYB", "evening") },
  { id: "usdjpy", timeout: M, run: () => market("JPY=X", "fx") },
  { id: "vix", timeout: M, run: () => market("^VIX", "daily") },
  { id: "us10y", timeout: M, run: () => market("^TNX", "daily", false) },
  { id: "us02y", timeout: O, run: async () => latestWithPrev(await fetchFredLatest("DGS2", 10)) },
  { id: "t10y2y", timeout: O, run: async () => latestWithPrev(await fetchFredLatest("T10Y2Y", 10)) },
  { id: "tips", timeout: O, run: async () => latestWithPrev(await fetchFredLatest("DFII10", 10)) },
  { id: "wti", timeout: M, run: () => market("CL=F", "evening") },
  { id: "gold", timeout: M, run: () => market("GC=F", "evening") },
  { id: "copper", timeout: M, run: () => market("HG=F", "evening") },
  // 비조정 CPI-U: BLS 가 공표하는 12개월 변동률과 같은 정의
  { id: "cpi", timeout: O, run: async () => yoyWithPrev(await fetchFredLatest("CPIAUCNS", 18)) },
  { id: "pce", timeout: O, run: async () => yoyWithPrev(await fetchFredLatest("PCEPI", 18)) },
  // 천 명 → 만 명
  { id: "nfp", timeout: O, run: async () => monthlyDiffWithPrev(await fetchFredLatest("PAYEMS", 6), 0.1) },
  { id: "jolts", timeout: M, run: jolts },
  { id: "cc", timeout: M, run: async () => ({ ...MANUAL.cc, manual: true }) },
  // 백만 달러 → 조 달러
  { id: "walcl", timeout: O, run: async () => latestWithPrev(await fetchFredLatest("WALCL", 4), 1e-6) },
];

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${ms / 1000}초 안에 받지 못함`)), ms);
  });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

/**
 * 모든 지표를 받는다. 하나가 실패하거나 느려도 나머지는 제시간에 돌려준다.
 * settled: 시간을 넘긴 수집까지 모두 끝나는 때 — 응답을 보낸 뒤에도 원출처 보관(Redis)을 마치게 after() 에 넘긴다.
 */
export async function collectIndicators(now = new Date()): Promise<{ data: LiveIndicatorData[]; settled: Promise<unknown> }> {
  const maxAge = new Map(INDICATORS.map((d) => [d.id, d.maxAgeDays]));
  const running = TASKS.map((t) => t.run());
  const data = await Promise.all(
    TASKS.map(async (t, i): Promise<LiveIndicatorData> => {
      try {
        const r = await withTimeout(running[i], t.timeout);
        if (!Number.isFinite(r.value)) throw new Error("숫자가 아닌 값");
        return {
          id: t.id,
          value: r.value,
          change: r.change,
          changePct: r.changePct,
          date: r.date,
          ...(r.time ? { time: r.time } : {}),
          ...(r.manual ? { manual: true } : {}),
          stale: isStale(r.date, maxAge.get(t.id) ?? 9999, now),
        };
      } catch (err) {
        console.error(`global-indicators: ${t.id} 실패:`, err);
        return { id: t.id, value: null, change: null, changePct: null, date: null };
      }
    })
  );
  return { data, settled: Promise.allSettled(running) };
}

/** 손으로 넣은 값보다 예전에 자동으로 받아 둔 값이 더 최신이면 그 값을 쓴다 (새 값에서 옛 값으로 되돌아가지 않게) */
export function preferNewerSaved(d: LiveIndicatorData, saved: LastGoodValue | undefined): void {
  if (!d.manual || !saved?.date || !d.date || saved.date <= d.date || !Number.isFinite(saved.value)) return;
  Object.assign(d, { value: saved.value, change: saved.change ?? null, date: saved.date, stale: false });
  delete d.manual;
}

/** 이번에 받은 값만 골라 보관 모양으로 (손으로 넣은 값은 보관하지 않는다) */
export function toLastGood(data: LiveIndicatorData[], now = new Date()): Record<string, LastGoodValue> {
  const receivedOn = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  return Object.fromEntries(
    data.flatMap((d) => (d.value === null || d.manual ? [] : [[d.id, { value: d.value, date: d.date, change: d.change, receivedOn }]]))
  );
}
