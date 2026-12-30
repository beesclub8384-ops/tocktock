/**
 * 외국인 지분율 수집·저장·읽기 (서버 전용). 계산 규칙은 lib/foreign-ownership-core.ts
 *
 * 출처: 지분율 = 네이버 siseJson 의 외국인소진율(%). 이름과 달리 한도 대비가 아니라 전체 주식 대비 값이다
 *       (2026-12-27 확인: 한도 49% 인 SK텔레콤 2026-04-27 값 38.92 ≒ 증권사 보고서 외국인지분율 38.97,
 *       큰 매도일의 변화폭도 전체 주식 수로 나눈 값과 맞음). 한도를 곱하지 말 것. 순매수 = Supabase investor_detail_daily(한국투자증권),
 *       종목 순위 = 네이버 시가총액 목록(보통주).
 * 키: foreign:v3:list = 목록 전체(한 번에 바뀐다), foreign:v2:series:{종목} = 2015년부터의 일별 값.
 */
import { redis } from "./redis.ts";
import { requireDb } from "./ant-trend/supabase.ts";
import { fetchAllListedStocks } from "./stock-universe.ts";
import { cleanSeries, idleSince, parseSiseJson, periodChange, sparkline, unsettledDates, type FlowRow, type RatioRow } from "./foreign-ownership-core.ts";
import { ALWAYS_SHOW, PERIODS, TOP_PER_MARKET, type ForeignList, type ForeignMarket, type ForeignSeries, type ForeignStockSummary, type PeriodChange, type PeriodKey } from "./types/foreign-ownership.ts";

const FULL_START = "20150101";
/** 수집이 며칠 끊겨도 앞선 값을 보여 준다. 오래됐는지는 화면이 updatedAt 으로 알린다 */
const TTL_SECONDS = 30 * 24 * 60 * 60;
const BATCH = 8;
const LIST_KEY = "foreign:v3:list";
const LOCK_KEY = "foreign:v2:lock";
const seriesKey = (t: string) => `foreign:v2:series:${t}`;

export interface CollectReport {
  updatedAt: string;
  lastDate: string;
  pendingDates: string[];
  stocks: number;
  carried: string[];
  missing: string[];
  noFlow: string[];
}

interface Target {
  ticker: string;
  name: string;
  market: ForeignMarket;
  rank: number | null;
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

async function fetchFlow(ticker: string): Promise<FlowRow[]> {
  const { data, error } = await requireDb()
    .from("investor_detail_daily")
    .select("date,foreign_qty,foreign_amt,institution_qty,individual_qty")
    .eq("code", ticker)
    .order("date", { ascending: false })
    .limit(1000)
    .abortSignal(AbortSignal.timeout(8_000)); // Supabase 한 번 응답 한도. 약 4년치
  if (error) throw new Error(`순매수 ${ticker} ${error.message}`);
  const rows = (data ?? []) as { date: string; foreign_qty: number; foreign_amt: number; institution_qty: number; individual_qty: number }[];
  return rows
    .map((r) => ({
      date: r.date,
      qty: Number(r.foreign_qty),
      amt: Number(r.foreign_amt),
      idle: r.foreign_qty !== null && !Number(r.foreign_qty) && r.institution_qty !== null && !Number(r.institution_qty) && r.individual_qty !== null && !Number(r.individual_qty),
    }))
    .reverse();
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
    return { targets: prev.stocks.map((s) => ({ ticker: s.ticker, name: s.name, market: s.market, rank: s.rank })), ranksFresh: false };
  }
  const keep = new Set(ALWAYS_SHOW);
  const targets = [kospi, kosdaq].flatMap((list) =>
    list
      .map((s, i) => ({ ticker: s.code, name: s.name, market: s.market, rank: i + 1 }))
      .filter((s) => s.rank <= TOP_PER_MARKET || keep.has(s.ticker))
  );
  return { targets, ranksFresh: true };
}

/** 전 종목을 받아 저장한다. 너무 적게 받으면 저장하지 않고 에러를 던진다(조용한 실패 방지) */
export async function collectForeignOwnership(): Promise<CollectReport> {
  const prev = await redis.get<ForeignList>(LIST_KEY).catch(() => null);
  const { targets, ranksFresh } = await pickTargets(prev);
  const got = new Map<string, { rows: RatioRow[]; flow: FlowRow[] }>();
  const noFlow: string[] = [];
  for (let i = 0; i < targets.length; i += BATCH) {
    await Promise.all(
      targets.slice(i, i + BATCH).map(async ({ ticker }) => {
        const [rows, flow] = await Promise.all([
          retry(() => fetchRatios(ticker)).catch((e: unknown) => {
            console.error("외국인 지분율 수집 실패:", ticker, e instanceof Error ? e.message : e);
            return null;
          }),
          // 읽기에 실패하면 이 종목은 못 받은 것으로 친다. 빈 순매수로 저장하면 급변일 표시와 오류값 거르기가 조용히 사라진다
          retry(() => fetchFlow(ticker)).catch((e: unknown) => {
            console.error("외국인 순매수 읽기 실패:", ticker, e instanceof Error ? e.message : e);
            return null;
          }),
        ]);
        if (flow?.length === 0) noFlow.push(ticker);
        if (rows && flow) got.set(ticker, { rows, flow });
      })
    );
  }
  if (got.size < targets.length * 0.7) throw new Error(`${targets.length}종목 중 ${got.size}개만 받아 저장하지 않았습니다`);
  if (noFlow.length > targets.length * 0.2) throw new Error(`순매수가 빈 종목이 ${noFlow.length}개라 저장하지 않았습니다`);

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
    const cleaned = cleanSeries(raw, g.flow);
    const { rows, odd, removed } = cleaned;
    const last = rows[rows.length - 1];
    stocks.push({
      ticker: t.ticker,
      name: t.name,
      market: t.market,
      rank: t.rank,
      date: last.date,
      ratio: last.ratio,
      idleSince: idleSince(g.flow),
      changes: Object.fromEntries(PERIODS.map((p) => [p.key, periodChange(cleaned, g.flow, p.key)])) as Record<PeriodKey, PeriodChange | null>,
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
  return { updatedAt, lastDate, pendingDates, stocks: stocks.length, carried, missing, noFlow };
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
  const report = await collectForeignOwnership().catch(async (e: unknown) => {
    await redis.set(LOCK_KEY, Date.now(), { ex: 60 }); // 실패했으면 1분 뒤 다시 해 볼 수 있게 한다
    throw e;
  });
  console.log("외국인 지분율 첫 수집:", JSON.stringify(report));
  return readForeignList();
}
