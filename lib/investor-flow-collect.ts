/**
 * 투자자 동향 매일 수집 — 실행 함수 (cron investor-flow-collect 가 부른다).
 *
 * 2026-12-27 에 고친 이유: 한 종목씩 차례로 처리하다 300초 제한에 매일 걸려,
 * 목록 뒤쪽 종목(코스닥 중소형)이 한 번도 저장되지 않았다. 상태 기록도 맨 끝에만 남겨서
 * 멈춘 사실이 보이지 않았다.
 *
 *  1) 4종목을 동시에 처리한다 (investor-detail-collect 와 같은 방식, KIS 초당 20회 한도 안쪽).
 *  2) 250초가 지나면 새 종목을 시작하지 않고, 못 한 종목 수를 상태에 남긴다.
 *  3) 못 하는 종목이 매일 같지 않도록 날마다 시작 위치를 바꾼다.
 *  4) 빠진 날은 3년치 보관소(Supabase investor_detail_daily)에서 채운다.
 *     두 자료의 값이 같은 것은 2026-12-27 에 4종목 × 161거래일 합계로 확인했다.
 */
import type { KisInvestorDailyEntry } from "@/lib/kis-client";
import {
  mergeArchive,
  needsBackfill,
  type ArchiveBlob,
  type ArchiveEntry,
} from "@/lib/investor-flow-archive";

const WORKERS = 4;
const SLEEP_MS = 60;
const RETRY_WAIT_MS = 1000;
const STOP_TAKING_MS = 250_000;

export interface FlowCollectStatus {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  symbolsTotal: number;
  successCount: number;
  failureCount: number;
  /** 시간이 모자라 시작하지 못한 종목 수 */
  skippedByTime: number;
  newRowsTotal: number;
  updatedRowsTotal: number;
  /** 보관소에서 채운 날 수 */
  backfilledRowsTotal: number;
  /** 보관소를 읽지 못한 종목 수 (오늘치는 저장됐고, 다음 실행 때 다시 채운다) */
  backfillFailureCount: number;
  /** 보관소 읽기 실패의 첫 이유 */
  backfillError: string | null;
  latestDate: string | null;
  failures: { symbol: string; error: string }[];
}

export interface FlowCollectDeps {
  fetchTrend: (code: string) => Promise<KisInvestorDailyEntry[]>;
  readArchive: (code: string) => Promise<ArchiveBlob | null>;
  saveArchive: (blob: ArchiveBlob) => Promise<void>;
  loadBackfill: (code: string, beforeDate: string) => Promise<ArchiveEntry[]>;
  now?: () => number;
  /** 요청이 시작된 시각. 앞선 준비 작업에 쓴 시간까지 넣어 300초 제한을 지킨다 */
  startedAt?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Supabase investor_detail_daily 한 행 (수량 = 주, 금액 = 백만원, 종가 = 원) */
export interface DetailDbRow {
  date: string;
  close: number | null;
  foreign_qty: number;
  foreign_amt: number;
  institution_qty: number;
  institution_amt: number;
  individual_qty: number;
  individual_amt: number;
}

/** 금액을 백만원 → 원으로 바꿔 저장 형식에 맞춘다 */
export function detailRowToArchive(r: DetailDbRow): ArchiveEntry {
  const WON = 1_000_000;
  return {
    date: r.date,
    close: r.close == null ? null : Number(r.close),
    foreignShares: Number(r.foreign_qty),
    institutionShares: Number(r.institution_qty),
    individualShares: Number(r.individual_qty),
    foreignValue: Number(r.foreign_amt) * WON,
    institutionValue: Number(r.institution_amt) * WON,
    individualValue: Number(r.individual_amt) * WON,
  };
}

export async function runInvestorFlowCollect(
  symbols: string[],
  deps: FlowCollectDeps
): Promise<FlowCollectStatus> {
  if (symbols.length === 0) throw new Error("universe is empty");
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const t0 = deps.startedAt ?? now();
  const failures: { symbol: string; error: string }[] = [];
  let successCount = 0;
  let newRowsTotal = 0;
  let updatedRowsTotal = 0;
  let backfilledRowsTotal = 0;
  let backfillFailureCount = 0;
  let backfillError: string | null = null;
  let latestDate: string | null = null;

  const collectOne = async (code: string) => {
    const incoming = await deps.fetchTrend(code);
    await sleep(SLEEP_MS);
    // 빈 응답을 성공으로 세면 빠진 종목이 드러나지 않는다
    if (incoming.length === 0) throw new Error("KIS 응답에 자료가 없음");
    const existing = await deps.readArchive(code);

    let backfill: ArchiveEntry[] = [];
    let backfilledAt = existing?.backfilledAt;
    if (needsBackfill(existing, incoming)) {
      const first = incoming.reduce((m, r) => (r.date < m ? r.date : m), incoming[0].date);
      try {
        backfill = await deps.loadBackfill(code, first);
        backfilledAt = new Date(now()).toISOString();
      } catch (e) {
        // 채우기에 실패해도 오늘치는 저장한다. 표시를 지워 다음 실행에서 다시 채운다
        backfilledAt = undefined;
        backfillFailureCount++;
        // 500종목이 같은 이유로 실패할 수 있어 첫 이유만 남긴다
        backfillError ??= `${code}: ${e instanceof Error ? e.message : String(e)}`;
      }
    }

    const m = mergeArchive(existing?.entries ?? [], incoming, backfill);
    await deps.saveArchive({
      symbol: code,
      entries: m.entries,
      updatedAt: new Date(now()).toISOString(),
      ...(backfilledAt ? { backfilledAt } : {}),
    });
    return m;
  };

  const start = (Math.floor(t0 / 86_400_000) * 137) % symbols.length;
  let next = 0; // 다음에 시작할 순번 (작업자들이 나눠 가져감)
  const worker = async () => {
    while (next < symbols.length && now() - t0 < STOP_TAKING_MS) {
      const code = symbols[(start + next++) % symbols.length];
      try {
        let m: Awaited<ReturnType<typeof collectOne>>;
        try {
          m = await collectOne(code);
        } catch {
          await sleep(RETRY_WAIT_MS);
          m = await collectOne(code);
        }
        successCount++;
        newRowsTotal += m.added;
        updatedRowsTotal += m.updated;
        backfilledRowsTotal += m.backfilled;
        const last = m.entries[m.entries.length - 1]?.date ?? null;
        if (last && (!latestDate || last > latestDate)) latestDate = last;
      } catch (e) {
        failures.push({ symbol: code, error: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));

  const t1 = now();
  return {
    startedAt: new Date(t0).toISOString(),
    finishedAt: new Date(t1).toISOString(),
    durationMs: t1 - t0,
    symbolsTotal: symbols.length,
    successCount,
    failureCount: failures.length,
    skippedByTime: symbols.length - next,
    newRowsTotal,
    updatedRowsTotal,
    backfilledRowsTotal,
    backfillFailureCount,
    backfillError,
    latestDate,
    // 보고용으로 처음 20개만 유지 (Redis 비대화 방지)
    failures: failures.slice(0, 20),
  };
}
