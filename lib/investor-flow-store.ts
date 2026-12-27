/**
 * 투자자 동향 추적 — 과거 자료 읽기 (서버 전용).
 * Supabase investor_detail_daily: 수량 = 주, 금액 = 백만원, 종가 = 원(수정주가). 하루 늦은 저녁에 들어온다.
 */
import { requireDb } from "@/lib/ant-trend/supabase";
import { blankEmptyDay, HISTORY_START, type FlowDay, type ScanRow } from "@/lib/investor-flow-core";

const WON = 1_000_000;
/** Supabase 가 한 번에 주는 최대 행 수 */
const MAX_ROWS = 1000;
/** 거래일 달력으로 쓰는 종목 (상장 이후 쭉 거래된 삼성전자) */
const CALENDAR_CODE = "005930";

interface Row {
  date: string;
  close: number | null;
  foreign_qty: number;
  foreign_amt: number;
  institution_qty: number;
  institution_amt: number;
  individual_qty: number;
  individual_amt: number;
  trust_qty: number;
  trust_amt: number;
  private_qty: number;
  private_amt: number;
  pension_qty: number;
  pension_amt: number;
}
const COLS =
  "date,close,foreign_qty,foreign_amt,institution_qty,institution_amt,individual_qty,individual_amt,trust_qty,trust_amt,private_qty,private_amt,pension_qty,pension_amt";

const pair = (q: number, a: number): [number, number] => [Number(q), Number(a) * WON];

/** 한 종목의 저장분. from 이상 to 이하, 오름차순. 3년(약 740행)까지만 부른다 */
export async function loadStoredDays(code: string, from: string, to: string): Promise<FlowDay[]> {
  const { data, error } = await requireDb()
    .from("investor_detail_daily")
    .select(COLS)
    .eq("code", code)
    .gte("date", from)
    .lte("date", to)
    .order("date", { ascending: false })
    .limit(MAX_ROWS);
  if (error) throw new Error(`Supabase 읽기 실패: ${error.message}`);
  return ((data ?? []) as Row[])
    .map((r) =>
      blankEmptyDay({
        date: r.date,
        close: r.close == null ? null : Number(r.close),
        foreign: pair(r.foreign_qty, r.foreign_amt),
        institution: pair(r.institution_qty, r.institution_amt),
        individual: pair(r.individual_qty, r.individual_amt),
        trust: pair(r.trust_qty, r.trust_amt),
        private: pair(r.private_qty, r.private_amt),
        pension: pair(r.pension_qty, r.pension_amt),
      })
    )
    .reverse();
}

/** 거래일 목록 (오름차순) */
export async function loadTradingDates(from: string, to: string): Promise<string[]> {
  const { data, error } = await requireDb()
    .from("investor_detail_daily")
    .select("date")
    .eq("code", CALENDAR_CODE)
    .gte("date", from < HISTORY_START ? HISTORY_START : from)
    .lte("date", to)
    .order("date", { ascending: false })
    .limit(MAX_ROWS);
  if (error) throw new Error(`Supabase 읽기 실패: ${error.message}`);
  return ((data ?? []) as { date: string }[]).map((r) => r.date).reverse();
}

/** 하루치 전 종목. 1,000종목을 넘으면 나눠 받는다 */
async function loadOneDate(date: string): Promise<{ code: string; row: ScanRow }[]> {
  const out: { code: string; row: ScanRow }[] = [];
  for (let from = 0; ; from += MAX_ROWS) {
    const { data, error } = await requireDb()
      .from("investor_detail_daily")
      .select("code,close,foreign_amt,institution_amt,individual_amt")
      .eq("date", date)
      .order("code")
      .range(from, from + MAX_ROWS - 1);
    if (error) throw new Error(`Supabase 읽기 실패: ${error.message}`);
    for (const r of data ?? [])
      out.push({
        code: r.code as string,
        row: {
          date,
          close: r.close == null ? null : Number(r.close),
          foreign: Number(r.foreign_amt) * WON,
          institution: Number(r.institution_amt) * WON,
          individual: Number(r.individual_amt) * WON,
        },
      });
    if ((data ?? []).length < MAX_ROWS) return out;
  }
}

/** 여러 날의 전 종목 값을 종목별로 묶는다 */
export async function loadDatesByCode(dates: string[]): Promise<Map<string, ScanRow[]>> {
  const by = new Map<string, ScanRow[]>();
  for (const list of await Promise.all(dates.map(loadOneDate)))
    for (const { code, row } of list) {
      const a = by.get(code);
      if (a) a.push(row);
      else by.set(code, [row]);
    }
  return by;
}

/** 그날 자료가 있는 종목 */
export async function loadCodesOn(date: string): Promise<Set<string>> {
  return new Set((await loadOneDate(date)).map((r) => r.code));
}
