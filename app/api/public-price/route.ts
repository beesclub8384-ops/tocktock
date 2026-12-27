import { NextRequest, NextResponse } from "next/server";

// 연구용(미리보기 전용): 공공데이터포털 「금융위원회_주식시세정보」를 작은 범위로 확인한다. 조회만 하며 저장하지 않는다.
// 자료의 성격(2020-01-02 부터, 상장폐지 종목 포함)은 docs/predict/00b_과거자료_출처확정.md 참고.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const API = "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3";

export async function GET(request: NextRequest) {
  if (process.env.VERCEL_ENV !== "preview") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const key = process.env.DATA_GO_KR_API_KEY?.trim();
  if (!key) return NextResponse.json({ error: "DATA_GO_KR_API_KEY 없음" }, { status: 500 });

  const q = request.nextUrl.searchParams;
  const date = q.get("date") ?? "";
  if (!/^\d{8}$/.test(date)) return NextResponse.json({ error: "date=YYYYMMDD" }, { status: 400 });
  const codes = (q.get("codes") ?? "").split(",").filter(Boolean);

  try {
    const params = new URLSearchParams({ basDt: date, numOfRows: "5000", pageNo: "1", resultType: "json" });
    const res = await fetch(`${API}?${params}&serviceKey=${encodeURIComponent(key)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(40_000),
    });
    const text = await res.text();
    let body: { totalCount?: number; items?: { item?: Record<string, string>[] } } | undefined;
    try {
      const j = JSON.parse(text);
      if (j.response?.header?.resultCode === "00") body = j.response.body;
    } catch {
      // 아래에서 원문 앞부분을 돌려준다
    }
    if (!body) {
      const message = text.split(key).join("[가림]").split(encodeURIComponent(key)).join("[가림]").slice(0, 300);
      return NextResponse.json({ date, upstreamStatus: res.status, message }, { status: 502 });
    }
    const items = body.items?.item ?? [];
    const markets: Record<string, number> = {};
    for (const it of items) markets[it.mrktCtg] = (markets[it.mrktCtg] ?? 0) + 1;
    return NextResponse.json({
      date,
      totalCount: Number(body.totalCount),
      received: items.length,
      markets,
      picked: items.filter((it) => codes.includes(it.srtnCd)),
    });
  } catch (e) {
    return NextResponse.json({ date, error: `호출 실패: ${e instanceof Error ? e.name : "unknown"}` }, { status: 502 });
  }
}
