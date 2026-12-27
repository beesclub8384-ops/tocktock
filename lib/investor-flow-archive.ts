/**
 * 투자자 동향 누적 저장소 — KIS 30거래일 한계를 시간으로 극복.
 *
 * 매일 새벽 cron이 추적 대상 종목 약 500개에 대해 KIS 데이터를 받아 여기에 누적 저장한다.
 * 시간이 지날수록 archive가 쌓여 30일+ 과거에서도 외국인·기관·개인 + 거래대금이 표시된다.
 *
 * 저장 구조 (per symbol — 한 키에 모든 날짜):
 *   key   = investor-flow:archive:{symbol}
 *   value = { symbol, entries: [...], updatedAt }
 *
 * 저장 부담 (Upstash 256MB 한도):
 *   500종목 × 365일 × ≈140B = ≈26MB / 1년
 *   500종목 × 1825일 × ≈140B = ≈130MB / 5년
 */

import { redis } from "@/lib/redis";

export interface ArchiveEntry {
  /** YYYY-MM-DD (KST) */
  date: string;
  /** 종가 (원). 없으면 null */
  close: number | null;
  /** 순매수 수량 (주). 매수=양수, 매도=음수 */
  foreignShares: number;
  institutionShares: number;
  individualShares: number;
  /** 순매수 대금 (원). KIS 미제공 행은 null */
  foreignValue: number | null;
  institutionValue: number | null;
  individualValue: number | null;
}

export interface ArchiveBlob {
  symbol: string;
  entries: ArchiveEntry[];
  updatedAt: string;
  /** 3년치 보관소(Supabase)로 빈 날을 채운 시각. 없으면 아직 채운 적이 없다 */
  backfilledAt?: string;
}

/** 이 저장소가 시작된 날. 빈 날은 이 날짜부터 채운다 (용량 때문에 더 과거는 넣지 않는다) */
export const ARCHIVE_START_DATE = "2026-03-19";

const KEY = (symbol: string) => `investor-flow:archive:${symbol}`;
/** TTL 5년 — 주기적 갱신으로 사실상 영구 보관, 추적 중단 종목은 자연 소멸 */
const TTL_SEC = 5 * 365 * 24 * 60 * 60;

export async function loadArchive(symbol: string): Promise<ArchiveBlob | null> {
  const code = symbol.replace(/\.[A-Z]{2,3}$/, "").trim();
  if (!/^\d{6}$/.test(code)) return null;
  try {
    return await redis.get<ArchiveBlob>(KEY(code));
  } catch {
    return null;
  }
}

/** [startDate, endDate] 범위 내 항목만 반환 (오름차순) */
export async function loadArchiveRange(
  symbol: string,
  startDate: string,
  endDate: string
): Promise<ArchiveEntry[]> {
  const blob = await loadArchive(symbol);
  if (!blob) return [];
  return blob.entries
    .filter((e) => e.date >= startDate && e.date <= endDate)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 빈 날을 채워야 하는가.
 *  - 한 번도 채운 적이 없거나
 *  - 마지막 저장일과 이번에 받은 첫날 사이가 끊겨 있으면 (KIS는 최근 30거래일만 준다) 채운다.
 */
export function needsBackfill(
  existing: ArchiveBlob | null,
  incoming: { date: string }[]
): boolean {
  if (incoming.length === 0) return false;
  if (!existing?.backfilledAt || existing.entries.length === 0) return true;
  const firstIncoming = incoming.reduce((m, r) => (r.date < m ? r.date : m), incoming[0].date);
  const lastExisting = existing.entries.reduce((m, r) => (r.date > m ? r.date : m), "");
  return lastExisting < firstIncoming;
}

/**
 * 저장분·보충분·새 응답을 합친다 (순수 함수).
 * 같은 날짜가 겹치면 새 KIS 응답 > 기존 저장분 > 보충분 순으로 쓴다
 * (KIS 값은 나중에 정정될 수 있어 새 응답이 우선, 보충분은 빈 날에만 들어간다).
 */
export function mergeArchive(
  existing: ArchiveEntry[],
  incoming: ArchiveEntry[],
  backfill: ArchiveEntry[] = []
): { entries: ArchiveEntry[]; added: number; updated: number; backfilled: number } {
  const map = new Map(existing.map((e) => [e.date, e]));
  let added = 0;
  let updated = 0;
  let backfilled = 0;
  for (const r of incoming) {
    if (map.has(r.date)) updated++;
    else added++;
    map.set(r.date, r);
  }
  for (const r of backfill) {
    if (map.has(r.date)) continue;
    map.set(r.date, r);
    backfilled++;
  }
  const entries = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { entries, added, updated, backfilled };
}

/** 저장분을 읽는다. 읽기 오류를 "없음"으로 바꾸지 않는다 — 덮어쓰면 과거가 사라지기 때문 */
export async function readArchiveStrict(code: string): Promise<ArchiveBlob | null> {
  return (await redis.get<ArchiveBlob>(KEY(code))) ?? null;
}

export async function saveArchive(blob: ArchiveBlob): Promise<void> {
  await redis.set(KEY(blob.symbol), blob, { ex: TTL_SEC });
}

export interface TrackingMetadata {
  /** 누적 데이터 첫 날짜 (없으면 null) */
  firstDate: string | null;
  /** 누적 데이터 마지막 날짜 */
  lastDate: string | null;
  /** 거래일 기준 누적 일수 */
  daysTracked: number;
  /** 마지막 갱신 시각 (ISO) */
  updatedAt: string | null;
}

export async function getTrackingMetadata(symbol: string): Promise<TrackingMetadata> {
  const blob = await loadArchive(symbol);
  if (!blob || blob.entries.length === 0) {
    return { firstDate: null, lastDate: null, daysTracked: 0, updatedAt: null };
  }
  return {
    firstDate: blob.entries[0].date,
    lastDate: blob.entries[blob.entries.length - 1].date,
    daysTracked: blob.entries.length,
    updatedAt: blob.updatedAt,
  };
}
