import { gunzipSync } from "node:zlib";
import { NextResponse } from "next/server";
import { decodeBars, type BarsFile, type DayRow } from "@/lib/candles";
import { readBars } from "@/lib/price-history";
import { getTrendBuyDetail, parseTrendBuySymbol, type TrendBuyDetail } from "@/lib/trend-buy";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface YahooChart {
  chart?: {
    result?: {
      meta: { exchangeTimezoneName?: string };
      timestamp?: number[];
      indicators: { quote: Partial<Record<"open" | "high" | "low" | "close" | "volume", (number | null)[]>>[] };
    }[];
  };
}

/** 보관함 일봉(거래소·대조 자료) + 그 뒤 며칠 */
async function stored(d: TrendBuyDetail): Promise<DayRow[]> {
  const us = d.market === "US";
  const code = us ? d.symbol.replace(".", "-") : d.symbol.slice(0, 6);
  const local = process.env.TREND_BUY_LOCAL_BARS; // 개발용: 일봉 파일을 모아 둔 폴더 (운영에서는 무시)
  const raw = local && !process.env.VERCEL ? await (await import("node:fs/promises")).readFile(`${local}/${code}.json.gz`) : await readBars(us ? "US" : "KR", code);
  if (!raw) throw new Error("보관함에 일봉이 없음");
  const file = JSON.parse(gunzipSync(raw).toString("utf-8")) as BarsFile;
  const { k, asof, tail } = d.bars!;
  let days = decodeBars(file, k, d.start);
  const last = days[days.length - 1];
  if (!last || last[0] < asof) throw new Error("보관함과 계산의 기준이 다름");
  if (last[0] > asof) {
    // 계산한 뒤에 보관함이 새로 만들어졌다. 그사이의 분할이 파일에 들어가 있을 수 있어, 둘 다 가진 가장 늦은 날의 종가로 눈금을 맞춘다
    days = decodeBars(file, 1, d.start);
    const by = new Map(days.map((x) => [x[0], x[4]]));
    const both = [...tail].reverse().filter((t) => by.has(t[0]));
    // 확정된 날을 먼저 쓴다. 잠정값밖에 없으면 확정값과 조금 다른 것은 분할이 아니므로 넉넉히 본다
    const sure = both.find((t) => t[6] === 1);
    const same = sure ?? both[0] ?? (d.price && by.has(d.date) ? ([d.date, 0, 0, 0, d.price] as const) : undefined);
    if (!same) throw new Error("보관함과 계산에 겹치는 날이 없음");
    const more = same[4] / by.get(same[0])!;
    if (Math.abs(more - 1) > (sure ? 0.002 : 0.015)) days = decodeBars(file, more, d.start);
  }
  return [...days, ...tail.filter((t) => t[0] > last[0])];
}

/** 야후 일봉. 계산할 때 뺀 날은 빼고 이어 붙인 비율도 똑같이 곱한다 (선과 가격의 기준이 같아야 한다) */
async function yahoo(d: TrendBuyDetail): Promise<DayRow[]> {
  const code = /\.(KS|KQ)$/.test(d.symbol) ? d.symbol : d.symbol.replace(".", "-");
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}?period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=1d`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`야후 응답 ${res.status}`);
  const r = ((await res.json()) as YahooChart).chart?.result?.[0];
  if (!r?.timestamp) throw new Error("가격이 비어 있음");
  // 서머타임 때문에 고정된 시차를 더하면 옛 날짜가 하루 밀린다. 거래소 시간대로 날짜를 구한다
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: r.meta.exchangeTimezoneName ?? (d.market === "US" ? "America/New_York" : "Asia/Seoul") });
  const q = r.indicators.quote[0] ?? {};
  const cut = new Set(d.cut ?? []);
  const by = new Map<string, DayRow>();
  r.timestamp.forEach((ts, i) => {
    const day = fmt.format(new Date(ts * 1000));
    const [o, h, l, c, v] = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i], q.volume?.[i]];
    if (!c || !(c > 0) || !v || day < d.start || day > d.date || cut.has(day)) return;
    const f = (d.fix ?? []).reduce((a, [until, k]) => (day < until ? a * k : a), 1);
    const open = o && o > 0 && !(d.market === "US" && day < "1992-06-15") ? o : null;
    const top = Math.max(h && h > 0 ? h : c, open ?? c, c);
    const low = Math.min(l && l > 0 ? l : c, open ?? c, c);
    const p = (x: number) => Number((x * f).toPrecision(8));
    by.set(day, [day, open === null ? null : p(open), p(top), p(low), p(c), Math.round(v / f), 1]);
  });
  const days = [...by.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const last = days[days.length - 1];
  if (!last || d.price === null) throw new Error("가격이 비어 있음");
  // 계산한 뒤에 분할이 있었으면 야후 값의 눈금이 통째로 바뀐다. 계산한 날의 종가에 맞춘다
  const f = d.price / last[4];
  if (Math.abs(f - 1) <= 0.01) return days;
  return days.map(([day, o, h, l, c, v, x]) => [day, o === null ? null : o * f, h * f, l * f, c * f, Math.round(v / f), x]);
}

/** 차트용 일봉. 주봉·월봉은 화면이 이 일봉을 묶어서 만든다(lib/candles.ts). 비밀번호는 proxy.ts 가 확인한다 */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = parseTrendBuySymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ error: "종목 기호가 올바르지 않습니다" }, { status: 400 });
  try {
    const found = await getTrendBuyDetail(symbol);
    if (!found) return NextResponse.json({ error: "없는 종목입니다" }, { status: 404 });
    const d = found.detail;
    let days: DayRow[] | null = null;
    let backup = false;
    if (d.src === "stored" && d.bars) {
      days = await stored(d).catch((e) => {
        console.error("trend-buy candles 보관함", symbol, e instanceof Error ? e.message : e);
        return null;
      });
      backup = days === null; // 보관함을 못 읽으면 야후로 그리되 화면에 적는다
    }
    days ??= await yahoo(d);
    if (days.length < 2) throw new Error("가격이 비어 있음");
    return NextResponse.json({ symbol, days, backup }, { headers: { "Cache-Control": "private, max-age=600" } });
  } catch (e) {
    console.error("trend-buy candles", symbol, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "가격을 받지 못했습니다" }, { status: 502 });
  }
}
