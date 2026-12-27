import { NextResponse } from "next/server";
import { collectForeignOwnership } from "@/lib/foreign-ownership";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 외국인 지분율 수집 cron — 평일 밤(14:00 UTC = 23시대 KST, 순매수 수집이 끝난 뒤)과 아침(foreign-ownership-morning, 09시대 KST).
 * 네이버가 그날 지분율을 늦게 확정해서 두 번 돈다. Vercel Cron 은 GET 으로 호출한다.
 * 실패하면 앞서 저장한 값을 그대로 두고 500 으로 응답한다(실패가 성공으로 보이지 않게).
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const report = await collectForeignOwnership();
    console.log("외국인 지분율 수집:", JSON.stringify(report));
    return NextResponse.json({ success: true, ...report });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("외국인 지분율 수집 실패:", error);
    return NextResponse.json({ success: false, error }, { status: 500 });
  }
}
