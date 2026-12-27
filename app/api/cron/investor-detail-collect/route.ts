/**
 * 투자자 세부 동향(외국인·투신·사모 등) 수집 cron — 중소형주(기존 추적 종목).
 * 월~토 저녁 KST 22시대 (UTC 13시. 토요일은 금요일 자료를 받는다).
 * ⚠ FHPTJ04160001 은 KST 00:00~15:40 에 "TIME LIMIT" 로 거절된다 (2026-12-01 첫 실행에서 확인).
 *
 * 기존 추적 종목 목록(stock-universe)은 읽기만 하고, 최근 4주 안에 목록에서 빠진 종목도 함께 받는다
 * (lib/investor-detail-universe.ts loadMidUniverse). 동작은 lib/investor-detail-collect.ts.
 * 저장: Supabase investor_detail_daily, 상태는 Redis investor-detail:collect-status
 * 대형주는 /api/cron/investor-detail-collect-large 가 따로 수집한다.
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { INVESTOR_DETAIL_STATUS_KEY } from "@/lib/investor-detail";
import { loadMidUniverse } from "@/lib/investor-detail-universe";
import { runInvestorDetailCollect } from "@/lib/investor-detail-collect";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const LOCK_KEY = "lock:cron:investor-detail-collect";

export async function GET(request: Request) {
  // 비밀키 설정이 빠졌을 때 열리지 않게 닫는다
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const locked = await redis.set(LOCK_KEY, "1", { ex: 600, nx: true });
  if (!locked) return NextResponse.json({ message: "이미 실행 중 (lock)" });

  try {
    const { symbols, note } = await loadMidUniverse();
    const status = await runInvestorDetailCollect({
      label: "mid",
      symbols,
      statusKey: INVESTOR_DETAIL_STATUS_KEY,
      note,
    });
    return NextResponse.json({ success: status.ok, status }, { status: status.ok ? 200 : 500 });
  } catch (error) {
    console.error("[investor-detail-collect] 치명적 에러:", error);
    return NextResponse.json(
      { success: false, error: "수집을 시작하지 못했습니다" },
      { status: 500 }
    );
  } finally {
    await redis.del(LOCK_KEY).catch(() => {});
  }
}
