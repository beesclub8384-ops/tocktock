/**
 * 조건으로 찾은 종목 — 최근 10거래일 외국인·기관은 순매수, 개인은 순매도인 종목 (서버 전용).
 * 규칙은 lib/investor-flow-core.ts 의 scanStocks. 이후 수익을 예측하는 신호가 아니다
 * (과거 시험: docs/investor-flow-audit-20261227.md).
 *
 * 자료: Supabase(하루 늦은 저녁) + 새벽에 받아 둔 Redis 누적분의 더 최근 날짜.
 * 저장된 결과가 없으면 "준비 중"으로 두지 않고 그 자리에서 계산한다.
 */
import { redis } from "@/lib/redis";
import { loadArchive } from "@/lib/investor-flow-archive";
import { stockNames } from "@/lib/investor-flow-names";
import { loadDatesByCode, loadTradingDates } from "@/lib/investor-flow-store";
import { fullDates, kstDate, SCAN_CAP_MAX, SCAN_CAP_MIN, SCAN_DAYS, scanStocks, type ScanResult, type ScanRow } from "@/lib/investor-flow-core";

const RESULT_KEY = "accumulation-scan:v2";
const RESULT_TTL_SEC = 14 * 24 * 60 * 60;
/** 이보다 오래된 결과는 화면을 열 때 다시 계산한다 (저녁에 들어온 자료 반영) */
const FRESH_MS = 6 * 3600 * 1000;
const ARCHIVE_BATCH = 30;

export async function runScan(): Promise<ScanResult> {
  const { map: info, full } = await stockNames();
  // 시가총액이 없으면 "조건에 맞는 종목 없음"이라는 틀린 결과가 나오므로 멈춘다
  if (!full) throw new Error("종목 목록(시가총액)을 받지 못함");
  const yesterday = kstDate(-1);
  const dates = (await loadTradingDates(kstDate(-45), yesterday)).slice(-(SCAN_DAYS + 3));
  if (dates.length === 0) throw new Error("거래일 자료가 없음");
  const inRange = (c: string) => !!info[c] && info[c].cap >= SCAN_CAP_MIN && info[c].cap <= SCAN_CAP_MAX;
  const rows = new Map([...(await loadDatesByCode(dates))].filter(([c]) => inRange(c)));
  const tradingDates = fullDates(rows);

  // 새벽에 받아 둔 더 최근 날을 잇는다
  const lastStored = dates[dates.length - 1];
  const codes = [...rows.keys()];
  const fresh = new Map<string, number>();
  let tracked = 0;
  for (let i = 0; i < codes.length; i += ARCHIVE_BATCH) {
    await Promise.all(
      codes.slice(i, i + ARCHIVE_BATCH).map(async (code) => {
        const entries = (await loadArchive(code))?.entries ?? [];
        if (entries.some((e) => e.date === lastStored)) tracked++;
        for (const e of entries) {
          if (e.date <= lastStored || e.date > yesterday || e.foreignValue == null || e.institutionValue == null || e.individualValue == null) continue;
          const row: ScanRow = { date: e.date, close: e.close, foreign: e.foreignValue, institution: e.institutionValue, individual: e.individualValue };
          rows.get(code)!.push(row);
          fresh.set(e.date, (fresh.get(e.date) ?? 0) + 1);
        }
      })
    );
  }
  // 새벽 수집은 추적 목록만 하므로, 다 들어왔는지는 그 목록끼리 센다 (전체로 세면 최신 하루가 버려질 수 있다)
  for (const d of [...fresh.keys()].sort()) if (tracked >= 100 && fresh.get(d)! >= tracked * 0.9) tradingDates.push(d);
  const result = scanStocks(rows, info, tradingDates);
  if (!result || result.checked < 100) throw new Error(`살펴본 종목이 너무 적음: ${result?.checked ?? 0}`);
  await redis.set(RESULT_KEY, result, { ex: RESULT_TTL_SEC });
  return result;
}

/** 저장된 결과. 없거나 오래됐으면 다시 계산하고, 계산이 안 되면 마지막 결과라도 준다 */
export async function getScan(): Promise<ScanResult> {
  const saved = await redis.get<ScanResult>(RESULT_KEY).catch(() => null);
  if (saved && Date.now() - Date.parse(saved.generatedAt) < FRESH_MS) return saved;
  try {
    return await runScan();
  } catch (e) {
    console.error("[accumulation-scan]", e);
    if (saved) return saved;
    throw e;
  }
}
