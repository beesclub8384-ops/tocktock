/**
 * 투자자 세부 동향 — 모자란 과거 채우기 (cron investor-detail-backfill, 월~토 밤 23시대).
 *
 * 매일 수집은 "지금 목록에 있는 종목"의 최근 30거래일만 받는다. 그래서
 *  - 목록에서 빠진 지 4주가 넘은 종목은 자료가 멈추고 (4주까지는 중소형주 수집이 받는다. loadMidUniverse)
 *  - 새로 들어온 종목은 과거가 30일뿐이다 (88종목).
 * 여기서 ① 멈춘 종목을 이어 받고 ② 과거가 짧은 종목과 사용자가 찾아본 종목을 HISTORY_START 까지 채운다.
 * KIS 가 저녁(15:40~24:00)에만 받아 주므로 그 시간에만 돈다. 시간이 모자라면 남은 것은 다음 날 이어서 한다.
 */
import { redis } from "@/lib/redis";
import { getKisToken } from "@/lib/kis-client";
import { requireDb } from "@/lib/ant-trend/supabase";
import { fetchInvestorDetailPage, kstTodayYmd, prevYmd, toInvestorDetailDbRow } from "@/lib/investor-detail";
import { loadCodesOn, loadTradingDates } from "@/lib/investor-flow-store";
import { HISTORY_START, kstDate } from "@/lib/investor-flow-core";

const REQUEST_KEY = "investor-detail:requested";
/** 아직 채우지 못한, 찾아본 종목의 상한. 저장 공간(무료 500MB)과 매일 수집 시간을 지키려는 것 */
const REQUEST_MAX = 150;
const DONE_KEY = "investor-detail:backfill-done";
const STATUS_KEY = "investor-detail:backfill-status";
const WORKERS = 4;
const SLEEP_MS = 60;
const STOP_MS = 240_000;
/** 한 번에 30거래일이 온다. 3년이면 약 26번 */
const MAX_PAGES = 40;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 과거를 모으지 않는 종목을 차례에 올린다. 올라 있으면 true */
export async function requestBackfill(code: string): Promise<boolean> {
  if (await redis.sismember(REQUEST_KEY, code)) return true;
  if ((await redis.scard(REQUEST_KEY)) >= REQUEST_MAX) return false;
  await redis.sadd(REQUEST_KEY, code);
  return true;
}

async function firstStoredDate(code: string): Promise<string | null> {
  const { data, error } = await requireDb()
    .from("investor_detail_daily")
    .select("date")
    .eq("code", code)
    .order("date", { ascending: true })
    .limit(1);
  if (error) throw new Error(`Supabase 읽기 실패: ${error.message}`);
  return (data?.[0]?.date as string | undefined) ?? null;
}

/** 한 번(30거래일) 받아 저장한다 */
async function savePage(code: string, endYmd: string, token: string) {
  const get = () => fetchInvestorDetailPage(code, endYmd, token);
  const days = await get().catch(async (e: unknown) => {
    if (e instanceof Error && e.message.includes("TIME LIMIT")) throw e;
    await sleep(1000);
    return get();
  });
  await sleep(SLEEP_MS);
  const rows = days.filter((d) => d.date >= HISTORY_START);
  if (rows.length > 0) {
    const { error } = await requireDb()
      .from("investor_detail_daily")
      .upsert(rows.map((d) => toInvestorDetailDbRow(code, d)), { onConflict: "code,date" });
    if (error) throw new Error(`Supabase 저장 실패: ${error.message}`);
  }
  return days;
}

export interface BackfillStatus {
  startedAt: string;
  durationMs: number;
  /** 멈췄던 종목 가운데 이어 받은 수 / 대상 */
  resumed: number;
  resumeTotal: number;
  /** 과거를 끝까지 채운 수 / 대상 */
  filled: number;
  fillTotal: number;
  rows: number;
  note?: string;
  failures: { code: string; error: string }[];
}

