import { redis } from "@/lib/redis";
import { ALL_STOCKS, type ForeignOwnershipEntry, type StockForeignData, type StockInfo } from "@/lib/types/foreign-ownership";

/**
 * 외국인 지분율 수집·저장 (네이버 siseJson 의 외국인소진율, 단위 %).
 *
 * 키: foreign:{종목} = 최근 2년(목록 화면용), foreign:full:{종목} = 2015년부터(종목 창의 "전체"),
 *     foreign:meta = 마지막 수집 정보. 목록에 전체 기간을 실으면 응답이 Vercel 한도(4.5MB)를 넘어 나눠 둔다.
 */
const FULL_START = "20150101";
const TTL_SECONDS = 4 * 24 * 60 * 60; // 금요일 밤 → 월요일 밤을 버틴다. 수집이 끊기면 만료되고 화면이 열릴 때 다시 받는다
const BATCH = 5;
const MIN_STOCKS = 30;
const META_KEY = "foreign:meta";
const recentKey = (t: string) => `foreign:${t}`;
const fullKey = (t: string) => `foreign:full:${t}`;

export interface ForeignMeta {
  updatedAt: string;
  /** 확정된 마지막 거래일 */
  lastDate: string;
  /** 아직 확정되지 않아 뺀 날 (없으면 null) */
  droppedDate: string | null;
  saved: number;
  /** 못 받았거나 거래가 끝난 종목 */
  missing: string[];
}

/** 한국 날짜 YYYY-MM-DD */
function kstDate(yearsAgo = 0): string {
  const d = new Date(Date.now() + 9 * 60 * 60 * 1000);
  d.setUTCFullYear(d.getUTCFullYear() - yearsAgo);
  return d.toISOString().slice(0, 10);
}

/** ['날짜','시가','고가','저가','종가','거래량','외국인소진율'] 다음 줄부터가 값 */
export function parseSiseJson(text: string): ForeignOwnershipEntry[] {
  const rows: unknown = JSON.parse(text.trim().replace(/'/g, '"'));
  if (!Array.isArray(rows)) return [];
  const out: ForeignOwnershipEntry[] = [];
  for (const row of rows.slice(1)) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const ymd = String(row[0]).trim();
    const ratio = Number(row[6]);
    if (!/^\d{8}$/.test(ymd) || row[6] === null || row[6] === "" || !Number.isFinite(ratio)) continue;
    out.push({ date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`, quantity: 0, ratio });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 네이버는 그날 지분율이 나오기 전까지 전날 값을 그대로 넣어 둔다(2026-12-24 는 39종목 모두 전날과 같았다).
 * 보통 날은 전날과 같은 종목이 많아야 20% 정도라, 80% 이상이 같으면 아직 확정 전으로 보고 그날을 뺀다.
 */
export function unsettledDate(series: ForeignOwnershipEntry[][]): string | null {
  const last = series.reduce((m, s) => (s.length > 0 && s[s.length - 1].date > m ? s[s.length - 1].date : m), "");
  const live = series.filter((s) => s.length > 1 && s[s.length - 1].date === last);
  if (live.length < 10) return null;
  const same = live.filter((s) => s[s.length - 1].ratio === s[s.length - 2].ratio).length;
  return same / live.length >= 0.8 ? last : null;
}

async function fetchStock(ticker: string): Promise<ForeignOwnershipEntry[]> {
  const end = kstDate().replace(/-/g, "");
  const url = `https://api.finance.naver.com/siseJson.naver?symbol=${ticker}&requestType=1&startTime=${FULL_START}&endTime=${end}&timeframe=day`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`네이버 ${ticker} ${res.status}`);
  return parseSiseJson(await res.text());
}

/** 전 종목을 받아 저장한다. 받은 종목이 너무 적으면 저장하지 않고 에러를 던진다(조용한 실패 방지). */
export async function collectForeignOwnership(): Promise<ForeignMeta> {
  const got = new Map<string, ForeignOwnershipEntry[]>();
  for (let i = 0; i < ALL_STOCKS.length; i += BATCH) {
    await Promise.all(
      ALL_STOCKS.slice(i, i + BATCH).map(async ({ ticker }) => {
        try {
          got.set(ticker, await fetchStock(ticker));
        } catch (e) {
          console.error("외국인 지분율 수집 실패:", ticker, e instanceof Error ? e.message : e);
        }
      })
    );
  }
  const droppedDate = unsettledDate([...got.values()]);
  const since = kstDate(2);
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const ready: [string, ForeignOwnershipEntry[]][] = [];
  for (const [ticker, rows] of got) {
    const settled = rows.filter((r) => r.date !== droppedDate);
    // 한 달 넘게 값이 없으면 거래가 끝난 종목 — 옛 값을 "현재"로 보여 주지 않게 뺀다
    if (settled.length > 0 && settled[settled.length - 1].date >= monthAgo) ready.push([ticker, settled]);
  }
  if (ready.length < MIN_STOCKS) throw new Error(`받은 종목이 ${ready.length}개뿐이라 저장하지 않았습니다`);

  for (let i = 0; i < ready.length; i += BATCH) {
    await Promise.all(
      ready.slice(i, i + BATCH).flatMap(([ticker, rows]) => [
        redis.set(fullKey(ticker), rows, { ex: TTL_SECONDS }),
        redis.set(recentKey(ticker), rows.filter((r) => r.date >= since), { ex: TTL_SECONDS }),
      ])
    );
  }
  const saved = new Set(ready.map(([t]) => t));
  const meta: ForeignMeta = {
    updatedAt: new Date().toISOString(),
    lastDate: ready.reduce((m, [, r]) => (r[r.length - 1].date > m ? r[r.length - 1].date : m), ""),
    droppedDate,
    saved: saved.size,
    missing: ALL_STOCKS.filter((s) => !saved.has(s.ticker)).map((s) => s.ticker),
  };
  await redis.set(META_KEY, meta, { ex: TTL_SECONDS });
  return meta;
}

/** 저장된 값을 읽는다. 저장된 적이 없거나 만료됐으면 그 자리에서 수집한다. */
export async function readForeignOwnership(stocks: StockInfo[], full: boolean): Promise<StockForeignData[]> {
  if (!(await redis.get<ForeignMeta>(META_KEY))) {
    await collectForeignOwnership().catch((e: unknown) => console.error("외국인 지분율 즉시 수집 실패:", e));
  }
  return Promise.all(
    stocks.map(async ({ name, ticker }) => ({
      name,
      ticker,
      data: (await redis.get<ForeignOwnershipEntry[]>(full ? fullKey(ticker) : recentKey(ticker))) ?? [],
    }))
  );
}
