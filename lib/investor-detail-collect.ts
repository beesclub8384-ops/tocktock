/**
 * 투자자 세부 동향 매일 수집 — 공통 실행 함수.
 * 중소형주(기존 추적 종목)와 대형주(시총 1조원 이상) cron 이 같이 쓴다.
 *
 *  1) 종목마다 최근 30거래일을 받아 Redis 저장분과 Supabase(investor_detail_daily)에
 *     덮어쓴다 (전날 값 정정 반영). 3년치 과거는 Supabase 에 이미 있으므로 따로 채우지 않는다.
 *  2) 4종목을 동시에 처리한다 (각 호출 사이 60ms → 초당 20회 한도 안쪽).
 *     2026-12-01 첫 저녁 실행에서 한 종목씩 처리하니 270초에 약 130종목만 끝나 바꿨다.
 *  3) 실패하면 1초 뒤 한 번 다시 시도한다 (KIS "초당 거래건수 초과" 대비).
 *  4) KIS 가 "TIME LIMIT"(KST 00:00~15:40 조회 불가)로 거절하면 새 종목을 더 시작하지 않고
 *     멈춘다. 상태의 note 에 이유를 남긴다.
 *  5) 250초가 지나면 새 종목을 시작하지 않고, 남은 종목 수를 상태에 남긴다.
 *     건너뛰는 종목이 매일 같지 않도록 날마다 시작 위치를 바꾼다.
 */
import { redis } from "./redis.ts";
import { getKisToken } from "./kis-client.ts";
import {
  fetchInvestorDetailPage,
  kstTodayYmd,
  loadInvestorDetail,
  mergeInvestorDetail,
  saveInvestorDetail,
  toInvestorDetailDbRow,
} from "./investor-detail.ts";
import { requireDb } from "./ant-trend/supabase.ts";

const WORKERS = 4;
const SLEEP_MS = 60;
const STOP_TAKING_MS = 250_000;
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
  addedRows: number;
  updatedRows: number;
  latestDate: string | null;
  note?: string;
  failures: { symbol: string; error: string }[];
}

async function collectOne(code: string, today: string, token: string) {
  const incoming = await fetchInvestorDetailPage(code, today, token);
  await sleep(SLEEP_MS);

  const existing = (await loadInvestorDetail(code))?.days ?? [];
  const merged = mergeInvestorDetail(existing, incoming);
  await saveInvestorDetail(code, merged.days);
  // 3년치 보관소(Supabase)에도 같은 날짜들을 덮어쓴다 — 페이지와 백테스트가 이쪽을 읽는다
  if (incoming.length > 0) {
    const { error } = await requireDb()
      .from("investor_detail_daily")
      .upsert(incoming.map((d) => toInvestorDetailDbRow(code, d)), { onConflict: "code,date" });
    if (error) throw new Error(`Supabase 저장 실패: ${error.message}`);
  }
  return merged;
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
  let addedRows = 0;
  let updatedRows = 0;
  let latestDate: string | null = null;
  let abortReason: string | null = null;

  const token = await getKisToken();
  const today = kstTodayYmd();
  const start = (Math.floor(t0 / 86_400_000) * 137) % symbols.length;
  let next = 0; // 다음에 시작할 순번 (여러 작업자가 나눠 가져감)

  const worker = async () => {
    while (next < symbols.length && !abortReason && Date.now() - t0 < STOP_TAKING_MS) {
      const code = symbols[(start + next++) % symbols.length];
      try {
        let merged: Awaited<ReturnType<typeof collectOne>>;
        try {
          merged = await collectOne(code, today, token);
        } catch (e) {
          if (e instanceof Error && e.message.includes("TIME LIMIT")) throw e;
          await sleep(1000);
          merged = await collectOne(code, today, token);
        }
        addedRows += merged.added;
        updatedRows += merged.updated;
        const last = merged.days[merged.days.length - 1]?.date ?? null;
        if (last && (!latestDate || last > latestDate)) latestDate = last;
        successCount++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        failures.push({ symbol: code, error: msg });
        if (msg.includes("TIME LIMIT")) {
          abortReason = `KIS 조회 가능 시간이 아니라서 멈춤 (${msg})`;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));

  const skippedByTime = symbols.length - next;
  const status: CollectStatus = {
    label,
    startedAt: new Date(t0).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    symbolsTotal: symbols.length,
    successCount,
    failureCount: failures.length,
    skippedByTime,
    addedRows,
    updatedRows,
    latestDate,
    note: [opts.note, abortReason].filter(Boolean).join(" / ") || undefined,
    failures: failures.slice(0, 20),
  };
  await redis.set(statusKey, status, { ex: 14 * 24 * 3600 });
  console.log(
    `[investor-detail-collect:${label}] ${successCount}/${symbols.length} 성공, 실패 ${failures.length}, 시작 못 한 종목 ${skippedByTime}, +${addedRows}행 / 갱신 ${updatedRows}행, 최신 ${latestDate}`
  );
  return status;
}
