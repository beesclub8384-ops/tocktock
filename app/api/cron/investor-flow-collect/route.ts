/**
 * 투자자 동향 자동 수집 cron — 매일 새벽 KST 06시대 (UTC 21:30 전날).
 *
 *  1) Redis에서 추적 종목 약 500개 로드 (없으면 자동 계산)
 *  2) 종목마다 KIS 최근 30거래일을 받아 archive에 합치고, 빠진 날은 Supabase에서 채운다
 *  3) 결과를 investor-flow:collect-status 에 남긴다 (못 한 종목 수 포함)
 * 수집 방식은 lib/investor-flow-collect.ts.
 */

import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { fetchKisInvestorTrend, getKisToken } from "@/lib/kis-client";
import {
  ARCHIVE_START_DATE,
  readArchiveStrict,
  saveArchive,
} from "@/lib/investor-flow-archive";
import {
  detailRowToArchive,
  runInvestorFlowCollect,
  type DetailDbRow,
} from "@/lib/investor-flow-collect";
import { requireDb } from "@/lib/ant-trend/supabase";
import { loadStockUniverse } from "@/lib/stock-universe";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const LOCK_KEY = "lock:cron:investor-flow-collect";
const LOCK_TTL_SEC = 600;
const STATUS_KEY = "investor-flow:collect-status";

async function loadBackfill(code: string, beforeDate: string) {
  const { data, error } = await requireDb()
    .from("investor_detail_daily")
    .select(
      "date,close,foreign_qty,foreign_amt,institution_qty,institution_amt,individual_qty,individual_amt"
    )
    .eq("code", code)
    .gte("date", ARCHIVE_START_DATE)
    .lt("date", beforeDate)
    // 한 번에 최대 1,000행이 오므로 최근 것부터 받는다
    .order("date", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Supabase 읽기 실패: ${error.message}`);
  return ((data ?? []) as DetailDbRow[]).map(detailRowToArchive);
}

export async function GET(request: Request) {
  if (
    process.env.CRON_SECRET &&
    request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const requestedAt = Date.now();
  const locked = await redis.set(LOCK_KEY, "1", { ex: LOCK_TTL_SEC, nx: true });
  if (!locked) {
    return NextResponse.json({ message: "이미 실행 중 (lock)" });
  }

  try {
    const universe = await loadStockUniverse();
    const token = await getKisToken();
    const result = await runInvestorFlowCollect(universe.symbols, {
      fetchTrend: (code) => fetchKisInvestorTrend(code, token),
      readArchive: readArchiveStrict,
      saveArchive,
      loadBackfill,
      startedAt: requestedAt,
    });
    const status = { ...result, universeRecomputed: universe.recomputed };
    await redis.set(STATUS_KEY, status, { ex: 14 * 24 * 3600 });

    const line = `[investor-flow-collect] ${result.successCount}/${result.symbolsTotal} 성공, 실패 ${result.failureCount}, 시작 못 한 종목 ${result.skippedByTime}, +${result.newRowsTotal}행, 빈 날 ${result.backfilledRowsTotal}행 채움, 최신 ${result.latestDate}, ${(result.durationMs / 1000).toFixed(1)}s`;
    // 빠진 종목이 있으면 오류 기록에 남겨 눈에 띄게 한다
    if (result.failureCount > 0 || result.skippedByTime > 0 || result.backfillFailureCount > 0) {
      console.error(line, result.failures.slice(0, 5), result.backfillError);
    } else {
      console.log(line);
    }

    return NextResponse.json({ success: true, status });
  } catch (error) {
    console.error("[investor-flow-collect] 치명적 에러:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  } finally {
    await redis.del(LOCK_KEY).catch(() => {});
  }
}
