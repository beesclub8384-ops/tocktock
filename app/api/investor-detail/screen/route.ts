/**
 * 투신·사모·외국인 동시 순매수 종목 (읽기 전용)
 *   /api/investor-detail/screen?days=1|5|20
 * 금액은 백만원, 등락률은 %. 거르지 않은 전체를 돌려준다.
 */
import { NextResponse } from "next/server";
import { runScreen } from "@/lib/investor-detail-screen";
import { parsePeriod } from "@/lib/joint-buying";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const period = parsePeriod(new URL(request.url).searchParams.get("days"));
  try {
    const result = await runScreen(period);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "s-maxage=600" },
    });
  } catch (e) {
    console.error("[investor-detail/screen]", e);
    return NextResponse.json({ error: "자료를 불러오지 못했습니다" }, { status: 500 });
  }
}
