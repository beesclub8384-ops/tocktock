/**
 * 투자자 세부 동향의 모자란 과거 채우기 cron — 평일 밤 KST 23시대 (UTC 14시).
 * 매일 수집(21시대 대형주, 22시대 중소형주)이 끝난 뒤에 돈다. 동작은 lib/investor-detail-backfill.ts.
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { runInvestorDetailBackfill } from "@/lib/investor-detail-backfill";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const LOCK_KEY = "lock:cron:investor-detail-backfill";

export async function GET(request: Request) {
  const t0 = Date.now();
  if (
    process.env.CRON_SECRET &&
    request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const locked = await redis.set(LOCK_KEY, "1", { ex: 600, nx: true });
  if (!locked) return NextResponse.json({ message: "이미 실행 중 (lock)" });
  try {
    return NextResponse.json({ success: true, status: await runInvestorDetailBackfill(t0) });
  } catch (error) {
    console.error("[investor-detail-backfill] 치명적 에러:", error);
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  } finally {
    await redis.del(LOCK_KEY).catch(() => {});
  }
}
