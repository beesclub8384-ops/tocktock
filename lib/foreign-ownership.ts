/**
 * 외국인 지분율 수집·저장·읽기 (서버 전용). 계산 규칙은 lib/foreign-ownership-core.ts
 *
 * 출처: 지분율 = 네이버 siseJson 의 외국인소진율(%), 순매수 = Supabase investor_detail_daily(한국투자증권),
 *       종목 순위 = 네이버 시가총액 목록(보통주).
 * 키: foreign:v2:list = 목록 전체(한 번에 바뀐다), foreign:v2:series:{종목} = 2015년부터의 일별 값.
 */
import { redis } from "./redis.ts";
import { requireDb } from "./ant-trend/supabase.ts";
import { fetchAllListedStocks } from "./stock-universe.ts";
import { cleanSeries, parseSiseJson, periodChange, ratioScale, sparkline, unsettledDates, type FlowRow, type RatioRow } from "./foreign-ownership-core.ts";
import { ALWAYS_SHOW, PERIODS, TOP_PER_MARKET, type ForeignList, type ForeignMarket, type ForeignSeries, type ForeignStockSummary, type PeriodChange, type PeriodKey } from "./types/foreign-ownership.ts";

const FULL_START = "20150101";
/** 수집이 며칠 끊겨도 앞선 값을 보여 준다. 오래됐는지는 화면이 updatedAt 으로 알린다 */
const TTL_SECONDS = 30 * 24 * 60 * 60;
const BATCH = 8;
const LIST_KEY = "foreign:v2:list";
const LOCK_KEY = "foreign:v2:lock";
const seriesKey = (t: string) => `foreign:v2:series:${t}`;

/**
 * 외국인 취득 한도가 정해진 종목. 네이버 값은 "한도 대비" 비율이라 한도를 곱해야 전체 주식 대비 지분율이 된다.
 * 여기 없는데 자료로 볼 때 한도 종목 같으면(ratioScale ≥ 1.4) 틀린 값을 보여 주지 않고 목록에서 뺀다.
 */
const FOREIGN_LIMIT: Record<string, number> = {
  "030200": 0.49, // KT
  "017670": 0.49, // SK텔레콤
  "032640": 0.49, // LG유플러스
  "015760": 0.4, // 한국전력
  "036460": 0.3, // 한국가스공사
  "003490": 0.4999, // 대한항공
};

export interface CollectReport {
  updatedAt: string;
  lastDate: string;
  pendingDates: string[];
  stocks: number;
  carried: string[];
  missing: string[];
  noFlow: string[];
  /** 한도 종목 확인용: [종목, 적용한 한도, ratioScale] */
  scales: [string, number | null, number | null][];
}

interface Target {
  ticker: string;
  name: string;
  market: ForeignMarket;
  rank: number | null;
  /** 전체 주식 수 추정 = 시가총액 ÷ 종가 */
  capKRW: number | null;
}

function kstYmd(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
}

async function retry<T>(job: () => Promise<T>): Promise<T> {
  try {
    return await job();
  } catch {
    await new Promise((r) => setTimeout(r, 700));
    return job();
  }
}

async function fetchRatios(ticker: string): Promise<RatioRow[]> {
  const url = `https://api.finance.naver.com/siseJson.naver?symbol=${ticker}&requestType=1&startTime=${FULL_START}&endTime=${kstYmd()}&timeframe=day`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`네이버 ${ticker} ${res.status}`);
  const rows = parseSiseJson(await res.text());
  if (rows.length === 0) throw new Error(`네이버 ${ticker} 빈 응답`);
  return rows;
}

async function fetchFlow(ticker: string): Promise<{ flow: FlowRow[]; close: number | null }> {
  const { data, error } = await requireDb()
    .from("investor_detail_daily")
    .select("date,foreign_qty,foreign_amt,close")
    .eq("code", ticker)
    .order("date", { ascending: false })
    .limit(1000); // Supabase 한 번 응답 한도. 약 4년치
  if (error) throw new Error(`순매수 ${ticker} ${error.message}`);
  const rows = (data ?? []) as { date: string; foreign_qty: number; foreign_amt: number; close: number | null }[];
  return {
    flow: rows.map((r) => ({ date: r.date, qty: Number(r.foreign_qty), amt: Number(r.foreign_amt) })).reverse(),
    close: rows[0]?.close ?? null,
  };
}

