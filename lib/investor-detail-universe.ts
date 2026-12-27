/**
 * 투자자 세부 동향 — 대형주(시총 1조원 이상) 종목 목록.
 *
 * 기존 추적 종목(stock-universe)은 매집 스캐너용으로 시총 1,000억~1조원만 고른 목록이라
 * 대형주가 빠져 있다. 외국인·투신·사모가 함께 사는 일은 대형주에서도 많으므로
 * 이 목록을 따로 만들어 더한다. 기존 목록·매집 스캐너는 건드리지 않는다.
 *
 * - 출처: 네이버 시가총액 목록(fetchAllListedStocks, 보통주만, 거래정지 제외)
 * - 7일마다 다시 계산. 계산이 실패하거나 결과가 비정상(100개 미만, 한 시장이 비어 있음,
 *   앞선 목록보다 10% 넘게 줄어듦)이면 예전 목록을 그대로 쓴다 (조용히 빈 목록이 되지 않게).
 *
 * 목록에서 빠진 종목(loadMidUniverse): 두 목록은 서로 다른 날 다시 계산돼, 시총이 1조원 언저리인
 * 종목은 며칠씩 어느 쪽에도 없을 때가 있다. 그러면 화면에서 갑자기 사라지고 연속일도 끊긴다.
 * 그래서 마지막으로 목록에 있던 날부터 4주 동안은 중소형주 수집이 계속 받는다.
 */
import { redis } from "./redis.ts";
import { requireDb } from "./ant-trend/supabase.ts";
import { fetchAllListedStocks, peekStockUniverse } from "./stock-universe.ts";

/** 대형주 기준: 시가총액 1조원 (원 단위) */
export const LARGECAP_MIN_KRW = 1e12;
const KEY = "investor-detail:largecap-universe";
/** 종목코드 → 마지막으로 목록에 있던 날 (YYYY-MM-DD) */
const LISTED_KEY = "investor-detail:listed";
const KEEP_DAYS = 28;
/** 보통주 코드는 0으로 끝난다 (우선주는 5·7·9·K·L·M) */
const isCommon = (code: string) => code.endsWith("0");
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
    const big = all.filter((s) => isCommon(s.code) && !s.tradeStopped && s.marketCapKRW >= LARGECAP_MIN_KRW && !mid.has(s.code));
    const kospi = big.filter((s) => s.market === "KOSPI").length;
    const kosdaq = big.filter((s) => s.market === "KOSDAQ").length;
    if (big.length < 100 || kospi === 0 || kosdaq === 0) {
      throw new Error(`대형주 목록 비정상: 전체 ${big.length}, 코스피 ${kospi}, 코스닥 ${kosdaq}`);
    }
    // 3주 넘게 갱신하지 못했으면 정말로 줄어든 것으로 보고 받아들인다
    const fresh3w = saved && Date.now() - Date.parse(saved.computedAt) < 21 * 24 * 3600 * 1000;
    if (saved && fresh3w && big.length < saved.symbols.length * 0.9) {
      throw new Error(`대형주가 ${saved.symbols.length}개에서 ${big.length}개로 크게 줄어 일부만 받은 것으로 봄`);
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

/**
 * 기록이 없을 때 한 번: 최근 4주의 날마다 자료가 있던 종목을 읽어 "마지막으로 자료가 있던 날"로 시작한다.
 * 모두 오늘 날짜로 넣으면 이미 빠진 종목들이 4주 뒤 한꺼번에 만료된다.
 */
async function seedListed(today: string): Promise<Record<string, string>> {
  const days = Array.from({ length: KEEP_DAYS }, (_, i) =>
    new Date(Date.parse(today) - (KEEP_DAYS - i) * 86_400_000).toISOString().slice(0, 10)
  );
  const listed: Record<string, string> = {};
  for (const date of days) {
    const { data, error } = await requireDb().from("investor_detail_daily").select("code").eq("date", date).limit(1000);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) listed[r.code as string] = date;
  }
  return listed;
}

/** 중소형주 cron 이 받을 종목 = 지금 목록 + 최근 4주 안에 (대형·중소형) 목록에서 빠진 종목 */
export async function loadMidUniverse(): Promise<{ symbols: string[]; note: string }> {
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // KST
  const mid = (await peekStockUniverse()).symbols.filter(isCommon);
  const large = await redis.get<LargeCapUniverse>(KEY);
  if (!large) throw new Error("대형주 목록이 아직 없음");

  let listed: Record<string, string> | null = null;
  try {
    listed = (await redis.get<Record<string, string>>(LISTED_KEY)) ?? (await seedListed(today));
  } catch (e) {
    // 읽지 못했을 때 빈 기록으로 덮어쓰면 4주치 기억이 사라지므로 이번에는 지금 목록만 받는다
    if (mid.length === 0) throw e;
    return { symbols: mid, note: `빠진 종목 기록을 읽지 못함: ${e instanceof Error ? e.message : String(e)}` };
  }
  for (const c of [...mid, ...large.symbols]) listed[c] = today;
  const limit = new Date(Date.parse(today) - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const next = Object.fromEntries(Object.entries(listed).filter(([c, d]) => isCommon(c) && d >= limit));
  await redis.set(LISTED_KEY, next);

  const current = new Set([...mid, ...large.symbols]);
  const dropped = Object.keys(next).filter((c) => !current.has(c));
  return {
    symbols: [...mid, ...dropped],
    note: `목록 ${mid.length}개 + 최근 4주 안에 빠진 ${dropped.length}개${mid.length === 0 ? " (중소형주 목록이 비어 있음)" : ""}`,
  };
}
