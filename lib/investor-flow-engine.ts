/**
 * 투자자 동향 추적 — 한 종목의 자료 모으기 (서버 전용).
 *
 *  1. 과거: Supabase investor_detail_daily (약 830종목, 2023-12-01부터). 못 읽으면 Redis 누적분으로 대신한다.
 *  2. 최근 30거래일: 한국투자증권. 과거와 겹치면 이쪽이 우선(정정 반영). 당일 값은 확정 전이라 쓰지 않는다.
 *
 * 자료가 짧거나 빠진 날이 있으면 숨기지 않고 응답에 적는다 (2026-12-27: 석 달을 골라도 30일치만 더하면서
 * 석 달 누적처럼 보이던 문제를 고쳤다. 예전에 과거를 채우던 네이버 화면은 2026-09-10 에 없어졌다).
 */
import { redis } from "@/lib/redis";
import { fetchKisInvestorTrend } from "@/lib/kis-client";
import { loadArchiveRange } from "@/lib/investor-flow-archive";
import { loadStoredDays, loadTradingDates } from "@/lib/investor-flow-store";
import { stockNames } from "@/lib/investor-flow-names";
import { requestBackfill } from "@/lib/investor-detail-backfill";
import {
  blankEmptyDay,
  kstDate,
  mergeDays,
  sharesComparable,
  type Flow,
  type FlowDay,
  type InvestorFlowData,
} from "@/lib/investor-flow-core";

const RECENT_TTL_SEC = 3 * 3600;
/** 기간 등락률의 출발점(직전 거래일 종가)을 찾으려고 앞으로 더 읽는 날 수. 명절 연휴보다 길게 */
const LEAD_DAYS = 14;

interface ThreeFlows {
  date: string;
  close: number | null;
  foreignShares: number;
  institutionShares: number;
  individualShares: number;
  foreignValue: number | null;
  institutionValue: number | null;
  individualValue: number | null;
}

function toDay(r: ThreeFlows): FlowDay {
  const f = (q: number, v: number | null): Flow => (v == null ? null : [q, v]);
  return blankEmptyDay({
    date: r.date,
    close: r.close,
    foreign: f(r.foreignShares, r.foreignValue),
    institution: f(r.institutionShares, r.institutionValue),
    individual: f(r.individualShares, r.individualValue),
    trust: null,
    private: null,
    pension: null,
  });
}

/** 최근 30거래일. 기간과 상관없이 종목마다 한 번만 받아 나눠 쓴다 (날짜를 바꿀 때마다 부르지 않게) */
async function loadRecent(code: string): Promise<FlowDay[]> {
  const yesterday = kstDate(-1);
  const key = `investor-flow:recent:${code}:${yesterday}`;
  const cached = await redis.get<FlowDay[]>(key).catch(() => null);
  if (cached) return cached;
  const days = (await fetchKisInvestorTrend(code)).filter((r) => r.date <= yesterday && r.close).map(toDay);
  await redis.set(key, days, { ex: days.length > 0 ? RECENT_TTL_SEC : 600 }).catch(() => {});
  return days;
}

export async function loadInvestorFlow(code: string, start: string, end: string): Promise<InvestorFlowData | "unknown" | "failed"> {
  const lead = new Date(Date.parse(`${start}T00:00:00Z`) - LEAD_DAYS * 86_400_000).toISOString().slice(0, 10);
  const [storedRes, recentRes, datesRes, names] = await Promise.all([
    loadStoredDays(code, lead, end).catch((e: unknown) => e as Error),
    loadRecent(code).catch((e: unknown) => e as Error),
    loadTradingDates(lead, end).catch((e: unknown) => e as Error),
    stockNames(),
  ]);
  const failed: InvestorFlowData["failed"] = [];
  let stored: FlowDay[] = [];
  if (storedRes instanceof Error) {
    console.error("[investor-flow] 과거 자료 실패:", code, storedRes.message);
    failed.push("history");
    stored = (await loadArchiveRange(code, lead, end)).map(toDay);
  } else stored = storedRes;
  let recent: FlowDay[] = [];
  if (recentRes instanceof Error) {
    console.error("[investor-flow] 최근 자료 실패:", code, recentRes.message);
    failed.push("recent");
  } else recent = recentRes.filter((d) => d.date >= lead && d.date <= end);
  if (datesRes instanceof Error && !failed.includes("history")) failed.push("history");

  const all = mergeDays(stored, recent);
  const info = names.map[code];
  if (all.length === 0) {
    if (failed.length > 0) return "failed";
    // 종목은 있는데 그 기간에 거래가 없는 경우와, 없는 종목을 나눈다
    if (!info && !(recentRes instanceof Error) && recentRes.length === 0) return "unknown";
  }

  const days = all.filter((d) => d.date >= start);
  const before = all.filter((d) => d.date < start);
  const have = new Set(all.map((d) => d.date));
  const calendar = [...new Set([...(datesRes instanceof Error ? [] : datesRes), ...all.map((d) => d.date)])].filter((d) => d >= start).sort();
  const first = days[0]?.date;
  const inStore = !(storedRes instanceof Error) && storedRes.length > 0;
  const shorter = first !== undefined && calendar[0] < first;

  // 과거 자료를 모으지 않는 종목이면 밤에 채우도록 차례에 올린다
  let queued = false;
  if (!(storedRes instanceof Error) && !inStore && shorter && info && names.full) queued = await requestBackfill(code).catch(() => false);

  return {
    code,
    name: info?.name ?? null,
    market: info?.market ?? null,
    requestedStart: start,
    requestedEnd: end,
    days,
    baseClose: before.at(-1)?.close ?? null,
    shorter,
    missing: first ? calendar.filter((d) => d > first && !have.has(d)) : [],
    stored: inStore,
    queued,
    sharesComparable: sharesComparable(days),
    failed,
  };
}
