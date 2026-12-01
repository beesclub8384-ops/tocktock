/**
 * 투자자 세부 동향 매일 수집 — 공통 실행 함수.
 * 중소형주(기존 추적 종목)와 대형주(시총 1조원 이상) cron 이 같이 쓴다.
 *
 *  1) 종목마다 최근 30거래일을 받아 Redis 저장분과 Supabase(investor_detail_daily)에
 *     덮어쓴다 (전날 값 정정 반영).
 *  2) 저장분이 60거래일 미만이면 시간이 남는 만큼 과거 2페이지(60일)를 더 받는다.
 *  3) 실패하면 1초 뒤 한 번 다시 시도한다 (KIS "초당 거래건수 초과" 대비).
 *  4) KIS 가 "TIME LIMIT"(KST 00:00~15:40 조회 불가)로 거절하면 남은 종목을 시도하지 않고
 *     바로 멈춘다. 상태의 note 에 이유를 남긴다.
 *  5) 270초가 지나면 남은 종목은 건너뛰고 상태에 남긴다. 건너뛰는 종목이 매일 같지 않도록
 *     날마다 시작 위치를 바꾼다.
 */
import { redis } from "./redis.ts";
import { getKisToken } from "./kis-client.ts";
import {
  fetchInvestorDetailPage,
  kstTodayYmd,
  loadInvestorDetail,
  mergeInvestorDetail,
  prevYmd,
  saveInvestorDetail,
  toInvestorDetailDbRow,
  type InvestorDetailDay,
} from "./investor-detail.ts";
import { requireDb } from "./ant-trend/supabase.ts";

const SLEEP_MS = 60; // ≈16회/초 — KIS 한도(20회/초) 안쪽
const BACKFILL_BELOW_DAYS = 60;
const BACKFILL_EXTRA_PAGES = 2;
const DAILY_DEADLINE_MS = 270_000;
const BACKFILL_DEADLINE_MS = 200_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface CollectStatus {
  label: string;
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
  note?: string;
  failures: { symbol: string; error: string }[];
}

async function collectOne(code: string, today: string, token: string, t0: number) {
  let incoming: InvestorDetailDay[] = await fetchInvestorDetailPage(code, today, token);
  await sleep(SLEEP_MS);

  const existing = (await loadInvestorDetail(code))?.days ?? [];
  let backfilled = false;
  if (existing.length < BACKFILL_BELOW_DAYS && Date.now() - t0 < BACKFILL_DEADLINE_MS) {
    let oldest = incoming[0]?.date; // fetchInvestorDetailPage 는 오름차순
    for (let p = 0; p < BACKFILL_EXTRA_PAGES && oldest; p++) {
      const page = await fetchInvestorDetailPage(code, prevYmd(oldest.replace(/-/g, "")), token);
      await sleep(SLEEP_MS);
      if (page.length === 0) break;
      incoming = page.concat(incoming);
      oldest = page[0].date;
    }
    backfilled = true;
  }
  const merged = mergeInvestorDetail(existing, incoming);
  await saveInvestorDetail(code, merged.days);
  // 3년치 보관소(Supabase)에도 같은 날짜들을 덮어쓴다 — 페이지와 백테스트가 이쪽을 읽는다
  if (incoming.length > 0) {
    const { error } = await requireDb()
      .from("investor_detail_daily")
      .upsert(incoming.map((d) => toInvestorDetailDbRow(code, d)), { onConflict: "code,date" });
    if (error) throw new Error(`Supabase 저장 실패: ${error.message}`);
  }
  return { merged, backfilled };
}

export async function runInvestorDetailCollect(opts: {
  label: string;
  symbols: string[];
  statusKey: string;
  note?: string;
}): Promise<CollectStatus> {
  const { label, symbols, statusKey } = opts;
  if (symbols.length === 0) throw new Error(`${label}: 종목 목록이 비어 있음`);

  const t0 = Date.now();
  const failures: { symbol: string; error: string }[] = [];
  let successCount = 0;
  let skippedByTime = 0;
  let backfilledCount = 0;
  let addedRows = 0;
  let updatedRows = 0;
  let latestDate: string | null = null;
  let abortReason: string | null = null;

  const token = await getKisToken();
  const today = kstTodayYmd();
  const start = (Math.floor(t0 / 86_400_000) * 137) % symbols.length;

  for (let i = 0; i < symbols.length; i++) {
    if (Date.now() - t0 > DAILY_DEADLINE_MS) {
      skippedByTime = symbols.length - i;
      break;
    }
    const code = symbols[(start + i) % symbols.length];
    try {
      let r: Awaited<ReturnType<typeof collectOne>>;
      try {
        r = await collectOne(code, today, token, t0);
      } catch {
        await sleep(1000);
        r = await collectOne(code, today, token, t0);
      }
      if (r.backfilled) backfilledCount++;
      addedRows += r.merged.added;
      updatedRows += r.merged.updated;
      const last = r.merged.days[r.merged.days.length - 1]?.date ?? null;
      if (last && (!latestDate || last > latestDate)) latestDate = last;
      successCount++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failures.push({ symbol: code, error: msg });
      if (msg.includes("TIME LIMIT")) {
        abortReason = `KIS 조회 가능 시간이 아니라서 멈춤 (${msg}). 남은 ${symbols.length - i - 1}종목 시도 안 함`;
        break;
      }
    }
  }

  const status: CollectStatus = {
    label,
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
    note: [opts.note, abortReason].filter(Boolean).join(" / ") || undefined,
    failures: failures.slice(0, 20),
  };
  await redis.set(statusKey, status, { ex: 14 * 24 * 3600 });
  console.log(
    `[investor-detail-collect:${label}] ${successCount}/${symbols.length} 성공, 실패 ${failures.length}, 시간초과 건너뜀 ${skippedByTime}, 과거채움 ${backfilledCount}, +${addedRows}행 / 갱신 ${updatedRows}행, 최신 ${latestDate}`
  );
  return status;
}
