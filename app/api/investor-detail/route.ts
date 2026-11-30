/**
 * 투자자 세부 동향 조회 (읽기 전용)
 *  - /api/investor-detail            → 마지막 수집 상태 (중소형주 mid, 대형주 large)
 *  - /api/investor-detail?code=005930 → 해당 종목 저장분 (수량 = 주, 금액 = 백만원)
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import {
  INVESTOR_DETAIL_STATUS_KEY,
  INVESTOR_DETAIL_STATUS_LARGE_KEY,
  loadInvestorDetail,
} from "@/lib/investor-detail";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const code = new URL(request.url).searchParams.get("code");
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
  const blob = await loadInvestorDetail(code);
  if (!blob) return NextResponse.json({ error: "저장된 데이터 없음", code }, { status: 404 });
  return NextResponse.json({ unit: { qty: "주", amt: "백만원" }, ...blob });
}
