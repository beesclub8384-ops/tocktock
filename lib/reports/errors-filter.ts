import type { LastRun, ReportError } from "./types";

/**
 * /reports 오류 상자용 — "아직 해결 안 된 오류"만 고른다 (순수 함수).
 *
 * 해결 판정: 같은 출처(sourceId)가 오류 시각(e.at)보다 뒤에 오류 없이 한 번이라도
 * 수집을 마쳤으면 해결된 것으로 본다. 예) 11/17 bls-cpi 403 → 11/29 bls-cpi 오류 0건 → 숨김.
 *
 * 출처별 마지막 성공 시각 = max(
 *   reports:lastOk[sourceId]                       — 출처가 오류 없이 끝날 때마다 기록,
 *   lastRun.at (lastRun 안의 그 출처 errors 가 0건일 때) — lastOk 키가 생기기 전 기록 대비
 * )
 * lastRun.sources 에 그 출처가 없으면(단일 출처 수동 실행 등) lastRun 은 판정에 쓰지 않는다.
 *
 * Redis 의 reports:errors 기록은 지우지 않는다. 화면 표시만 거른다.
 */
export function lastOkBySource(
  okMap: Record<string, string> | null,
  lastRun: LastRun | null
): Record<string, string> {
  const result: Record<string, string> = { ...(okMap ?? {}) };
  if (lastRun) {
    for (const s of lastRun.sources ?? []) {
      if (s.errors.length !== 0) continue;
      const prev = result[s.sourceId];
      if (!prev || Date.parse(lastRun.at) > Date.parse(prev)) result[s.sourceId] = lastRun.at;
    }
  }
  return result;
}

export function unresolvedErrors(
  errors: ReportError[],
  lastOk: Record<string, string>,
  limit = 5
): ReportError[] {
  return errors
    .filter((e) => {
      const ok = lastOk[e.sourceId];
      return !ok || Date.parse(ok) <= Date.parse(e.at);
    })
    .slice(0, limit);
}
