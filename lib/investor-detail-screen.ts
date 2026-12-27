/**
 * 투신·사모·외국인 동시 순매수 종목 찾기 — 서버 전용.
 *
 * 계산은 Supabase 함수 investor_detail_screen_v2(p_days) 가 한다 (원문: docs/investor-detail-screen-v2.sql):
 *   - 최근 p_days 거래일의 외국인·투신·사모 순매수 금액 합계가 셋 다 0보다 큰 종목을 **거르지 않고 모두** 준다.
 *     하루에 함께 산 날 수·최소 금액으로 거르는 일은 화면이 한다.
 *   - 자료가 덜 들어온 날은 뺀다: 바로 앞 10거래일 중 가장 많이 들어온 날의 80% 미만이면 덜 들어온 것.
 *   - 마지막 날 자료가 없는 종목(거래정지, 목록에서 빠짐)은 뺀다.
 *   - 등락률은 기간 첫날의 **바로 앞 거래일** 종가 대비다 (첫날 종가 대비로 하면 하루 보기가 늘 0%가 된다).
 * 종목 이름·시장·시총은 네이버 시가총액 목록에서 하루 한 번 받아 Redis 에 둔다.
 */
import { redis } from "./redis.ts";
import { fetchAllListedStocks } from "./stock-universe.ts";
import { requireDb } from "./ant-trend/supabase.ts";
import { INVESTOR_DETAIL_STATUS_KEY, INVESTOR_DETAIL_STATUS_LARGE_KEY } from "./investor-detail.ts";
import { lastOkOf, type CollectStatus } from "./investor-detail-collect.ts";
import type { JointPeriod, JointResult, JointRow } from "./joint-buying.ts";

const NAMES_KEY = "investor-detail:names:v2";
const NAMES_REFRESH_MS = 24 * 3600 * 1000;

export interface NameInfo {
  name: string;
  market: "KOSPI" | "KOSDAQ";
  /** 시가총액 (원) */
  cap: number;
}
interface NamesBlob {
  at: string;
  map: Record<string, NameInfo>;
}

/** 새로 받지 못하면 앞서 받아 둔 목록을 쓴다. 그것도 없으면 null */
export async function loadNames(): Promise<NamesBlob | null> {
  const saved = await redis.get<NamesBlob>(NAMES_KEY).catch(() => null);
  if (saved && Date.now() - Date.parse(saved.at) < NAMES_REFRESH_MS) return saved;
  try {
    const all = await fetchAllListedStocks();
    const kospi = all.filter((s) => s.market === "KOSPI").length;
    // 한 쪽이라도 못 받으면 fetchAllListedStocks 가 에러를 던진다. 응답 자체가 줄어든 경우는 개수로 한 번 더 확인한다
    if (kospi < 500 || all.length - kospi < 1000) throw new Error(`종목 목록이 너무 적음 (코스피 ${kospi}, 전체 ${all.length})`);
    if (saved && all.length < Object.keys(saved.map).length * 0.97) throw new Error(`종목 목록이 갑자기 줄어듦 (${all.length})`);
    const blob: NamesBlob = {
      at: new Date().toISOString(),
      map: Object.fromEntries(all.map((s) => [s.code, { name: s.name, market: s.market, cap: s.marketCapKRW }])),
    };
    await redis.set(NAMES_KEY, blob).catch((e) => console.error("[joint-buying] 이름 목록 저장 실패", e));
    return blob;
  } catch (e) {
    console.error("[joint-buying] 이름 목록", e);
    return saved;
  }
}

/** 두 수집(대형·중소형) 가운데 더 오래된 쪽의 "마지막으로 제대로 끝난 때" */
async function loadLastCollected(): Promise<{ known: boolean; at: string | null }> {
  try {
    const both = await redis.mget<(CollectStatus | null)[]>(INVESTOR_DETAIL_STATUS_LARGE_KEY, INVESTOR_DETAIL_STATUS_KEY);
    const at = both.map(lastOkOf);
    return { known: true, at: at.some((v) => v == null) ? null : (at as string[]).sort()[0] };
  } catch (e) {
    console.error("[joint-buying] 수집 상태", e);
    return { known: false, at: null };
  }
}

interface RawResult {
  dates: string[] | null;
  universe: number | null;
  partial: { date: string; n: number }[];
  rows: {
    code: string;
    f: number;
    t: number;
    p: number;
    days: number;
    joint: number;
    close: number | null;
    prev: number | null;
    mask: string;
    streak: number;
  }[];
}

export async function runScreen(period: JointPeriod): Promise<JointResult> {
  const [{ data, error }, names, collected] = await Promise.all([
    requireDb().rpc("investor_detail_screen_v2", { p_days: period }),
    loadNames(),
    loadLastCollected(),
  ]);
  if (error) throw new Error(`Supabase 조회 실패: ${error.message}`);
  const raw = data as RawResult | null;
  if (!raw?.dates?.length || !raw.universe) throw new Error("저장된 날짜가 없음");

  const rows: JointRow[] = raw.rows.map((r) => {
    const info = names?.map[r.code];
    const total = r.f + r.t + r.p;
    return {
      code: r.code,
      name: info?.name ?? r.code,
      market: info?.market ?? null,
      cap: info?.cap ?? null,
      foreign: r.f,
      trust: r.t,
      priv: r.p,
      total,
      capPct: info?.cap ? ((total * 1e6) / info.cap) * 100 : null,
      changePct: r.prev && r.close ? (r.close / r.prev - 1) * 100 : null,
      joint: r.joint,
      days: r.days,
      mask: r.mask,
      streak: r.streak,
    };
  });

  return {
    period,
    dates: raw.dates,
    universe: raw.universe,
    partial: raw.partial,
    rows,
    capAt: names?.at ?? null,
    collectedAt: collected.at,
    stale: isStale(raw.dates[raw.dates.length - 1], collected),
  };
}

/**
 * 갱신이 멈췄는지. 수집은 월~토 저녁마다(휴장일에도) 돌므로 간격은 길어야 이틀 남짓이다.
 * 76시간 = 토요일 수집이 한 번 실패하고 월요일 저녁에 되살아나는 경우까지 봐준다.
 * 자료 날짜로만 보면 연휴마다 잘못 울리므로, 수집 상태를 모를 때와 아주 오래됐을 때만 날짜로 본다.
 */
function isStale(lastDate: string, collected: { known: boolean; at: string | null }): boolean {
  if (Date.now() - Date.parse(`${lastDate}T00:00:00+09:00`) > 11 * 86_400_000) return true;
  if (!collected.known) return false;
  return collected.at == null || Date.now() - Date.parse(collected.at) > 76 * 3600 * 1000;
}