/** 시장별 시총 상위 + 처음부터 보여 주던 종목. 순위를 못 받으면 앞선 목록을 그대로 쓴다 */
async function pickTargets(prev: ForeignList | null): Promise<{ targets: Target[]; ranksFresh: boolean }> {
  const all = await fetchAllListedStocks().catch(() => []);
  const byMarket = (m: ForeignMarket) => all.filter((s) => s.market === m).sort((a, b) => b.marketCapKRW - a.marketCapKRW);
  const kospi = byMarket("KOSPI");
  const kosdaq = byMarket("KOSDAQ");
  // 쪽 하나만 빠져도 순위가 틀어지므로 충분히 받았을 때만 쓴다 (보통주 코스피 약 800, 코스닥 약 1,700)
  if (kospi.length < 600 || kosdaq.length < 1300) {
    if (!prev) throw new Error(`종목 목록이 모자랍니다 (코스피 ${kospi.length}, 코스닥 ${kosdaq.length})`);
    return { targets: prev.stocks.map((s) => ({ ticker: s.ticker, name: s.name, market: s.market, rank: s.rank, capKRW: null })), ranksFresh: false };
  }
  const keep = new Set(ALWAYS_SHOW);
  const targets = [kospi, kosdaq].flatMap((list) =>
    list
      .map((s, i) => ({ ticker: s.code, name: s.name, market: s.market, rank: i + 1, capKRW: s.marketCapKRW }))
      .filter((s) => s.rank <= TOP_PER_MARKET || keep.has(s.ticker))
  );
  return { targets, ranksFresh: true };
}

