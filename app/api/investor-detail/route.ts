/**
 * 투자자 세부 동향 조회 (읽기 전용)
 *  - /api/investor-detail            → 마지막 수집 상태 (중소형주 mid, 대형주 large)
 *  - /api/investor-detail?code=005930 → 해당 종목의 최근 순매수 (&days=1~120, 기본 30 · 최신 먼저 · 금액 = 백만원)
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import {
  INVESTOR_DETAIL_STATUS_KEY,
  INVESTOR_DETAIL_STATUS_LARGE_KEY,
  INVESTOR_DETAIL_MAX_DAYS,
  loadInvestorDetailDays,
} from "@/lib/investor-detail";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (!code) {
    const [mid, large] = await Promise.all([
      redis.get(INVESTOR_DETAIL_STATUS_KEY),
      redis.get(INVESTOR_DETAIL_STATUS_LARGE_KEY),
    ]);
    return NextResponse.json({ status: { mid: mid ?? null, large: large ?? null } });
  }
  if (!/^[0-9A-Z]{6}$/.test(code)) {
    return NextResponse.json({ error: "code는 6자리 종목코드" }, { status: 400 });
  }
  const n = Math.trunc(Number(params.get("days") ?? "30"));
  const limit = Number.isFinite(n) && n >= 1 ? Math.min(n, INVESTOR_DETAIL_MAX_DAYS) : 30;
  try {
    const days = await loadInvestorDetailDays(code, limit);
    if (days.length === 0) return NextResponse.json({ error: "저장된 데이터 없음", code }, { status: 404 });
    return NextResponse.json({ code, unit: "백만원", days });
  } catch (e) {
    console.error("[investor-detail]", e);
    return NextResponse.json({ error: "자료를 불러오지 못했습니다" }, { status: 500 });
  }
}
