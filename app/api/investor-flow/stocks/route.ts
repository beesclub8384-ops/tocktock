/** 종목 찾기: /api/investor-flow/stocks?q=삼성 */
import { NextResponse } from "next/server";
import { searchStocks } from "@/lib/investor-flow-names";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 30);
  return NextResponse.json({ stocks: await searchStocks(q) });
}
