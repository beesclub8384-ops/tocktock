import { NextResponse } from "next/server";
import { getCachedCreditPageData, PartialCreditDataError } from "@/lib/credit-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };

/** 빚투 화면 자료. 온전한 응답만 저장하고, 일부만 받은 응답과 오류는 저장하지 않는다 */
export async function GET() {
  try {
    const data = await getCachedCreditPageData();
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=3600" },
    });
  } catch (e) {
    console.error("[credit] 온전한 자료를 만들지 못함:", e);
    if (e instanceof PartialCreditDataError) return NextResponse.json(e.data, { headers: NO_STORE });
    return NextResponse.json({ error: "신용융자 자료를 불러오지 못했습니다." }, { status: 503, headers: NO_STORE });
  }
}
