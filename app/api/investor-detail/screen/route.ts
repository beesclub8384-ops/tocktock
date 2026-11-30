/**
 * 투신·사모·외국인 동시 순매수 종목 (읽기 전용)
 *   /api/investor-detail/screen?days=1|5|20
 * 금액은 억원, 등락률은 %.
 */
import { NextResponse } from "next/server";
import { runScreen, SCREEN_PERIODS, type ScreenPeriod } from "@/lib/investor-detail-screen";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const raw = Number(new URL(request.url).searchParams.get("days") ?? "5");
  const period = (SCREEN_PERIODS as readonly number[]).includes(raw) ? (raw as ScreenPeriod) : 5;
  try {
    const result = await runScreen(period);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "s-maxage=600, stale-while-revalidate=3600" },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
