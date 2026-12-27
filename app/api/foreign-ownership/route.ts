import { NextRequest, NextResponse } from "next/server";
import { readForeignOwnership } from "@/lib/foreign-ownership";
import { ALL_STOCKS, KOSDAQ_TOP20, KOSPI_TOP20 } from "@/lib/types/foreign-ownership";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 목록(?market=)은 최근 2년, 종목 하나(?ticker=)는 2015년부터 전체 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const market = searchParams.get("market") || "all";
  const ticker = searchParams.get("ticker");

  let stocks = market === "kospi" ? KOSPI_TOP20 : market === "kosdaq" ? KOSDAQ_TOP20 : ALL_STOCKS;
  if (ticker) {
    stocks = stocks.filter((s) => s.ticker === ticker);
    if (stocks.length === 0) {
      return NextResponse.json({ stocks: [], message: "종목을 찾을 수 없습니다." });
    }
  }
  return NextResponse.json({ stocks: await readForeignOwnership(stocks, Boolean(ticker)) });
}
