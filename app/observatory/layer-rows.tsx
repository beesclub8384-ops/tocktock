/**
 * 압박·약점 두 줄 (업그레이드 2A단계, 결정 로그 27장) — 1층 카드와 2층 상단이 같이 쓴다.
 * "use client" 를 넣지 않는다 (서버 컴포넌트에서 쓴다).
 */
import type { ObservatoryIndicatorKey } from "@/lib/observatory-catalog";
import {
  isSlowLabel,
  LAYER_META,
  LAYERS,
  layersOf,
  layerState,
  sinceText,
  type LayerState,
} from "@/lib/observatory-layers";
import { whenText } from "@/lib/observatory-reasons";
import { STATUS_META } from "./status-style";
import { shortName, type SnapshotMap } from "./summaries";

const NEUTRAL_BADGE = "border-zinc-300 text-zinc-500 dark:border-zinc-700";

/** 켜진 신호 하나 — "SRF: 2026년 12월 18일 자료부터 주의" */
function culpritText(c: LayerState["culprits"][number]): string {
  if (!c.since) return `${c.name}: ${c.level === "warning" ? "경보" : "주의"}`;
  // 월·분기 자료는 지금 일이 아니라 그 시점 일이라, 마지막 자료 시점을 밝힌다
  const asOf = isSlowLabel(c.since.latest) && c.since.latest !== c.since.from ? ` (마지막 자료 ${whenText(c.since.latest)})` : "";
  return `${c.name}: ${sinceText(c.since, c.level)}${asOf}`;
}

export function LayerRows({
  keys,
  snapshots,
  className = "",
}: {
  keys: ObservatoryIndicatorKey[];
  snapshots: SnapshotMap;
  className?: string;
}) {
  return (
    <div className={`space-y-2 ${className}`}>
      {LAYERS.map((layer) => {
        const s = layerState(layer, keys, snapshots, shortName);
        const names = (ks: ObservatoryIndicatorKey[]) => ks.map(shortName).join(", ");
        const notes = [
          s.pending.length > 0 ? `판정 보류: ${names(s.pending)}` : null,
          s.unknown.length > 0 ? `확인하지 못한 자료가 있는 지표: ${names(s.unknown)}` : null,
        ].filter((x): x is string => x !== null);
        return (
          <div key={layer} className="flex items-start gap-3 text-sm">
            <span className="w-8 shrink-0 pt-0.5 font-bold text-zinc-900 dark:text-zinc-100">
              {LAYER_META[layer].name}
            </span>
            <span
              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-bold leading-5 ${
                s.status ? STATUS_META[s.status].className : NEUTRAL_BADGE
              }`}
            >
              {s.label}
            </span>
            {(s.culprits.length > 0 || notes.length > 0) && (
              <span className="min-w-0 space-y-0.5 pt-0.5 text-xs leading-5 text-zinc-600 dark:text-zinc-400">
                {s.culprits.map((c) => (
                  <span key={c.name} className="block">
                    {culpritText(c)}
                  </span>
                ))}
                {notes.map((n) => (
                  <span key={n} className="block text-zinc-500">
                    {n}
                  </span>
                ))}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 카드 제목 위 작은 표시 — "압박", "압박 · 약점" */
export const layerTag = (k: ObservatoryIndicatorKey) => layersOf(k).map((l) => LAYER_META[l].name).join(" · ");

/** 두 층의 뜻과 한계. 두 화면이 같은 문장을 쓴다 */
export function LayerGuide({ className = "" }: { className?: string }) {
  return (
    <div className={`text-xs leading-relaxed text-zinc-500 ${className}`}>
      <p>
        <strong className="text-zinc-700 dark:text-zinc-300">압박</strong>은 {LAYER_META.pressure.meaning}이고,{" "}
        <strong className="text-zinc-700 dark:text-zinc-300">약점</strong>은 {LAYER_META.weakness.meaning}입니다. 예를
        들어 은행에서 예금이 빠져나가면 압박이고, 놀라면 빨리 빠질 수 있는 예금이 많으면 약점입니다.
      </p>
      <p className="mt-1">
        어느 지표를 어느 쪽에 둘지는 2026년 12월에 그때의 상태를 본 뒤 정했습니다. 이 구분이 과거 위기에서
        통했는지는 아직 시험하지 않았습니다. &ldquo;언제부터&rdquo;는 지금 저장된 자료로 다시 계산한 것이라, 그날
        이 사이트에 보였던 판정과 다를 수 있습니다.
      </p>
    </div>
  );
}