export async function runInvestorDetailBackfill(t0 = Date.now()): Promise<BackfillStatus> {
  const token = await getKisToken();
  const today = kstTodayYmd();
  const dates = await loadTradingDates(kstDate(-90), kstDate(-1));
  if (dates.length < 41) throw new Error(`최근 거래일이 너무 적음: ${dates.length}`);
  const at = (n: number) => loadCodesOn(dates[dates.length - n]);
  const [latest, w1, w3, w5, w8, first, requested, done] = await Promise.all([
    at(1), at(6), at(15), at(26), at(41),
    loadCodesOn(HISTORY_START),
    redis.smembers(REQUEST_KEY),
    redis.smembers(DONE_KEY),
  ]);
  // 찾아본 종목을 맨 앞에 둔다 (화면에서 "다음 평일 밤"이라고 안내하므로)
  const stored = new Set([...latest, ...w1, ...w3, ...w5, ...w8]);
  const known = new Set([...requested, ...stored]);
  const doneSet = new Set(done);
  const asked = new Set(requested.filter((c) => !doneSet.has(c)));
  const resume = [...stored].filter((c) => !latest.has(c));
  const fill = [...known].filter((c) => asked.has(c) || (!first.has(c) && !doneSet.has(c)));

  const failures: BackfillStatus["failures"] = [];
  let resumed = 0;
  let filled = 0;
  let rows = 0;
  let stop: string | null = null;

  const resumeJobs = resume.map((code) => ({
    code,
    run: async () => {
      rows += (await savePage(code, today, token)).length;
      resumed++;
    },
  }));
  const fillJobs = fill.map((code) => ({
    code,
    run: async () => {
      const from = await firstStoredDate(code);
      let end = from ? prevYmd(from.replace(/-/g, "")) : prevYmd(today);
      for (let i = 0; i < MAX_PAGES; i++) {
        if (Date.now() - t0 > STOP_MS) return; // 저장한 데까지는 남고, 내일 그 앞부터 잇는다
        const days = await savePage(code, end, token);
        rows += days.length;
        // 저장분도 없고 응답도 비었으면 상장일이 아니라 응답 이상일 수 있다. 끝난 것으로 치지 않는다
        if (days.length === 0 && !from && i === 0) throw new Error("빈 응답");
        // 30거래일이 안 되면 상장일까지 온 것이다
        if (days.length < 30 || days[0].date <= HISTORY_START) {
          await redis.sadd(DONE_KEY, code);
          await redis.srem(REQUEST_KEY, code); // 자리를 비운다. 이후에는 저장된 종목이라 매일 이어 받는다
          filled++;
          return;
        }
        end = prevYmd(days[0].date.replace(/-/g, ""));
      }
    },
  }));
  const jobs = [...fillJobs.filter((j) => asked.has(j.code)), ...resumeJobs, ...fillJobs.filter((j) => !asked.has(j.code))];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length && !stop && Date.now() - t0 < STOP_MS) {
      const job = jobs[next++];
      try {
        await job.run();
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        failures.push({ code: job.code, error });
        if (error.includes("TIME LIMIT")) stop = error;
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));

  const status: BackfillStatus = {
    startedAt: new Date(t0).toISOString(),
    durationMs: Date.now() - t0,
    resumed,
    resumeTotal: resume.length,
    filled,
    fillTotal: fill.length,
    rows,
    ...(stop ? { note: `조회 가능 시간이 아니라서 멈춤 (${stop})` } : {}),
    failures: failures.slice(0, 20),
  };
  await redis.set(STATUS_KEY, status, { ex: 14 * 24 * 3600 });
  const line = `[investor-detail-backfill] 이어 받기 ${resumed}/${resume.length}, 과거 채우기 ${filled}/${fill.length}, ${rows}행, ${(status.durationMs / 1000).toFixed(0)}s`;
  if (failures.length > 0) console.error(line, failures.slice(0, 5));
  else console.log(line);
  return status;
}
