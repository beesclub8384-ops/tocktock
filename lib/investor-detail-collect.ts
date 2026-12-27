/**
 * 투자자 세부 동향 매일 수집 — 공통 실행 함수.
 * 중소형주(기존 추적 종목)와 대형주(시총 1조원 이상) cron 이 같이 쓴다.
 *
 *  1) 종목마다 최근 30거래일을 받아 Supabase(investor_detail_daily)에 덮어쓴다
 *     (전날 값 정정 반영). 3년치 과거는 이미 있으므로 따로 채우지 않는다.
 *  2) 4종목을 동시에 처리한다 (각 호출 사이 60ms → 초당 20회 한도 안쪽).
 *     2026-12-01 첫 저녁 실행에서 한 종목씩 처리하니 270초에 약 130종목만 끝나 바꿨다.
 *  3) 실패하면 1초 뒤 한 번 다시 시도한다 (KIS "초당 거래건수 초과" 대비).
 *  4) KIS 가 "TIME LIMIT"(KST 00:00~15:40 조회 불가)로 거절하면 새 종목을 더 시작하지 않고
 *     멈춘다. 상태의 note 에 이유를 남긴다.
 *  5) 235초가 지나면 새 종목을 시작하지 않고, 남은 종목 수를 상태에 남긴다.
 *     건너뛰는 종목이 매일 같지 않도록 날마다 시작 위치를 바꾼다.
 *  6) 95% 이상 성공해야 "제대로 끝난 수집"(ok)이다. 빈 응답은 성공으로 세지 않는다.
 *     ok 가 아니면 cron 이 500 을 돌려주고, 화면은 lastOkAt 으로 갱신이 멈췄는지 판단한다.
 */
import { redis } from "./redis.ts";
import { getKisToken } from "./kis-client.ts";
import {
  fetchInvestorDetailPage,
  kstTodayYmd,
  toInvestorDetailDbRow,
} from "./investor-detail.ts";
import { requireDb } from "./ant-trend/supabase.ts";

const WORKERS = 4;
const SLEEP_MS = 60;
const STOP_TAKING_MS = 235_000;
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
  /** 응답은 왔지만 저장할 날이 하나도 없던 종목 수 */
  emptyCount: number;
  savedRows: number;
  latestDate: string | null;
  /** 마지막 날(latestDate) 자료가 없는 종목 (거래정지 등, 앞 20개) */
  behindCount: number;
  behind: string[];
  /** 이번 수집이 제대로 끝났는지 */
  ok: boolean;
  /** 마지막으로 제대로 끝난 때 */
  lastOkAt: string | null;
  note?: string;
  failures: { symbol: string; error: string }[];
}

/** 이만큼은 성공해야 제대로 끝난 수집으로 본다 */
const OK_RATE = 0.95;

/** 저장한 행 수와 마지막 날짜 */
async function collectOne(code: string, today: string, token: string) {
  const incoming = await fetchInvestorDetailPage(code, today, token);
  await sleep(SLEEP_MS);
  if (incoming.length === 0) return { rows: 0, last: null };
  const { error } = await requireDb()
    .from("investor_detail_daily")
    .upsert(incoming.map((d) => toInvestorDetailDbRow(code, d)), { onConflict: "code,date" })
    .abortSignal(AbortSignal.timeout(15_000));
  if (error) throw new Error(`Supabase 저장 실패: ${error.message}`);
  return { rows: incoming.length, last: incoming[incoming.length - 1].date };
}

/** 저장된 상태가 제대로 끝난 수집이었는지 (2026-12-27 이전 기록에는 ok 칸이 없다) */
export function lastOkOf(s: Partial<CollectStatus> | null): string | null {
  if (!s) return null;
  if (s.lastOkAt !== undefined) return s.lastOkAt;
  return s.symbolsTotal && (s.successCount ?? 0) >= s.symbolsTotal * OK_RATE ? (s.finishedAt ?? null) : null;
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
  let emptyCount = 0;
  let savedRows = 0;
  const lastDates = new Map<string, string>();
  let abortReason: string | null = null;

  const token = await getKisToken();
  const today = kstTodayYmd();
  const start = (Math.floor(t0 / 86_400_000) * 137) % symbols.length;
  let next = 0; // 다음에 시작할 순번 (여러 작업자가 나눠 가져감)

  const worker = async () => {
    while (next < symbols.length && !abortReason && Date.now() - t0 < STOP_TAKING_MS) {
      const code = symbols[(start + next++) % symbols.length];
      try {
        let got: Awaited<ReturnType<typeof collectOne>>;
        try {
          got = await collectOne(code, today, token);
        } catch (e) {
          if (e instanceof Error && e.message.includes("TIME LIMIT")) throw e;
          await sleep(1000);
          got = await collectOne(code, today, token);
        }
        if (!got.last) {
          emptyCount++;
          continue;
        }
        savedRows += got.rows;
        lastDates.set(code, got.last);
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

  // 네 작업자가 끝에서 동시에 next 를 올려도 symbols.length 를 넘지 않는다 (while 조건과 next++ 사이에 await 가 없음)
  const skippedByTime = symbols.length - next;
  const latestDate = [...lastDates.values()].reduce<string | null>((m, d) => (m == null || d > m ? d : m), null);
  const behind = [...lastDates].filter(([, d]) => d !== latestDate).map(([c]) => c);
  const finishedAt = new Date().toISOString();
  const ok = !abortReason && successCount >= symbols.length * OK_RATE;
  const prev = await redis.get<CollectStatus>(statusKey).catch(() => null);
  const status: CollectStatus = {
    label,
    startedAt: new Date(t0).toISOString(),
    finishedAt,
    durationMs: Date.now() - t0,
    symbolsTotal: symbols.length,
    successCount,
    failureCount: failures.length,
    skippedByTime,
    emptyCount,
    savedRows,
    latestDate,
    behindCount: behind.length,
    behind: behind.slice(0, 20),
    ok,
    lastOkAt: ok ? finishedAt : lastOkOf(prev),
    note: [opts.note, abortReason].filter(Boolean).join(" / ") || undefined,
    failures: failures.slice(0, 20),
  };
  await redis.set(statusKey, status, { ex: 60 * 24 * 3600 });
  console.log(
    `[investor-detail-collect:${label}] ${successCount}/${symbols.length} 성공, 실패 ${failures.length}, 빈 응답 ${emptyCount}, 시작 못 한 종목 ${skippedByTime}, 저장 ${savedRows}행, 최신 ${latestDate}(이 날이 없는 종목 ${behind.length})`
  );
  return status;
}
