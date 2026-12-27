/**
 * 예약 작업 결과 확인 창구 — 읽기 전용, 미리보기 배포 전용 (운영에서는 404).
 * 이 브랜치(check-readonly)는 master 에 합치지 않는다.
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { isStatusLog, STATUS_LOG_KEY } from "@/lib/observatory-status-log";

export const dynamic = "force-dynamic";

export async function GET() {
  if (process.env.VERCEL_ENV === "production") return new NextResponse(null, { status: 404 });
  const [log, runs, flow] = await Promise.all([
    redis.get<unknown>(STATUS_LOG_KEY),
    redis.get<unknown[]>("observatory:cron-runs"),
    redis.get<unknown>("investor-flow:collect-status"),
  ]);
  return NextResponse.json({
    now: new Date().toISOString(),
    statusLog:
      log === null
        ? null
        : isStatusLog(log)
          ? { baselineAt: log.baselineAt, checkedAt: log.checkedAt, current: log.current, changes: log.changes.slice(-20) }
          : "형식이 다름",
    lastObservatoryRun: Array.isArray(runs) ? runs.at(-1) : null,
    investorFlow: flow,
  });
}
