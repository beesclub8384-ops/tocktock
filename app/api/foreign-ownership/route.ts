import { NextRequest, NextResponse } from "next/server";
import { collectIfEmpty, readForeignList, readForeignSeries } from "@/lib/foreign-ownership";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" };
const CACHE = { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" };

/** 인자 없음 = 목록(종목별 요약), ?ticker= 한 종목의 2015년부터 일별 값 */
export async function GET(request: NextRequest) {
  const ticker = request.nextUrl.searchParams.get("ticker");
  try {
    if (ticker !== null) {
      if (!/^[0-9A-Z]{6}$/.test(ticker)) return NextResponse.json({ error: "종목코드 형식이 올바르지 않습니다." }, { status: 400, headers: NO_STORE });
      const series = await readForeignSeries(ticker);
      if (!series) return NextResponse.json({ error: "이 화면에서 다루지 않는 종목입니다." }, { status: 404, headers: NO_STORE });
      return NextResponse.json(series, { headers: CACHE });
    }
    const list = (await readForeignList()) ?? (await collectIfEmpty());
    if (!list) return NextResponse.json({ error: "자료를 모으는 중입니다. 잠시 뒤 다시 열어 주세요." }, { status: 503, headers: NO_STORE });
    return NextResponse.json(list, { headers: CACHE });
  } catch (e) {
    console.error("외국인 지분율 응답 실패:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "자료를 불러오지 못했습니다." }, { status: 503, headers: NO_STORE });
  }
}
