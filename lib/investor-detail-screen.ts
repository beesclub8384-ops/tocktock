/**
 * 투신·사모·외국인 동시 순매수 종목 찾기 — 서버 전용.
 *
 * 계산은 Supabase 함수 investor_detail_screen(p_days) 가 한다:
 *   최근 p_days 거래일의 외국인·투신·사모 순매수 금액(백만원) 합계가 셋 다 0보다 큰 종목,
 *   그 기간 중 셋 다 순매수였던 날 수, 가장 최근 날부터 셋 다 순매수가 이어진 날 수(streak).
 * 종목 이름·시장·시총은 네이버 시가총액 목록에서 하루 한 번 받아 Redis 에 둔다.
 */
import { redis } from "./redis.ts";
import { fetchAllListedStocks } from "./stock-universe.ts";
import { requireDb } from "./ant-trend/supabase.ts";

const NAMES_KEY = "investor-detail:names";
const NAMES_TTL_SEC = 24 * 3600;

export const SCREEN_PERIODS = [1, 5, 20] as const;
export type ScreenPeriod = (typeof SCREEN_PERIODS)[number];

export interface NameInfo {
  name: string;
  market: "KOSPI" | "KOSDAQ";
  /** 시가총액 (원) */
  cap: number;
}

export interface ScreenRow {
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ" | null;
  /** 시가총액 (원) */
  marketCap: number | null;
  startDate: string;
  endDate: string;
  /** 기간 등락률 (%) — 기간 첫날 종가 대비 마지막 날 종가 */
  changePct: number | null;
  closeEnd: number | null;
  /** 기간 합계 순매수 금액 (억원) */
  foreignEok: number;
  trustEok: number;
  privateEok: number;
  totalEok: number;
  /** 기간 중 셋 다 순매수였던 날 수 */
  daysAllThree: number;
  /** 가장 최근 거래일부터 셋 다 순매수가 이어진 날 수 */
  streak: number;
}

export interface ScreenResult {
  period: ScreenPeriod;
  startDate: string | null;
  endDate: string | null;
  count: number;
  rows: ScreenRow[];
  namesNote?: string;
}

/** 전 종목 이름·시장·시총 (하루 한 번 갱신) */
export async function loadNames(): Promise<{ map: Record<string, NameInfo>; note?: string }> {
  const cached = await redis.get<Record<string, NameInfo>>(NAMES_KEY).catch(() => null);
  if (cached && Object.keys(cached).length > 0) return { map: cached };
  try {
    const all = await fetchAllListedStocks();
    if (all.length < 1000) throw new Error(`종목 목록이 너무 적음(${all.length})`);
    const map: Record<string, NameInfo> = {};
    for (const s of all) map[s.code] = { name: s.name, market: s.market, cap: s.marketCapKRW };
    await redis.set(NAMES_KEY, map, { ex: NAMES_TTL_SEC });
    return { map };
  } catch (e) {
    return { map: {}, note: `종목 이름을 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 백만원 → 억원 (소수 첫째 자리) */
const millionToEok = (v: number) => Math.round(v) / 100;

export async function runScreen(period: ScreenPeriod): Promise<ScreenResult> {
  const { data, error } = await requireDb().rpc("investor_detail_screen", { p_days: period });
  if (error) throw new Error(`Supabase 조회 실패: ${error.message}`);
  const raw = (data ?? []) as {
    code: string;
    start_date: string;
    end_date: string;
    close_start: number | null;
    close_end: number | null;
    foreign_amt: number;
    trust_amt: number;
    private_amt: number;
    days_all_three: number;
    streak: number;
  }[];

  const { map, note } = await loadNames();
  const rows: ScreenRow[] = raw.map((r) => {
    const info = map[r.code];
    const f = millionToEok(Number(r.foreign_amt));
    const t = millionToEok(Number(r.trust_amt));
    const p = millionToEok(Number(r.private_amt));
    return {
      code: r.code,
      name: info?.name ?? r.code,
      market: info?.market ?? null,
      marketCap: info?.cap ?? null,
      startDate: r.start_date,
      endDate: r.end_date,
      changePct:
        r.close_start && r.close_end ? Math.round((r.close_end / r.close_start - 1) * 1000) / 10 : null,
      closeEnd: r.close_end,
      foreignEok: f,
      trustEok: t,
      privateEok: p,
      totalEok: Math.round((f + t + p) * 100) / 100,
      daysAllThree: r.days_all_three,
      streak: r.streak,
    };
  });
  rows.sort((a, b) => b.totalEok - a.totalEok);

  return {
    period,
    startDate: rows.reduce<string | null>((m, r) => (m == null || r.startDate < m ? r.startDate : m), null),
    endDate: rows.reduce<string | null>((m, r) => (m == null || r.endDate > m ? r.endDate : m), null),
    count: rows.length,
    rows,
    namesNote: note,
  };
}
