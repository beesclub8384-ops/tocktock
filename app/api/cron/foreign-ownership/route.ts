import { NextResponse } from "next/server";
import { collectForeignOwnership } from "@/lib/foreign-ownership";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * 외국인 지분율 수집 cron — 평일 21:00 KST(12:00 UTC) 이후 하루 한 번. Vercel Cron 은 GET 으로 호출한다.
 * 실패하면 앞서 저장한 값을 그대로 두고 500 으로 응답한다(실패가 성공으로 보이지 않게).
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const meta = await collectForeignOwnership();
    console.log("외국인 지분율 수집:", JSON.stringify(meta));
    return NextResponse.json({ success: true, ...meta });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("외국인 지분율 수집 실패:", error);
    return NextResponse.json({ success: false, error }, { status: 500 });
  }
}
