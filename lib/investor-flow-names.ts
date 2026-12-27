/**
 * 투자자 동향 추적 — 종목 이름 찾기 (서버 전용).
 * 하루 한 번 받는 전 종목 목록을 쓰고, 못 받으면 저장소의 data/stock-names.json 으로 대신한다.
 */
import * as fs from "fs/promises";
import * as path from "path";
import { loadNames, type NameInfo } from "@/lib/investor-detail-screen";

const FRESH_MS = 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
let memo: { at: number; map: Record<string, NameInfo>; full: boolean } | null = null;

async function fromFile(): Promise<Record<string, NameInfo>> {
  try {
    const raw = await fs.readFile(path.join(process.cwd(), "data", "stock-names.json"), "utf-8");
    const out: Record<string, NameInfo> = {};
    for (const s of JSON.parse(raw) as { code: string; name: string; market: string }[])
      if (s.code && (s.market === "KOSPI" || s.market === "KOSDAQ")) out[s.code] = { name: s.name, market: s.market, cap: 0 };
    return out;
  } catch {
    return {};
  }
}

/** full = 전 종목 목록을 받았는가 (시가총액이 들어 있다) */
export async function stockNames(): Promise<{ map: Record<string, NameInfo>; full: boolean }> {
  if (memo && Date.now() - memo.at < (memo.full ? FRESH_MS : RETRY_MS)) return memo;
  const [names, file] = await Promise.all([loadNames(), fromFile()]);
  const map = names?.map ?? {};
  const full = Object.keys(map).length > 1000;
  memo = { at: Date.now(), map: { ...file, ...map }, full };
  return memo;
}

/** 흔히 쓰는 다른 이름 */
const ALIAS: Record<string, string> = {
  네이버: "035420", 현대차: "005380", 현대자동차: "005380", 기아차: "000270", 삼전: "005930", 하이닉스: "000660",
  에스케이하이닉스: "000660", 엘지전자: "066570", 엘지화학: "051910", 엘지에너지솔루션: "373220", 엔솔: "373220",
  포스코: "005490", 케이티앤지: "033780", 셀트: "068270", 삼바: "207940", 제이와이피: "035900",
};
const plain = (v: string) => v.toLowerCase().replace(/[\s.\-·&]/g, "");

export interface StockHit {
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ";
}

/** 이름·코드로 찾는다. 똑같은 것 → 앞이 같은 것 → 들어 있는 것, 같은 순위에서는 시가총액이 큰 순 */
export async function searchStocks(query: string, limit = 8): Promise<StockHit[]> {
  const q = plain(query);
  if (!q) return [];
  const { map } = await stockNames();
  const hits: { h: StockHit; r: number; cap: number }[] = [];
  for (const [code, i] of Object.entries(map)) {
    const n = plain(i.name);
    const c = code.toLowerCase();
    const r = ALIAS[q] === code || n === q || c === q ? 0 : n.startsWith(q) || c.startsWith(q) ? 1 : n.includes(q) ? 2 : 9;
    if (r < 9) hits.push({ h: { code, name: i.name, market: i.market }, r, cap: i.cap });
  }
  return hits
    .sort((a, b) => a.r - b.r || b.cap - a.cap)
    .slice(0, limit)
    .map((x) => x.h);
}
