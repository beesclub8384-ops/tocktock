/**
 * 판정 이유 · 확인 못 한 자료 · 자주 켜지는 신호 표시 (업그레이드 1단계, 결정 로그 26장)
 *
 * 카드와 상세 페이지 상단이 같이 쓴다. 문장은 lib/observatory-reasons.ts 가 판정 결과에서 만들고,
 * 여기서는 그리기만 한다. "use client" 를 넣지 않는다 (서버 컴포넌트에서 쓴다).
 */
import type { IndicatorSnapshot } from "./snapshots";
import { sinceText } from "@/lib/observatory-layers";
import { FREQUENT_FIRING_PCT } from "./firing-rate";

/** 색이 없을 때(판정 보류·확인 불가) 배지에 쓸 말 */
export function neutralBadgeLabel(snap: IndicatorSnapshot): string {
  if ((snap.missing?.length ?? 0) > 0) return snap.value ? "일부 확인 불가" : "확인 불가";
  if (snap.value) return "판정 보류";
  return "수집 대기";
}

const BOX: Record<"caution" | "warning", string> = {
  caution:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
  warning: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200",
};
const NEUTRAL =
  "border-zinc-300 bg-zinc-50 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300";

/** 자주 켜지는 신호 한 줄 */
function frequentText(snap: IndicatorSnapshot): string | null {
  if (!snap.frequent || snap.frequent.length === 0) return null;
  const list = snap.frequent.map((f) => `${f.label ? `${f.label} ` : ""}${f.pct.toFixed(1)}%`).join(", ");
  return `자주 켜지는 신호입니다. 판정할 수 있었던 과거 시점의 ${list}에서 주의 이상이었습니다(${FREQUENT_FIRING_PCT}%를 넘으면 표시합니다).`;
}

/** 카드와 상세 상단에 넣는 묶음. 보여 줄 것이 없으면 아무것도 그리지 않는다 */
export function ReasonNotice({ snap, className = "" }: { snap: IndicatorSnapshot; className?: string }) {
  const fired = snap.status === "caution" || snap.status === "warning" ? snap.status : null;
  const reasons = snap.reasons ?? [];
  const missing = snap.missing ?? [];
  const frequent = frequentText(snap);
  if (reasons.length === 0 && missing.length === 0 && !frequent && !snap.pendingReason) return null;
  const line = "rounded-md border px-2.5 py-1.5 text-xs leading-relaxed";
  return (
    <div className={`space-y-1.5 ${className}`}>
      {fired &&
        reasons.map((r) => (
          <p key={r.text} className={`${line} ${BOX[r.level]}`}>
            <strong>켜진 이유:</strong> {r.text}
            {snap.since?.[r.id] && <> {sinceText(snap.since[r.id], r.level)}입니다.</>}
          </p>
        ))}
      {missing.length > 0 && (
        <p className={`${line} ${NEUTRAL}`}>
          <strong>확인하지 못한 자료:</strong> {missing.join(", ")}.{" "}
          {fired ? "위 판정은 확인한 자료만으로 낸 것입니다." : "그래서 정상이라고 말할 수 없습니다."}
        </p>
      )}
      {snap.status === null && snap.pendingReason && (
        <p className={`${line} ${NEUTRAL}`}>
          <strong>판정을 미룬 이유:</strong> {snap.pendingReason}
        </p>
      )}
      {frequent && <p className="text-xs leading-relaxed text-zinc-500">{frequent}</p>}
    </div>
  );
}
