/**
 * 개미 동향 화면용 읽기 (서버 전용).
 * 읽기 오류는 화면에 원문을 내보내지 않고 서버 로그에만 남긴다. 화면에는 어느 자료를 못 읽었는지만 알린다.
 *
 * 화면 확인용: ANT_TREND_LOCAL_FILE=자료.json npm run dev (Vercel 에서는 무시된다)
 */
import { antTrendDb } from "./supabase";
import type { FundsDailyRow, MarketDailyRow, SummaryRow } from "./types";

export interface SourceRow {
  id: string;
  kind: string;
  name: string;
  resolved_title: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_count: number | null;
}

export interface RunRow {
  job: string;
  started_at: string;
  ok: boolean | null;
  detail: {
    errors?: string[];
    notes?: Record<string, string>;
    fundsSource?: string;
    creditSource?: string;
    freesisFundsError?: string;
    boards?: Record<string, { total24h: number; saved: number; complete: boolean; oldest: string | null }>;
  } | null;
}

interface LocalFile {
  market: MarketDailyRow[];
  funds: FundsDailyRow[];
  summary: SummaryRow[];
  sources: SourceRow[];
  runs: RunRow[];
}

async function localFile(): Promise<LocalFile | null> {
  const path = process.env.ANT_TREND_LOCAL_FILE;
  if (!path || process.env.VERCEL) return null;
  const { readFile } = await import("node:fs/promises");
  return JSON.parse(await readFile(path, "utf-8")) as LocalFile;
}

type Res<T> = { data: T[] | null; error: { message: string } | null };

async function read<T>(name: string, q: PromiseLike<Res<T>>): Promise<T[] | null> {
  try {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data ?? [];
  } catch (e) {
    console.error(`[ant-trend] ${name} 읽기 실패:`, e instanceof Error ? e.message : e);
    return null;
  }
}

/** null = 못 읽음, [] = 아직 자료 없음. 날짜 오름차순 */
export interface TrendData {
  market: (MarketDailyRow & { updated_at: string })[] | null;
  funds: FundsDailyRow[] | null;
  /** 댓글이 나뉜 가장 최근 날 */
  mood: SummaryRow | null;
}

export async function loadTrend(): Promise<TrendData> {
  const f = await localFile();
  if (f) {
    return {
      market: f.market as TrendData["market"],
      funds: f.funds,
      mood: [...f.summary].reverse().find((s) => s.total_comments > 0) ?? null,
    };
  }
  const db = antTrendDb();
  if (!db) {
    console.error("[ant-trend] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 없음");
    return { market: null, funds: null, mood: null };
  }
  const [market, funds, mood] = await Promise.all([
    read<MarketDailyRow & { updated_at: string }>(
      "시장",
      db.from("ant_market_daily").select("*").order("date", { ascending: false }).limit(400),
    ),
    read<FundsDailyRow>("자금", db.from("ant_funds_daily").select("*").order("date", { ascending: false }).limit(130)),
    read<SummaryRow>(
      "댓글 요약",
      db.from("ant_daily_summary").select("*").gt("total_comments", 0).order("date", { ascending: false }).limit(1),
    ),
  ]);
  return { market: market?.reverse() ?? null, funds: funds?.reverse() ?? null, mood: mood?.[0] ?? null };
}

export async function loadStatus(): Promise<{ sources: SourceRow[] | null; runs: RunRow[] | null }> {
  const f = await localFile();
  if (f) return { sources: f.sources, runs: [...f.runs].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 14) };
  const db = antTrendDb();
  if (!db) return { sources: null, runs: null };
  const [sources, runs] = await Promise.all([
    read<SourceRow>(
      "출처",
      db.from("ant_sources").select("id,kind,name,resolved_title,last_run_at,last_status,last_error,last_count").order("id"),
    ),
    read<RunRow>("실행 기록", db.from("ant_runs").select("job,started_at,ok,detail").order("started_at", { ascending: false }).limit(14)),
  ]);
  return { sources, runs };
}
