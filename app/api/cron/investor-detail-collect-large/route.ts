/**
 * 투자자 세부 동향 수집 cron — 대형주(시총 1조원 이상).
 * 월~토 저녁 KST 21시대 (UTC 12시. 토요일은 금요일 자료를 받는다). 중소형주 수집(22시대)과 시간대를 나눠
 * KIS 호출 한도가 겹치지 않게 한다.
 * ⚠ FHPTJ04160001 은 KST 00:00~15:40 에 "TIME LIMIT" 로 거절된다 (2026-12-01 첫 실행에서 확인).
 *   그래서 아침이 아니라 저녁, 자정 전에 돌린다.
 *
 * 종목 목록: lib/investor-detail-universe.ts (7일마다 갱신, 실패 시 예전 목록 사용)
 * 저장: Supabase investor_detail_daily, 상태는 Redis investor-detail:collect-status-large
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { INVESTOR_DETAIL_STATUS_LARGE_KEY } from "@/lib/investor-detail";
import { loadLargeCapUniverse } from "@/lib/investor-detail-universe";
import { runInvestorDetailCollect } from "@/lib/investor-detail-collect";
import { peekStockUniverse } from "@/lib/stock-universe";
import { ALWAYS_SHOW } from "@/lib/types/foreign-ownership";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const LOCK_KEY = "lock:cron:investor-detail-collect-large";

export async function GET(request: Request) {
  // 비밀키 설정이 빠졌을 때 열리지 않게 닫는다
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const locked = await redis.set(LOCK_KEY, "1", { ex: 600, nx: true });
  if (!locked) return NextResponse.json({ message: "이미 실행 중 (lock)" });

  try {
    const uni = await loadLargeCapUniverse();
    // 외국인 지분율 화면이 늘 보여 주는 종목은 시총이 줄어 두 목록에서 모두 빠져도 순매수를 이어서 모은다 (엔켐이 2026-12-10 에 끊겼다)
    const mid = new Set((await peekStockUniverse()).symbols);
    const extra = ALWAYS_SHOW.filter((c) => !mid.has(c) && !uni.symbols.includes(c));
    const status = await runInvestorDetailCollect({
      label: "large",
      symbols: [...uni.symbols, ...extra],
      statusKey: INVESTOR_DETAIL_STATUS_LARGE_KEY,
      note: `대형주 ${uni.symbols.length}개(코스피 ${uni.kospi}, 코스닥 ${uni.kosdaq}) + 지분율 화면용 ${extra.length}개, 목록 계산 ${uni.computedAt}${uni.recomputed ? " (이번에 재계산)" : ""}${uni.note ? ` / ${uni.note}` : ""}`,
    });
    return NextResponse.json({ success: status.ok, status }, { status: status.ok ? 200 : 500 });
  } catch (error) {
    console.error("[investor-detail-collect-large] 치명적 에러:", error);
    return NextResponse.json(
      { success: false, error: "수집을 시작하지 못했습니다" },
      { status: 500 }
    );
  } finally {
    await redis.del(LOCK_KEY).catch(() => {});
  }
}
