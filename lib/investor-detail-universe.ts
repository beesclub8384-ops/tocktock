/**
 * 투자자 세부 동향 — 대형주(시총 1조원 이상) 종목 목록.
 *
 * 기존 추적 종목(stock-universe)은 매집 스캐너용으로 시총 1,000억~1조원만 고른 목록이라
 * 대형주가 빠져 있다. 외국인·투신·사모가 함께 사는 일은 대형주에서도 많으므로
 * 이 목록을 따로 만들어 더한다. 기존 목록·매집 스캐너는 건드리지 않는다.
 *
 * - 출처: 네이버 시가총액 목록(fetchAllListedStocks, 보통주만, 거래정지 제외)
 * - 7일마다 다시 계산. 계산이 실패하거나 결과가 비정상(100개 미만, 한 시장이 비어 있음)이면
 *   예전 목록을 그대로 쓴다 (조용히 빈 목록이 되지 않게).
 */
import { redis } from "./redis.ts";
import { fetchAllListedStocks, peekStockUniverse } from "./stock-universe.ts";

/** 대형주 기준: 시가총액 1조원 (원 단위) */
export const LARGECAP_MIN_KRW = 1e12;
const KEY = "investor-detail:largecap-universe";
const REFRESH_MS = 7 * 24 * 3600 * 1000;

export interface LargeCapUniverse {
  symbols: string[];
  kospi: number;
  kosdaq: number;
  computedAt: string;
}

export async function loadLargeCapUniverse(): Promise<LargeCapUniverse & { recomputed: boolean; note?: string }> {
  const saved = await redis.get<LargeCapUniverse>(KEY).catch(() => null);
  if (saved && Date.now() - new Date(saved.computedAt).getTime() < REFRESH_MS) {
    return { ...saved, recomputed: false };
  }
  try {
    const all = await fetchAllListedStocks();
    const mid = new Set((await peekStockUniverse()).symbols);
    const big = all.filter((s) => !s.tradeStopped && s.marketCapKRW >= LARGECAP_MIN_KRW && !mid.has(s.code));
    const kospi = big.filter((s) => s.market === "KOSPI").length;
    const kosdaq = big.filter((s) => s.market === "KOSDAQ").length;
    if (big.length < 100 || kospi === 0 || kosdaq === 0) {
      throw new Error(`대형주 목록 비정상: 전체 ${big.length}, 코스피 ${kospi}, 코스닥 ${kosdaq}`);
    }
    const fresh: LargeCapUniverse = {
      symbols: big.map((s) => s.code),
      kospi,
      kosdaq,
      computedAt: new Date().toISOString(),
    };
    await redis.set(KEY, fresh);
    return { ...fresh, recomputed: true };
  } catch (e) {
    if (saved) {
      return { ...saved, recomputed: false, note: `재계산 실패, 예전 목록 사용: ${e instanceof Error ? e.message : String(e)}` };
    }
    throw e;
  }
}
