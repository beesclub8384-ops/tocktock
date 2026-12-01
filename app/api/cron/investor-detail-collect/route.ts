/**
 * 투자자 세부 동향(외국인·투신·사모 등) 수집 cron — 중소형주(기존 추적 종목).
 * 평일 저녁 KST 22시대 (UTC 13시, 월~금).
 * ⚠ FHPTJ04160001 은 KST 00:00~15:40 에 "TIME LIMIT" 로 거절된다 (2026-12-01 첫 실행에서 확인).
 *
 * 기존 추적 종목 목록(stock-universe)을 읽기만 한다. 동작은 lib/investor-detail-collect.ts.
 * Redis: investor-detail:{종목코드}, 상태 investor-detail:collect-status
 * 대형주는 /api/cron/investor-detail-collect-large 가 따로 수집한다.
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { peekStockUniverse } from "@/lib/stock-universe";
import { INVESTOR_DETAIL_STATUS_KEY } from "@/lib/investor-detail";
import { runInvestorDetailCollect } from "@/lib/investor-detail-collect";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const LOCK_KEY = "lock:cron:investor-detail-collect";

export async function GET(request: Request) {
  if (
    process.env.CRON_SECRET &&
    request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const locked = await redis.set(LOCK_KEY, "1", { ex: 600, nx: true });
  if (!locked) return NextResponse.json({ message: "이미 실행 중 (lock)" });

  try {
    const { symbols } = await peekStockUniverse();
    const status = await runInvestorDetailCollect({
      label: "mid",
      symbols,
      statusKey: INVESTOR_DETAIL_STATUS_KEY,
    });
    return NextResponse.json({ success: true, status });
  } catch (error) {
    console.error("[investor-detail-collect] 치명적 에러:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  } finally {
    await redis.del(LOCK_KEY).catch(() => {});
  }
}
