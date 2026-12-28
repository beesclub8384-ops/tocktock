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
  LONG_RUNNING_MONTHS,
  type ConclusionItem,
} from "@/lib/observatory-conclusion";
import { describeStalePart } from "@/lib/observatory-freshness";
import { sinceText } from "@/lib/observatory-layers";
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

/** 마지막 수집에서 받지 못한 자료가 있었는가. 실행 요약을 못 읽으면 있었다고 본다(단정하지 않기 위해) */
export async function lastRunHadErrors(): Promise<boolean> {
  try {
    const runs = await redis.get<{ errors?: Record<string, string> }[]>("observatory:cron-runs");
    const last = Array.isArray(runs) ? runs[runs.length - 1] : null;
    return !last || Object.keys(last.errors ?? {}).length > 0;
  } catch (e) {
    console.error("[observatory/conclusion] 실행 요약 읽기 실패:", e);
    return true;
  }
}

function Item({ item }: { item: ConclusionItem }) {
  const facts = [
    item.since ? sinceText(item.since, item.level) : "언제부터인지 확인하지 못함",
    item.cadence ? `${item.cadence} 나오는 자료` : null,
    item.frequent ? "과거에도 자주 켜지던 신호" : null,
  ].filter((x): x is string => x !== null);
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
          {facts.join(" · ")}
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
  runHadErrors,
  now,
}: {
  snapshots: SnapshotMap;
  log: StatusLog | null;
  runHadErrors: boolean;
  now: number;
}) {
  const c = buildConclusion(allIndicatorKeys(), snapshots, log, now, runHadErrors);
  const months = LONG_RUNNING_MONTHS;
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

      {c.stale.length > 0 && (
        <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          새 자료가 늦은 지표가 있습니다:{" "}
          {c.stale.map((x) => `${shortName(x.indicator)}(마지막 자료 ${x.parts.map(describeStalePart).join(", ")})`).join(", ")}.
          이 지표들은 마지막 자료 시점의 판정이고, 아래에서 &ldquo;최근&rdquo;도 그때를 기준으로 한 말입니다.
        </p>
      )}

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

        {c.unsure.length > 0 && (
          <div>
            <h3 className={H3}>언제부터인지 다 확인하지 못한 신호</h3>
            <ul className="mt-2 space-y-2.5">
              {c.unsure.map((i) => (
                <Item key={i.id} item={i} />
              ))}
            </ul>
          </div>
        )}

        <div>
          <h3 className={H3}>최근 7일 동안 바뀐 것</h3>
          {c.change.text && <p className={NOTE}>{c.change.text}</p>}
          {c.drift.length > 0 && <p className={NOTE}>마지막 점검 뒤 달라진 판정: {c.drift.join(", ")}</p>}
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
        {c.checkedAt ? `마지막 점검은 ${kstDay(c.checkedAt)}입니다. 평일 밤에 한 번 점검하도록 되어 있습니다. ` : ""}
        신호가 꺼져 있어도 안전하다는 뜻은 아닙니다. 위기를 미리 알려 주는 용도로 검증된 것도 아닙니다.
      </p>
    </section>
  );
}