/** 전 종목을 받아 저장한다. 너무 적게 받으면 저장하지 않고 에러를 던진다(조용한 실패 방지) */
export async function collectForeignOwnership(): Promise<CollectReport> {
  const prev = await redis.get<ForeignList>(LIST_KEY).catch(() => null);
  const { targets, ranksFresh } = await pickTargets(prev);
  const got = new Map<string, { rows: RatioRow[]; flow: FlowRow[]; close: number | null }>();
  const noFlow: string[] = [];
  for (let i = 0; i < targets.length; i += BATCH) {
    await Promise.all(
      targets.slice(i, i + BATCH).map(async ({ ticker }) => {
        const [rows, flow] = await Promise.all([
          retry(() => fetchRatios(ticker)).catch((e: unknown) => {
            console.error("외국인 지분율 수집 실패:", ticker, e instanceof Error ? e.message : e);
            return null;
          }),
          retry(() => fetchFlow(ticker)).catch((e: unknown) => {
            console.error("외국인 순매수 읽기 실패:", ticker, e instanceof Error ? e.message : e);
            return { flow: [] as FlowRow[], close: null };
          }),
        ]);
        if (flow.flow.length === 0) noFlow.push(ticker);
        if (rows) got.set(ticker, { rows, ...flow });
      })
    );
  }
  if (got.size < targets.length * 0.7) throw new Error(`${targets.length}종목 중 ${got.size}개만 받아 저장하지 않았습니다`);

  const pendingDates = unsettledDates([...got.values()].map((g) => g.rows));
  const pending = new Set(pendingDates);
  const lastDate = [...got.values()].reduce((m, g) => {
    const last = g.rows.findLast((r) => !pending.has(r.date))?.date ?? "";
    return last > m ? last : m;
  }, "");
  if (!lastDate) throw new Error("확정된 날짜가 없습니다");
  if (prev && lastDate < prev.lastDate) throw new Error(`기준일이 뒤로 갔습니다 (${prev.lastDate} → ${lastDate})`);

  const stocks: ForeignStockSummary[] = [];
  const series: ForeignSeries[] = [];
  const carried: string[] = [];
  const missing: string[] = [];
  const scales: CollectReport["scales"] = [];
  for (const t of targets) {
    const g = got.get(t.ticker);
    const raw = g?.rows.filter((r) => !pending.has(r.date)) ?? [];
    // 네이버에서 이 종목만 늦거나 못 받았으면 앞선 값(자기 날짜 그대로)을 쓴다
    if (!g || raw.length < 2 || raw[raw.length - 1].date < lastDate) {
      const old = prev?.stocks.find((s) => s.ticker === t.ticker);
      const fresh = old && Date.now() - Date.parse(old.date) < 30 * 86_400_000;
      if (fresh) {
        stocks.push({ ...old, rank: t.rank, market: t.market, name: t.name });
        carried.push(t.ticker);
      } else missing.push(t.ticker);
      continue;
    }
    const limit = FOREIGN_LIMIT[t.ticker] ?? null;
    const scale = t.capKRW && g.close ? ratioScale(raw, g.flow, t.capKRW / g.close) : null;
    if (limit !== null || (scale !== null && (scale >= 1.4 || scale <= 0.6))) scales.push([t.ticker, limit, scale]);
    if (limit === null && scale !== null && scale >= 1.4) {
      console.error("외국인 한도 종목으로 보이는데 한도를 몰라 뺍니다:", t.ticker, t.name, scale);
      missing.push(t.ticker);
      continue;
    }
    const scaled = limit === null ? raw : raw.map((r) => ({ date: r.date, ratio: Math.round(r.ratio * limit * 100) / 100 }));
    const { rows, odd, removed } = cleanSeries(scaled, g.flow);
    const last = rows[rows.length - 1];
    stocks.push({
      ticker: t.ticker,
      name: t.name,
      market: t.market,
      rank: t.rank,
      date: last.date,
      ratio: last.ratio,
      limit,
      changes: Object.fromEntries(PERIODS.map((p) => [p.key, periodChange(rows, g.flow, odd, p.key)])) as Record<PeriodKey, PeriodChange | null>,
      spark: sparkline(rows),
    });
    series.push({
      ticker: t.ticker,
      rows: rows.map((r) => [r.date, r.ratio]),
      flow: g.flow.filter((f) => f.date <= last.date).map((f) => [f.date, Math.round(f.amt / 10) / 10]), // 백만원 → 억원(소수 1자리)
      odd,
      removed,
    });
  }

  for (let i = 0; i < series.length; i += BATCH) {
    await Promise.all(series.slice(i, i + BATCH).map((s) => redis.set(seriesKey(s.ticker), s, { ex: TTL_SECONDS })));
  }
  const updatedAt = new Date().toISOString();
  const list: ForeignList = { updatedAt, lastDate, pendingDates, carried, missing, ranksFresh, stocks };
  await redis.set(LIST_KEY, list, { ex: TTL_SECONDS });
  return { updatedAt, lastDate, pendingDates, stocks: stocks.length, carried, missing, noFlow, scales };
}

export function readForeignList(): Promise<ForeignList | null> {
  return redis.get<ForeignList>(LIST_KEY);
}

export function readForeignSeries(ticker: string): Promise<ForeignSeries | null> {
  return redis.get<ForeignSeries>(seriesKey(ticker));
}

/**
 * 저장된 목록이 하나도 없을 때(첫 배포 직후, 30일 넘게 끊긴 뒤)만 화면 요청이 수집을 시작한다.
 * 10분에 한 번만 되게 잠가서, 동시에 여러 명이 열거나 네이버가 막혀도 요청이 쏟아지지 않는다.
 */
export async function collectIfEmpty(): Promise<ForeignList | null> {
  const lock = await redis.set(LOCK_KEY, Date.now(), { nx: true, ex: 600 });
  if (lock === null) return null;
  const report = await collectForeignOwnership();
  console.log("외국인 지분율 첫 수집:", JSON.stringify(report));
  return readForeignList();
}
