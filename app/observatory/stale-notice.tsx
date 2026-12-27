/**
 * 오래된 자료 경고 표시 (미션 13) — 카드 · 섹션 요약 · 상세 페이지 상단이 같이 쓴다.
 *
 * 판정 값과 색은 건드리지 않는다. "마지막 자료가 언제이고, 판정은 그 시점 기준" 이라는 사실만 덧붙인다.
 * 지연 기준과 근거: lib/observatory-freshness.ts
 *
 * ⚠ "use client" 를 넣지 않는다 (서버 컴포넌트에서 쓴다). 상세 상단 알림은 Redis 를 읽는 async 서버 컴포넌트다.
 */
import { describeStalePart, type StalePart } from "@/lib/observatory-freshness";
import { findIndicator, type ObservatoryIndicatorKey } from "@/lib/observatory-catalog";
import { ReasonNotice } from "./reason-notice";
import { loadSnapshots, type IndicatorSnapshot } from "./snapshots";

const BOX_CLASS =
  "rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200";

/** "자료 지연: 마지막 자료 2026-06-30(2026년 2분기), 이 판정은 그 시점 기준입니다." */
export function staleSentence(parts: StalePart[]): string {
  return `자료 지연: 마지막 자료 ${parts.map(describeStalePart).join(", ")}, 이 판정은 그 시점 기준입니다.`;
}

/** 카드 안 한 줄 */
export function StaleCardLine({ stale }: { stale: StalePart[] | null | undefined }) {
  if (!stale || stale.length === 0) return null;
  return (
    <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
      {staleSentence(stale)}
    </p>
  );
}

/** 섹션 요약 아래 한 줄 — 지연된 지표만 이름과 마지막 자료를 나열한다 */
export function SectionStaleLine({
  keys,
  snapshots,
  className = "",
}: {
  keys: ObservatoryIndicatorKey[];
  snapshots: Partial<Record<ObservatoryIndicatorKey, IndicatorSnapshot>>;
  className?: string;
}) {
  const delayed = keys
    .map((k) => ({ k, stale: snapshots[k]?.stale }))
    .filter((x): x is { k: ObservatoryIndicatorKey; stale: StalePart[] } => !!x.stale && x.stale.length > 0);
  if (delayed.length === 0) return null;
  const list = delayed
    .map(({ k, stale }) => `${findIndicator(k)?.indicator.name ?? k}(마지막 자료 ${stale.map(describeStalePart).join(", ")})`)
    .join(", ");
  return (
    <p className={`${BOX_CLASS} text-xs ${className}`}>
      자료 지연: {list}. {delayed.length > 1 ? "이 지표들의" : "이 지표의"} 판정은 마지막 자료 시점 기준입니다.
    </p>
  );
}

/**
 * 상세 페이지 상단 알림 — 켜진 이유·확인 못 한 자료(업그레이드 1단계)와 오래된 자료 경고(미션 13).
 * 브레드크럼 바로 아래에 붙는다(브레드크럼이 이 컴포넌트를 그린다).
 * 스냅샷을 못 읽으면 아무것도 그리지 않는다 — 본문은 그대로 뜬다.
 * 발동 비율은 상세 본문에 이미 있어 여기서는 계산하지 않는다.
 */
export async function IndicatorTopNotice({ indicator }: { indicator: ObservatoryIndicatorKey }) {
  let snap: IndicatorSnapshot | undefined;
  try {
    snap = (await loadSnapshots([indicator], { since: true }))[indicator];
  } catch (e) {
    console.error(`[observatory/stale-notice] ${indicator} 스냅샷 읽기 실패:`, e);
    return null;
  }
  if (!snap) return null;
  const stale = snap.stale;
  return (
    <>
      <ReasonNotice snap={snap} className="mb-4" />
      {stale && stale.length > 0 && (
        <div role="status" className={`mb-4 ${BOX_CLASS}`}>
          <strong>자료 지연:</strong> 마지막 자료 {stale.map(describeStalePart).join(", ")}, 이 판정은 그 시점
          기준입니다. 평소 발표 간격으로 보면 새 자료가 나왔을 시점이 지났지만 아직 반영되지 않았습니다.
        </div>
      )}
    </>
  );
}
