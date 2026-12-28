/**
 * 판정 기록 — "이 사이트가 그날 실제로 무엇이라고 판정했는가" (업그레이드 1단계, 결정 로그 26장)
 *
 * 저장된 시계열로 과거 판정을 다시 계산할 수는 있지만, 자료가 나중에 고쳐지면 결과도 바뀐다. 그날 실제 판정은
 * 그날 적어 두지 않으면 되살릴 수 없어서 수집 cron 이 끝날 때마다 남긴다.
 *
 *  - 첫 실행은 기준선(baseline)만 적고 변화로 치지 않는다.
 *  - 그 뒤로는 상태가 바뀔 때만 changes 에 한 줄 더한다. 갈래(예금의 주간·분기 등)도 따로 본다.
 *  - 확인 불가(자료 없음)는 상태 변화로 치지 않는다. 마지막으로 확인한 상태를 그대로 둔다.
 *  - 판정 보류(null)는 실제 상태라 변화로 적는다.
 * 화면 표시는 2B단계에서 한다. 지금은 쓰기만 한다.
 */
import type { ObservatoryStatus } from "@/lib/observatory-constants";
import type { ReasonComponent } from "@/lib/observatory-reasons";

export const STATUS_LOG_KEY = "observatory:status-log";
/** 변화 기록은 최근 이만큼만 둔다 (한 줄 약 150바이트) */
export const STATUS_LOG_KEEP = 1000;

export interface StatusChange {
  /** 이 사이트가 변화를 확인한 시각 (ISO, UTC) — 자료 기준일이 아니다 */
  at: string;
  indicator: string;
  /** 갈래 id. 지표 전체의 최종 판정이면 "overall" */
  component: string;
  from: ObservatoryStatus | null;
  to: ObservatoryStatus | null;
}

export interface StatusLog {
  baselineAt: string;
  /** 마지막으로 점검을 마친 시각 — 변화가 없어도 갱신된다 */
  checkedAt: string;
  /** "지표/갈래" → 마지막으로 확인한 상태 */
  current: Record<string, ObservatoryStatus | null>;
  changes: StatusChange[];
}

export interface StatusObservation {
  status: ObservatoryStatus | null;
  components: ReasonComponent[];
}

const isTime = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));

export function isStatusLog(v: unknown): v is StatusLog {
  const o = v as StatusLog | null;
  return !!o && typeof o === "object" && isTime(o.baselineAt) && isTime(o.checkedAt) && !!o.current && Array.isArray(o.changes);
}

/** 이전 기록에 이번 관찰을 더한 새 기록을 돌려준다 (순수 함수 — 저장은 부르는 쪽) */
export function nextStatusLog(
  prev: StatusLog | null,
  observed: Record<string, StatusObservation>,
  at: string
): StatusLog {
  const current = { ...(prev?.current ?? {}) };
  const changes = [...(prev?.changes ?? [])];
  const see = (indicator: string, component: string, to: ObservatoryStatus | null) => {
    const k = `${indicator}/${component}`;
    // 처음 보는 지표·갈래는 기준선만 적는다 (지표를 새로 추가한 날이 "변화" 로 남지 않게)
    if (k in current && current[k] !== to) changes.push({ at, indicator, component, from: current[k], to });
    current[k] = to;
  };
  for (const [indicator, o] of Object.entries(observed)) {
    if (o.components.length === 0) continue; // 통째로 못 읽음
    for (const c of o.components) if (!c.missing) see(indicator, c.id, c.status);
    if (!o.components.some((c) => c.missing)) see(indicator, "overall", o.status);
  }
  return { baselineAt: prev?.baselineAt ?? at, checkedAt: at, current, changes: changes.slice(-STATUS_LOG_KEEP) };
}
