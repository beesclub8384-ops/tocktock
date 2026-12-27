import { NextResponse } from "next/server";
import { isTrendBuySymbol } from "@/lib/trend-buy";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface YahooChart {
  chart?: {
    result?: {
      meta: { gmtoffset?: number };
      timestamp?: number[];
      indicators: { quote: { close?: (number | null)[] }[] };
    }[];
  };
}

/** 차트용 일별 종가 [날짜, 종가][] — 야후, 분할 반영. 비밀번호는 proxy.ts 가 확인한다 */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = decodeURIComponent((await params).symbol).toUpperCase();
  if (!isTrendBuySymbol(symbol)) return NextResponse.json({ error: "종목 기호가 올바르지 않습니다" }, { status: 400 });
  const yahoo = /\.(KS|KQ)$/.test(symbol) ? symbol : symbol.replace(".", "-");
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahoo)}?period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=1d`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`야후 응답 ${res.status}`);
    const r = ((await res.json()) as YahooChart).chart?.result?.[0];
    if (!r?.timestamp) throw new Error("가격이 비어 있음");
    const off = r.meta.gmtoffset ?? 0;
    const close = r.indicators.quote[0]?.close ?? [];
    const byDay = new Map<string, number>();
    r.timestamp.forEach((ts, i) => {
      const c = close[i];
      if (c != null && c > 0) byDay.set(new Date((ts + off) * 1000).toISOString().slice(0, 10), Number(c.toPrecision(7)));
    });
    return NextResponse.json({ symbol, prices: [...byDay.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)) }, { headers: { "Cache-Control": "private, max-age=1800" } });
  } catch (e) {
    console.error("trend-buy prices", symbol, e);
    return NextResponse.json({ error: "가격을 받지 못했습니다" }, { status: 502 });
  }
}
