/**
 * 투자자 세부 동향(외국인·투신·사모 등) 수집 cron — 평일 다음 날 아침 KST 08시대 (UTC 23시, 월~금).
 *
 * 동작:
 *  1) 기존 추적 종목 목록(stock-universe)을 읽기만 한다. 다시 계산하지 않는다.
 *  2) 종목마다 최근 30거래일을 받아 저장분에 덮어쓴다 (전날 값 정정 반영).
 *  3) 저장분이 60거래일 미만인 종목은 시간이 남는 만큼 과거 2페이지(60일)를 더 받는다.
 *     → 처음 며칠 동안 저절로 과거 90일치가 채워진다.
 *  4) 실행 시간이 270초를 넘기면 남은 종목은 건너뛰고 상태에 기록한다 (조용히 실패하지 않도록).
 *
 * Redis: investor-detail:{종목코드}, 상태 investor-detail:collect-status
 * 기존 investor-flow:* 키와 매집 스캐너는 건드리지 않는다.
 */
import { NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { getKisToken } from "@/lib/kis-client";
import { peekStockUniverse } from "@/lib/stock-universe";
import {
  INVESTOR_DETAIL_STATUS_KEY,
  fetchInvestorDetailPage,
  kstTodayYmd,
  loadInvestorDetail,
  mergeInvestorDetail,
  prevYmd,
  saveInvestorDetail,
  type InvestorDetailDay,
} from "@/lib/investor-detail";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const LOCK_KEY = "lock:cron:investor-detail-collect";
const LOCK_TTL_SEC = 600;
const SLEEP_MS = 60; // ≈16회/초 — KIS 한도(20회/초) 안쪽
const BACKFILL_BELOW_DAYS = 60;
const BACKFILL_EXTRA_PAGES = 2;
const DAILY_DEADLINE_MS = 270_000; // 이 시간이 지나면 남은 종목 건너뜀
const BACKFILL_DEADLINE_MS = 200_000; // 이 시간 이후로는 과거 채우기 하지 않음
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface CollectStatus {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  symbolsTotal: number;
  successCount: number;
  failureCount: number;
  skippedByTime: number;
  backfilledCount: number;
  addedRows: number;
  updatedRows: number;
  latestDate: string | null;
  failures: { symbol: string; error: string }[];
}

export async function GET(request: Request) {
  if (
    process.env.CRON_SECRET &&
    request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const locked = await redis.set(LOCK_KEY, "1", { ex: LOCK_TTL_SEC, nx: true });
  if (!locked) return NextResponse.json({ message: "이미 실행 중 (lock)" });

  const t0 = Date.now();
  const failures: { symbol: string; error: string }[] = [];
  let successCount = 0;
  let skippedByTime = 0;
  let backfilledCount = 0;
  let addedRows = 0;
  let updatedRows = 0;
  let latestDate: string | null = null;

  try {
    const { symbols } = await peekStockUniverse();
    if (symbols.length === 0) throw new Error("추적 종목 목록(universe)이 비어 있음");

    const token = await getKisToken();
    const today = kstTodayYmd();

    // 시간이 모자라 건너뛰는 종목이 매일 같은 종목이 되지 않도록 날마다 시작 위치를 바꾼다
    const start = (Math.floor(t0 / 86_400_000) * 137) % symbols.length;

    for (let i = 0; i < symbols.length; i++) {
      if (Date.now() - t0 > DAILY_DEADLINE_MS) {
        skippedByTime = symbols.length - i;
        break;
      }
      const code = symbols[(start + i) % symbols.length];
      try {
        let incoming: InvestorDetailDay[] = await fetchInvestorDetailPage(code, today, token);
        await sleep(SLEEP_MS);

        const existing = (await loadInvestorDetail(code))?.days ?? [];
        if (existing.length < BACKFILL_BELOW_DAYS && Date.now() - t0 < BACKFILL_DEADLINE_MS) {
          let oldest = incoming[0]?.date;
          for (let p = 0; p < BACKFILL_EXTRA_PAGES && oldest; p++) {
            const page = await fetchInvestorDetailPage(
              code,
              prevYmd(oldest.replace(/-/g, "")),
              token
            );
            await sleep(SLEEP_MS);
            if (page.length === 0) break;
            incoming = page.concat(incoming);
            oldest = page.reduce((m, d) => (d.date < m ? d.date : m), page[0].date);
          }
          backfilledCount++;
        }

        const merged = mergeInvestorDetail(existing, incoming);
        await saveInvestorDetail(code, merged.days);
        addedRows += merged.added;
        updatedRows += merged.updated;
        const last = merged.days[merged.days.length - 1]?.date ?? null;
        if (last && (!latestDate || last > latestDate)) latestDate = last;
        successCount++;
      } catch (e) {
        failures.push({ symbol: code, error: e instanceof Error ? e.message : String(e) });
      }
    }

    const status: CollectStatus = {
      startedAt: new Date(t0).toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      symbolsTotal: symbols.length,
      successCount,
      failureCount: failures.length,
      skippedByTime,
      backfilledCount,
      addedRows,
      updatedRows,
      latestDate,
      failures: failures.slice(0, 20),
    };
    await redis.set(INVESTOR_DETAIL_STATUS_KEY, status, { ex: 14 * 24 * 3600 });
    console.log(
      `[investor-detail-collect] ${successCount}/${symbols.length} 성공, 실패 ${failures.length}, 시간초과 건너뜀 ${skippedByTime}, 과거채움 ${backfilledCount}, +${addedRows}행 / 갱신 ${updatedRows}행, 최신 ${latestDate}`
    );
    return NextResponse.json({ success: true, status });
  } catch (error) {
    console.error("[investor-detail-collect] 치명적 에러:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  } finally {
    await redis.del(LOCK_KEY).catch(() => {});
  }
}
