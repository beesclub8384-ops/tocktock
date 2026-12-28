/**
 * 1층 결론 상자 (업그레이드 2B단계). 문장은 lib/observatory-conclusion.ts 가 만들고 여기서는 그리기만 한다.
 * "use client" 를 넣지 않는다 (판정 기록을 Redis 에서 읽는 서버 컴포넌트).
 */
import Link from "next/link";
import { redis } from "@/lib/redis";
import { allIndicatorKeys, findIndicator } from "@/lib/observatory-catalog";
import {
  buildConclusion,
  kstDay,
  LONG_RUNNING_DAYS,
  startText,
  type ConclusionItem,
} from "@/lib/observatory-conclusion";
import { isStatusLog, STATUS_LOG_KEY, type StatusLog } from "@/lib/observatory-status-log";
import { STATUS_META } from "./status-style";
import { shortName, type SnapshotMap } from "./summaries";

/** 못 읽거나 형식이 다르면 null — 화면은 "말할 수 없습니다" 로 표시한다 */
export async function loadStatusLog(): Promise<StatusLog | null> {
  try {
    const v = await redis.get<unknown>(STATUS_LOG_KEY);
    return isStatusLog(v) ? v : null;
  } catch (e) {
    console.error("[observatory/conclusion] 판정 기록 읽기 실패:", e);
    return null;
  }
}

function Item({ item }: { item: ConclusionItem }) {
  const start = startText(item.since);
  return (
    <li className="flex items-start gap-2.5">
      <span
        className={`mt-0.5 shrink-0 rounded-full border px-2 text-xs font-bold leading-5 ${STATUS_META[item.level].className}`}
      >
        {STATUS_META[item.level].label}
      </span>
      <span className="min-w-0 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
        <Link
          href={findIndicator(item.indicator)!.indicator.href}
          className="font-semibold text-zinc-900 underline-offset-2 hover:underline dark:text-zinc-100"
        >
          {item.name}
        </Link>
        <span className="block">{item.why}</span>
        <span className="block text-xs text-zinc-500">
          {start ? `${start} 주의 이상` : "시작 시점은 확인하지 못했습니다"} · {item.cadence} 나오는 자료
        </span>
      </span>
    </li>
  );
}

const H3 = "text-sm font-bold text-zinc-900 dark:text-zinc-100";
const NOTE = "mt-1 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400";

export function ConclusionBox({
  snapshots,
  log,
  now,
}: {
  snapshots: SnapshotMap;
  log: StatusLog | null;
  now: number;
}) {
  const c = buildConclusion(allIndicatorKeys(), snapshots, log, now);
  const months = Math.round(LONG_RUNNING_DAYS / 30);
  const shown = c.change.changes.slice(0, 5);
  return (
    <section
      aria-labelledby="observatory-conclusion"
      className="mb-8 rounded-2xl border border-zinc-300 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900 sm:p-6"
    >
      <h2 id="observatory-conclusion" className="text-lg font-bold text-zinc-900 dark:text-zinc-100 sm:text-xl">
        지금 어떤가요
      </h2>
      <div className="mt-2 space-y-1.5">
        {c.headlines.map((h) => (
          <p key={h.layer} className="flex items-start gap-2 text-base leading-relaxed text-zinc-900 dark:text-zinc-100">
            <span
              aria-hidden
              className={`mt-2 h-2 w-2 shrink-0 rounded-full ${h.status ? STATUS_META[h.status].dot : "bg-zinc-400"}`}
            />
            {h.text}
          </p>
        ))}
      </div>

      <div className="mt-5 space-y-5">
        <div>
          <h3 className={H3}>최근 {months}개월 안에 켜진 신호</h3>
          {c.recent.length > 0 ? (
            <ul className="mt-2 space-y-2.5">
              {c.recent.map((i) => (
                <Item key={i.id} item={i} />
              ))}
            </ul>
          ) : (
            <p className={NOTE}>확인한 자료에서는 없습니다.</p>
          )}
          {c.pending.length > 0 && (
            <p className={NOTE}>판정을 미룬 지표: {c.pending.map(shortName).join(", ")}</p>
          )}
          {c.unknown.length > 0 && (
            <p className={NOTE}>자료를 다 읽지 못한 지표: {c.unknown.map(shortName).join(", ")}</p>
          )}
        </div>

        <div>
          <h3 className={H3}>최근 7일 동안 바뀐 것</h3>
          {c.change.text && <p className={NOTE}>{c.change.text}</p>}
          {shown.length > 0 && (
            <ul className="mt-1.5 space-y-1 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
              {shown.map((x) => (
                <li key={x.key}>{x.text}</li>
              ))}
              {c.change.changes.length > shown.length && (
                <li className="text-zinc-500">그 밖에 {c.change.changes.length - shown.length}건이 더 있습니다.</li>
              )}
            </ul>
          )}
        </div>

        <div>
          <h3 className={H3}>{months}개월 넘게 켜져 있는 신호</h3>
          {c.long.length > 0 ? (
            <ul className="mt-2 space-y-2.5">
              {c.long.map((i) => (
                <Item key={i.id} item={i} />
              ))}
            </ul>
          ) : (
            <p className={NOTE}>확인한 자료에서는 없습니다.</p>
          )}
        </div>
      </div>

      <p className="mt-5 border-t border-zinc-200 pt-3 text-xs leading-relaxed text-zinc-500 dark:border-zinc-800">
        {c.checkedAt ? `마지막 점검은 ${kstDay(c.checkedAt)}이고, 평일 밤마다 점검합니다. ` : ""}
        신호가 꺼져 있어도 안전하다는 뜻은 아닙니다. 위기를 미리 알려 주는 용도로 검증된 것도 아닙니다.
      </p>
    </section>
  );
}
